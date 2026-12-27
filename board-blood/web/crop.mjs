import { applyControls } from "../platform/dom.mjs";
import { bindCommands } from "../platform/effects.mjs";
import { guardEditor, restoreAction, untilAbort } from "./editor-session.mjs";
import { readStill } from "./still.mjs";

export async function crop(board, article, mutate, visit, upload) {
  const image = article.querySelector("img");
  await image.decode();

  if (visit.aborted || !article.isConnected || document.querySelector("dialog[open]")) return;
  const width = image.naturalWidth;
  const height = image.naturalHeight;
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

  const nodes = {
    ratio,
    message,
    bounds,
    heading: title,
    post: find(".crop-check"),
    proof: review.querySelector("strong"),
    help: find("#crop-help"),
  };

  for (const node of dialog.querySelectorAll("button[value]")) nodes[node.value] = node;
  const { cancel } = nodes;
  const coordinates = Object.fromEntries(inputs.map((field) => [field.name, field]));
  const values = () => inputs.map((field) => field.value);
  const id = article.dataset.post;
  const sourceBox = { left: 0, top: 0, width, height };

  const snapshot = (op, ...values) =>
    board.plan(op, ...values.map((value) => JSON.stringify(value)));

  const viewPlan = (kind, ...boxes) =>
    board.plan("crop-view", kind, ...boxes.map((box) => JSON.stringify(box)));

  function clipBox() {
    const { left, top } = viewport.getBoundingClientRect();

    return { left, top, width: viewport.clientWidth, height: viewport.clientHeight };
  }

  Object.assign(display, board.plan("crop-canvas", width, height));
  display.getContext("2d").drawImage(image, 0, 0, display.width, display.height);
  let state;
  let pendingFocus;
  let panning;
  const lifetime = guardEditor(board, dialog, visit, () => board("editor-exit", state.phase));

  function phase({ view, prefix, delay }) {
    clearTimeout(pendingFocus);
    applyControls(nodes, view.controls);
    dialog.dataset.state = view.status;
    dialog.toggleAttribute("data-recovery", view.recovery);
    nodes.post.inert = view.lock;
    title.querySelector("span").textContent = view.heading;

    if (prefix) {
      article.querySelector('[value="crop-start"]').disabled = true;
      nodes.proof.prepend(prefix);
      cancel.setAttribute("aria-describedby", message.id);
    }

    nodes[view.focus]?.focus({ preventScroll: view.focus === "heading" });

    if (delay)
      pendingFocus = setTimeout(() => {
        if (!dialog.open) return;
        message.textContent = view.message;

        if (document.activeElement === title) cancel.focus({ preventScroll: true });
      }, delay);
  }

  // FLIP only the view, never interpolate the validated pixel rectangle.
  // New input interrupts immediately (including another zoom step).
  const handles = [...overlay.querySelectorAll("button")];
  const anchors = { overlay, display, surface, preview };
  const animations = [];
  let prior;
  let clip;

  function settle() {
    for (const animation of animations) animation.cancel();
    animations.length = 0;
  }

  function measure(name) {
    const box = anchors[name].getBoundingClientRect();

    return name === "preview" ? viewPlan("proof", state.selection.rect, box) : box;
  }

  function animate({ node, to, kind }) {
    if (reduced.matches) return;
    const end = measure(to);
    const box = anchors[node].getBoundingClientRect();

    const plan = snapshot("crop-animation", { kind, prior, end, box, node });

    if (!plan) return;

    if (plan.handles.length)
      for (const handle of handles)
        animations.push(handle.animate(plan.handles, plan.timing.duration));
    animations.push(anchors[node].animate(plan.frames, plan.timing));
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

    Object.assign(surface.style, viewPlan("layout", sourceBox, clipBox(), state.workspace.zoom));
    surface.style.setProperty("--picture-height", surface.style.height);
    map.hidden = state.workspace.zoom === 1;
    updateMap();
  }

  // Touch and trackpad panning use native scrolling. Also allow mouse drag.
  viewport.onpointerdown = (event) => {
    if (!state.workspace.pan || event.pointerType !== "mouse" || event.button !== 0 || panning)
      return;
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
    if (event.button !== 0 || !event.isPrimary) return;
    const hits = [];

    for (const handle of document.elementsFromPoint(event.clientX, event.clientY)) {
      if (handle === overlay) break;

      if (handles.includes(handle)) hits.push(handle);
    }

    const boxes = hits.map((handle) => handle.getBoundingClientRect());

    const index = board("crop-hit", event.clientX, event.clientY, JSON.stringify(boxes));

    const target = hits[index] ?? overlay;
    const box = display.getBoundingClientRect();
    send({ Grab: { ...point(event), grip: target.dataset.grip, box } }, event, target);
  };

  function point(event) {
    return { id: event.pointerId, x: event.clientX, y: event.clientY };
  }

  overlay.onpointermove = overlay.onpointerup = (event) => {
    if (state.drag) send({ Move: { ...point(event), finish: event.type === "pointerup" } });
  };

  overlay.onpointercancel = overlay.onlostpointercapture = (event) =>
    send({ Interrupt: { id: event.pointerId } });
  window.addEventListener("blur", () => send({ Interrupt: { id: null } }), {
    signal: lifetime.signal,
  });
  overlay.onkeydown = (event) => {
    const { key, shiftKey: shift, altKey, metaKey, ctrlKey, target } = event;
    const modified = altKey || metaKey || ctrlKey;
    send({ Key: { grip: target.dataset.grip, key, modified, shift } }, event);
  };

  editor.oninput = (event) =>
    send({ Input: { preset: event.target === ratio, ratio: ratio.value, values: values() } });
  editor.onkeydown = (event) => {
    if (event.key === "Enter" && inputs.includes(event.target) && !event.isComposing) {
      event.preventDefault();
      nodes.apply.click();
    }
  };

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

  function click(action, repeated = false) {
    send({ Click: { action, repeated, values: values() } });
  }

  dialog.onclick = (event) => click(event.target.closest("button")?.value ?? "", event.detail > 1);
  dialog.oncancel = (event) => {
    event.preventDefault();
    click("cancel");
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

  let source;
  let transfer;
  let signal;
  let staged;
  let local;

  function dropLocal() {
    if (local) URL.revokeObjectURL(local.src);
    local = null;
  }

  lifetime.signal.addEventListener("abort", dropLocal, { once: true });

  function fields() {
    const data = new FormData();
    data.set("revision", article.dataset.revision);

    return data;
  }

  // Keep the encoder and upload on the same cancelable deadline. Once a
  // ticket has been issued, writes outlive the upload signal.
  const execute = bindCommands({
    async Read({ timeout }) {
      source = await readStill(
        board,
        image,
        AbortSignal.any([lifetime.signal, AbortSignal.timeout(timeout)]),
      );

      return "Verified";
    },
    async Encode({ timeout }) {
      transfer = new AbortController();
      signal = AbortSignal.any([lifetime.signal, transfer.signal, AbortSignal.timeout(timeout)]);
      staged = await untilAbort(new Promise((resolve) => preview.toBlob(resolve)), signal);
      signal.throwIfAborted();

      return { Encoded: { mime: staged?.type ?? "", size: staged?.size ?? 0 } };
    },
    async Upload({ filename }) {
      const data = fields();
      data.set("file", staged, filename);
      const receipt = await upload(id, data, signal);
      signal.throwIfAborted();

      if (article.isConnected) return { Uploaded: { receipt } };
    },
    async Write({ submission }) {
      const data = fields();
      data.set("submission", submission);
      local = new Image();
      local.src = URL.createObjectURL(staged);
      await mutate("crop", id, data);

      return "Saved";
    },
    Local: ({ action }) => localCommands[action](),
    Controls: ({ changes }) => applyControls(nodes, changes),
    Workspace({ label, inert, pan, dragging, limit, status }) {
      overlay.inert = inert;
      nodes.pan.ariaPressed = String(pan);
      find("output").value = label;
      dialog.classList.toggle("zoom-limit", limit);
      viewport.classList.toggle("pan-view", pan);
      overlay.classList.toggle("dragging", dragging);

      for (const field of inputs) field.disabled = dragging;

      if (status) {
        dialog.dataset.state = status;
        nodes.review.removeAttribute("aria-describedby");
      }
    },
    Fields({ fields }) {
      for (const { name, value, invalid, focus } of fields) {
        const field = coordinates[name];

        if (value != null) field.value = String(value);
        field.ariaInvalid = invalid == null ? null : String(invalid);
        field.classList.toggle("bound-limit", focus);

        if (invalid) field.setAttribute("aria-describedby", message.id);
        else field.removeAttribute("aria-describedby");
      }
    },
    Draw({ position, ratio: preset }) {
      ratio.value = preset;
      Object.assign(overlay.style, position);
      Object.assign(cropMarker.style, position);
    },
    Capture({ id }, target) {
      target.focus({ preventScroll: true });
      overlay.setPointerCapture(id);
    },
    Release({ id }) {
      if (overlay.hasPointerCapture(id)) overlay.releasePointerCapture(id);
    },
    Animate: animate,
    Measure({ box }) {
      settle();
      prior = measure(box);

      if (box === "display") clip = clipBox();
    },
    Zoom({ previous }) {
      const { rect } = state.selection;
      const next = measure("display");
      viewport.scrollBy(viewPlan("zoom", prior, clip, next, rect, sourceBox, previous));
      updateMap();
    },
    Reveal({ handle }, target) {
      viewport.scrollBy(
        viewPlan("reveal", (handle ? target : overlay).getBoundingClientRect(), clipBox()),
      );
    },
    Phase: phase,
    Focus({ target, preventScroll }) {
      const field = coordinates[target];
      (field ?? nodes[target]).focus({ preventScroll });
      field?.select();
    },
    Source({ busy, status, retry }) {
      editor.inert = busy;
      dialog.dataset.state = status;

      if (retry) nodes.review.setAttribute("aria-describedby", message.id);
    },
    Preview({ rect: { width, height, left, top } }) {
      preview.width = width;
      preview.height = height;
      preview.getContext("2d").drawImage(source, left, top, width, height, 0, 0, width, height);
      source = null;
    },
    Panel({ review: show }) {
      editor.inert = false;
      editor.hidden = show;
      review.hidden = !show;
    },
  });

  const localCommands = {
    layout,
    abort: () => transfer.abort(),
    drop: () => {
      staged = null;
    },
    close: () => dialog.close(),
    complete() {
      if (local && handoff(local.src)) local = null;
      dropLocal();
      dialog.close();

      if (!visit.aborted) restoreAction(board, id, "crop-start");
    },
  };

  async function respond(request) {
    let event;

    try {
      event = await request;
    } catch (error) {
      dropLocal();
      const { status = 0, name = "", message = "" } = error;
      event = { Failed: { status, name, message, aborted: Boolean(transfer?.signal.aborted) } };
    }

    if (event && dialog.open && !lifetime.signal.aborted) send(event);
  }

  function render(plan, target) {
    state = plan.state;

    for (const effect of plan.effects) {
      const request = execute(effect, target);

      if (request) void respond(request);
    }
  }

  function send(input, event, target = event?.target) {
    const plan = snapshot("crop-session", state, input);

    if (plan.handled) event.preventDefault();
    render(plan, target);
  }

  if (matchMedia("(max-width: 800px) and (max-height: 700px)").matches)
    editor.querySelector("details").open = false;
  render(snapshot("crop-session", sourceBox));
  dialog.showModal();
  layout();
  title.focus();
}
