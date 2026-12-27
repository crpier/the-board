import { guardEditor, restoreAction, untilAbort } from "./editor-session.mjs";
import { readStill } from "./still.mjs";

export async function crop(board, article, mutate, visit, upload) {
  const image = article.querySelector("img");
  await image.decode();

  if (visit.aborted || !article.isConnected || document.querySelector("dialog[open]")) return;
  const width = image.naturalWidth;
  const height = image.naturalHeight;
  const call = (op, ...args) => board(op, String(width), String(height), ...args);
  const template = document.createElement("template");
  template.innerHTML = board("crop-dialog", "");
  const dialog = template.content.firstElementChild;
  document.body.append(dialog);
  const find = (selector) => dialog.querySelector(selector);
  // Use the canonical post link, not the editor preview. Opening a separate
  // tab leaves the submitted bytes and retry ticket in this dialog.
  find(".crop-check").href = article.querySelector("a.timestamp").href;
  const [editor, review] = dialog.querySelectorAll("section");
  const [display, preview] = dialog.querySelectorAll("canvas");
  const inputs = [...dialog.querySelectorAll("input")];
  const ratio = find("select");
  const title = find("h2");
  const message = find("[role=status]");
  const viewport = find("#viewport");
  const bounds = find("#bounds");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const surface = find("#surface");
  const overlay = find("#selection");
  const map = find("#crop-map");
  const marker = map.querySelector("i");
  const cropMarker = map.querySelector("b");
  const miniature = image.cloneNode(false);
  miniature.removeAttribute("id");
  miniature.alt = "";
  map.prepend(miniature);
  const zoomOut = find('[value="out"]');
  const zoomIn = find('[value="zoom"]');
  const pan = find('[value="pan"]');
  const apply = find('[value="apply"]');
  const check = find('[value="review"]');
  const reviewLabel = check.textContent;
  const help = find("#crop-help");
  const editHelp = help.textContent;
  const sourceBox = { left: 0, top: 0, width, height };

  const viewPlan = (kind, ...boxes) =>
    JSON.parse(board("crop-view", kind, ...boxes.map((box) => JSON.stringify(box))));

  function clipBox() {
    const { left, top } = viewport.getBoundingClientRect();

    return { left, top, width: viewport.clientWidth, height: viewport.clientHeight };
  }

  Object.assign(display, JSON.parse(call("crop-canvas")));
  display.getContext("2d").drawImage(image, 0, 0, display.width, display.height);
  let workspace = null;
  let stage = "edit";
  let transfer;
  let submission;
  let staged;
  const cancel = find('[value="cancel"]');

  let pendingFocus;

  function phase(state, reason = "") {
    clearTimeout(pendingFocus);
    const plan = JSON.parse(board("crop-save", state, reason));
    const saveButton = find('[value="save"]');
    saveButton.disabled = plan.lock;
    saveButton.textContent = plan.save;
    find('[value="adjust"]').disabled = !plan.adjust;
    stage = plan.phase;
    dialog.dataset.state = plan.status;
    cancel.disabled = plan.cancelDisabled;
    cancel.textContent = plan.cancel;

    dialog.toggleAttribute("data-recovery", plan.recovery);
    const checkPost = find(".crop-check");
    checkPost.inert = plan.lock;
    title.querySelector("span").textContent = plan.heading;

    // A quick upload can finish within the next paint. Show its cancel
    // action at once but don't announce a milestone that already passed.
    message.textContent = plan.delayed ? "" : plan.message;

    if (plan.focus === "heading") {
      title.focus({ preventScroll: true });

      if (plan.delayed)
        pendingFocus = setTimeout(
          () => {
            if (!dialog.open) return;
            message.textContent = plan.message;

            if (document.activeElement === title) cancel.focus({ preventScroll: true });
          },
          Number(board("editor-deadline", "progress")),
        );
    } else if (plan.focus === "cancel") {
      review.querySelector("strong").prepend("Preview · ");
      cancel.setAttribute("aria-describedby", message.id);
      cancel.focus();
    } else if (plan.focus === "post") checkPost.focus();
    else if (plan.focus === "save") saveButton.focus();
  }

  const lifetime = guardEditor(board, dialog, visit, () => board("editor-exit", stage));

  let pointer;
  let geometry;
  let panning;

  // FLIP only the view, never interpolate the validated pixel rectangle.
  // New input interrupts immediately (including another zoom step).
  let motion;
  const handles = [...overlay.querySelectorAll("button")];
  let fades = [];

  function settle() {
    motion?.cancel();

    for (const fade of fades) fade.cancel();
    fades = [];
  }

  // During a view scale the image and mask move together, but grab targets
  // stay at a fixed size. Reveal them only at the end of the move.
  function animate(node, plan) {
    if (!plan) return;
    const { transformOrigin, transform, duration, easing } = plan;

    if (node !== preview)
      fades = handles.map((handle) =>
        handle.animate([{ opacity: 0 }, { opacity: 0, offset: 0.73 }, { opacity: 1 }], duration),
      );
    motion = node.animate(
      [
        { transformOrigin, transform },
        { transformOrigin, transform: "none" },
      ],
      { duration, easing },
    );
  }

  function changeSelection(change) {
    settle();
    const prior = overlay.getBoundingClientRect();
    change();
    reveal();

    if (reduced.matches || overlay.inert) return;
    const after = overlay.getBoundingClientRect();
    animate(overlay, viewPlan("resize", prior, after, after));
  }

  function frame(node, from, to = node.getBoundingClientRect()) {
    if (!reduced.matches) animate(node, viewPlan("frame", from, to, node.getBoundingClientRect()));
  }

  function proofBounds() {
    return viewPlan(
      "proof",
      { left: 0, top: 0, width: preview.width, height: preview.height },
      preview.getBoundingClientRect(),
    );
  }

  reduced.addEventListener("change", settle, { signal: lifetime.signal });
  dialog.addEventListener("pointerdown", settle, true);
  dialog.addEventListener("keydown", settle, true);
  viewport.addEventListener("wheel", settle, { passive: true });

  // Mark the current viewport separately from the selected area.
  function updateMap() {
    if (map.hidden || editor.hidden) return;
    Object.assign(marker.style, viewPlan("map", surface.getBoundingClientRect(), clipBox()));
  }

  viewport.onscroll = updateMap;

  function layout() {
    if (editor.hidden) return;

    Object.assign(surface.style, viewPlan("layout", sourceBox, clipBox(), workspace.zoom));
    surface.style.setProperty("--picture-height", surface.style.height);
    map.hidden = workspace.zoom === 1;
    updateMap();
  }

  // Never scroll the page or the enclosing dialog to expose a handle.
  function reveal(target = overlay) {
    viewport.scrollBy(viewPlan("reveal", target.getBoundingClientRect(), clipBox()));
  }

  function controls(action = "sync") {
    const plan = JSON.parse(
      board(
        "crop-controls",
        JSON.stringify(workspace),
        action,
        String(Boolean(pointer)),
        JSON.stringify(geometry.rect),
        String(inputs.some((field) => field.ariaInvalid === "true")),
      ),
    );

    workspace = plan.state;
    overlay.inert = plan.inert;
    pan.setAttribute("aria-pressed", String(workspace.pan));
    find("output").value = plan.label;
    dialog.classList.toggle("zoom-limit", plan.limit);

    viewport.classList.toggle("pan-view", workspace.pan);
    overlay.classList.toggle("dragging", Boolean(pointer));

    if (plan.announce) {
      if (check.textContent !== reviewLabel) check.textContent = reviewLabel;
      check.removeAttribute("aria-describedby");

      const guidance = plan.guidance || editHelp;

      if (help.textContent !== guidance) help.textContent = guidance;
      dialog.dataset.state = plan.status;

      if (message.textContent !== plan.message) message.textContent = plan.message;
      bounds.textContent = plan.message;
    }

    for (const input of editor.querySelectorAll("input,select,button[value]"))
      input.disabled = Boolean(pointer);
    check.disabled = plan.reviewDisabled;
    // A successful apply must not dump keyboard focus on the document.
    apply.setAttribute("aria-disabled", String(plan.applyDisabled));
    ratio.disabled = plan.ratioDisabled;
    zoomIn.disabled = plan.zoomDisabled;
    zoomOut.disabled = plan.outDisabled;
  }

  function draw(next, action = "applied") {
    geometry = next;
    const r = next.rect;

    for (const field of inputs) {
      field.value = String(r[field.name]);
      field.removeAttribute("aria-invalid");
      field.removeAttribute("aria-describedby");
    }

    const position = viewPlan("selection", r, sourceBox);
    Object.assign(overlay.style, position);
    Object.assign(cropMarker.style, position);
    controls(action);
  }

  function commit(freeform = false) {
    const result = JSON.parse(
      call(
        "rect",
        ...inputs.map((input) => input.value),
        freeform ? ratio.options[0].value : ratio.value,
      ),
    );

    if (result.error) {
      controls("input");
      bounds.textContent = message.textContent = result.error;
      dialog.dataset.state = "error";

      for (const field of inputs) {
        const affected = result.affected.includes(field.name);
        field.setAttribute("aria-invalid", String(affected));
        field.classList.toggle("bound-limit", field.name === result.focus);

        if (affected) field.setAttribute("aria-describedby", message.id);
        else field.removeAttribute("aria-describedby");
      }

      apply.setAttribute("aria-disabled", "true");
      const source = inputs.find((field) => field.name === result.focus);

      if (source) {
        source.focus();
        source.select();
      }

      return;
    }

    if (freeform) ratio.selectedIndex = 0;
    draw({ rect: result });
  }

  function reset() {
    ratio.selectedIndex = 0;
    draw({ rect: { left: 0, top: 0, width, height } }, "reset");

    if (dialog.open) layout();
  }

  function adjust(original, grip, dx, dy, operation = "adjust") {
    const result = call(
      operation,
      JSON.stringify(original.rect),
      grip,
      String(dx),
      String(dy),
      ratio.value,
      JSON.stringify(original.carry ?? null),
      ...(pointer ? [JSON.stringify(pointer.box)] : []),
    );

    if (result.startsWith("{")) draw(JSON.parse(result));
  }

  // Touch and trackpad panning use native scrolling. Also allow mouse drag.
  viewport.onpointerdown = (event) => {
    if (!workspace.pan || event.pointerType !== "mouse" || event.button !== 0 || panning) return;
    event.preventDefault();
    viewport.focus({ preventScroll: true });
    viewport.setPointerCapture(event.pointerId);
    panning = {
      id: event.pointerId,
      x: event.clientX + viewport.scrollLeft,
      y: event.clientY + viewport.scrollTop,
    };
  };

  viewport.onpointermove = (event) => {
    if (panning?.id !== event.pointerId) return;
    viewport.scrollTo(panning.x - event.clientX, panning.y - event.clientY);
  };

  viewport.onlostpointercapture = (event) => {
    if (panning?.id === event.pointerId) panning = null;
  };

  overlay.onpointerdown = (event) => {
    if (pointer || event.button !== 0 || !event.isPrimary || overlay.inert) return;
    event.preventDefault();
    const hits = [];

    for (const handle of document.elementsFromPoint(event.clientX, event.clientY)) {
      if (handle === overlay) break;

      if (handles.includes(handle)) hits.push(handle);
    }

    const boxes = hits.map((handle) => handle.getBoundingClientRect());

    const index = board(
      "crop-hit",
      String(event.clientX),
      String(event.clientY),
      JSON.stringify(boxes),
    );

    const target = hits[index] ?? overlay;
    target.focus({ preventScroll: true });
    overlay.setPointerCapture(event.pointerId);
    pointer = {
      x: event.clientX,
      y: event.clientY,
      id: event.pointerId,
      grip: target.dataset.grip,
      original: geometry,
      box: display.getBoundingClientRect(),
    };
    controls();
  };

  overlay.onpointermove = (event) => {
    if (pointer?.id !== event.pointerId) return;
    adjust(pointer.original, pointer.grip, event.clientX - pointer.x, event.clientY - pointer.y);
  };

  function interrupt() {
    if (!pointer) return;
    const { id, original } = pointer;
    pointer = null;

    if (overlay.hasPointerCapture(id)) overlay.releasePointerCapture(id);
    draw(original);
  }

  overlay.onpointerup = (event) => {
    if (pointer?.id !== event.pointerId) return;
    overlay.onpointermove(event);
    pointer = null;
    controls();
  };

  overlay.onpointercancel = overlay.onlostpointercapture = (event) => {
    if (pointer?.id === event.pointerId) interrupt();
  };

  window.addEventListener("blur", interrupt, { signal: lifetime.signal });

  overlay.onkeydown = (event) => {
    if (pointer || event.altKey || event.metaKey || event.ctrlKey || !event.key.startsWith("Arrow"))
      return;
    event.preventDefault();
    adjust(geometry, event.target.dataset.grip, event.key, event.shiftKey, "crop-key");
    reveal(event.target);
  };

  editor.onkeydown = (event) => {
    if (event.key === "Enter" && inputs.includes(event.target) && !event.isComposing) {
      event.preventDefault();
      apply.click();
    }
  };

  editor.oninput = (event) => {
    if (event.target === ratio) return changeSelection(commit);

    for (const field of inputs) {
      field.removeAttribute("aria-invalid");
      field.removeAttribute("aria-describedby");
    }

    controls("input");
  };

  function command(action, repeat = false) {
    return board(
      "crop-command",
      stage,
      action,
      String(Boolean(pointer)),
      String(!check.disabled),
      submission ?? "",
      String(repeat),
    );
  }

  dialog.oncancel = (event) => {
    const effect = command("cancel");

    if (effect !== "close") event.preventDefault();

    if (effect === "interrupt") interrupt();

    if (effect === "abort") transfer.abort();
  };

  const observer = new ResizeObserver(layout);
  observer.observe(viewport);
  dialog.onclose = () => {
    clearTimeout(pendingFocus);
    observer.disconnect();
    dialog.remove();

    if (!visit.aborted) restoreAction(board, article.dataset.post, "crop-start");
  };

  // Only bridge the exact replacement on a newly authorized card. The
  // server emits crop-start exclusively for the current author. A different
  // owner, revision, or later edit must never inherit these local pixels.
  function handoff(url) {
    if (visit.aborted || !dialog.open || !url) return false;
    const revision = Number(article.dataset.revision) + 1;

    const card = document.querySelector(
      `article[data-post="${CSS.escape(article.dataset.post)}"][data-revision="${revision}"]`,
    );

    const target = card?.querySelector("img");
    const owner = article.querySelector(".byline a")?.href;

    if (
      !target ||
      !owner ||
      card.querySelector(".byline a")?.href !== owner ||
      !card.querySelector('[value="crop-start"]')
    )
      return false;

    target.style.aspectRatio = `auto ${preview.width} / ${preview.height}`;
    target.style.backgroundImage = `url("${url}")`;
    target.style.backgroundSize = "100% 100%";
    const background = target.style.backgroundImage;

    function release() {
      visit.removeEventListener("abort", release);

      if (target.style.backgroundImage === background) {
        target.style.removeProperty("background-image");
        target.style.removeProperty("background-size");
      }

      URL.revokeObjectURL(url);
    }

    visit.addEventListener("abort", release, { once: true });
    target.loading = "eager";
    target.decode().then(release, release);

    return true;
  }

  async function save(action) {
    const id = article.dataset.post;
    const fields = new FormData();
    fields.set("revision", article.dataset.revision);
    let local;

    function dropLocal() {
      if (local) URL.revokeObjectURL(local.src);
      local = null;
    }

    try {
      if (action === "upload") {
        transfer = new AbortController();

        const signal = AbortSignal.any([
          lifetime.signal,
          transfer.signal,
          AbortSignal.timeout(Number(board("editor-deadline", "crop-upload"))),
        ]);

        phase("uploading");
        const file = await untilAbort(new Promise((resolve) => preview.toBlob(resolve)), signal);
        signal.throwIfAborted();

        if (!file || board("file-check", file.type, String(file.size)) !== "ok")
          throw Error("Choose a smaller crop.");
        fields.set("file", file, "crop.png");
        const result = await upload(id, fields, signal);
        signal.throwIfAborted();

        if (!dialog.open || !article.isConnected) return;
        fields.delete("file");
        const receipt = board("crop-ticket", result);

        if (!receipt.startsWith("{")) throw Error(receipt);
        submission = JSON.parse(receipt).submission;
        staged = file;
        transfer = null;
      }

      phase(action === "retry" ? "retrying" : "saving");
      fields.set("submission", submission);
      // Warm the already submitted PNG during the write, never delaying it.
      local = new Image();
      local.src = URL.createObjectURL(staged);
      lifetime.signal.addEventListener("abort", dropLocal, { once: true });
      await mutate("crop", id, fields);

      if (local && handoff(local.src)) local = null;
      dialog.close();

      if (!visit.aborted) restoreAction(board, id, "crop-start");
    } catch (error) {
      const state = board(
        "editor-failure",
        transfer ? "upload" : "crop",
        String(error.status ?? 0),
        error.name,
        String(Boolean(transfer?.signal.aborted)),
      );

      if (state === "review") submission = staged = null;

      if (state === "stale") article.querySelector('[value="crop-start"]').disabled = true;
      phase(state, error.message);
    } finally {
      lifetime.signal.removeEventListener("abort", dropLocal);
      dropLocal();
      transfer = null;
    }
  }

  // Holding Enter through a focus change must not activate the next
  // control (notably Save after cancellation or View post on timeout).
  dialog.onkeydown = (event) => {
    if (event.key === "Enter" && event.repeat && event.target.matches("button, a"))
      event.preventDefault();
  };

  // A second mouse press after cancel should not move focus or select
  // the label of the control that just replaced Cancel upload.
  dialog.onmousedown = (event) => {
    if (event.detail > 1 && event.target.closest("button")) event.preventDefault();
  };

  dialog.onclick = async (event) => {
    const action = command(event.target.closest("button")?.value ?? "", event.detail > 1);

    if (action === "ignore") return;

    if (action === "interrupt") return interrupt();

    if (action === "abort") return transfer.abort();

    if (action === "close") return dialog.close();

    if (action === "reset") return changeSelection(reset);

    if (action === "apply") {
      if (apply.ariaDisabled === "true") return;

      return changeSelection(() => commit(true));
    }

    if (action === "pan") return controls(action);

    if (["zoom", "out", "fit"].includes(action)) {
      const box = display.getBoundingClientRect();
      const clip = clipBox();
      const zoom = workspace.zoom;
      controls(action);
      layout();
      viewport.scrollBy(
        viewPlan(
          "zoom",
          box,
          clip,
          display.getBoundingClientRect(),
          geometry.rect,
          sourceBox,
          zoom,
        ),
      );
      updateMap();
      frame(surface, box);

      if (event.target.closest("button").disabled)
        find('[value="fit"]').focus({ preventScroll: true });

      return;
    }

    if (action === "upload" || action === "retry") {
      settle();

      return void save(action);
    }

    if (action === "review") {
      title.focus({ preventScroll: true });
      editor.inert = true;
      dialog.dataset.state = "loading";
      bounds.textContent = message.textContent = "Checking source image…";
      let source;

      try {
        source = await readStill(
          board,
          image,
          AbortSignal.any([
            lifetime.signal,
            AbortSignal.timeout(Number(board("editor-deadline", "source"))),
          ]),
        );

        if (!dialog.open) return;
      } catch (error) {
        dialog.dataset.state = "source-error";
        bounds.textContent = message.textContent = JSON.parse(
          board("editor-read-error", "source", error.name, error.message),
        );
        check.textContent = "Retry review";
        check.setAttribute("aria-describedby", message.id);

        return;
      } finally {
        editor.inert = false;

        if (dialog.open && dialog.dataset.state === "source-error") check.focus();
      }

      message.textContent = "";
      const selection = geometry.rect;
      review.querySelector("strong").textContent =
        `${selection.width} × ${selection.height} px · PNG`;
      preview.width = selection.width;
      preview.height = selection.height;
      preview
        .getContext("2d")
        .drawImage(
          source,
          selection.left,
          selection.top,
          selection.width,
          selection.height,
          0,
          0,
          preview.width,
          preview.height,
        );
    }

    const original = editor.hidden ? proofBounds() : overlay.getBoundingClientRect();
    editor.hidden = action === "review";
    phase(editor.hidden ? "review" : "edit");

    if (!editor.hidden) draw(geometry);
    review.hidden = !editor.hidden;

    if (!editor.hidden) {
      layout();
      reveal();
    }

    title.focus();

    if (editor.hidden) frame(preview, original, proofBounds());
    else frame(surface, original, overlay.getBoundingClientRect());
  };

  if (matchMedia("(max-width: 800px) and (max-height: 700px)").matches)
    editor.querySelector("details").open = false;
  reset();
  dialog.showModal();
  layout();
  title.focus();
}
