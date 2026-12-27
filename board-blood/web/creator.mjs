import { confirmAction } from "./interactions.mjs";

let loadedFont;

// A receipt may arrive while another history entry is active. Only that
// original entry should consume the launch, never a new visit to the same URL.
const acceptedTemplates = new WeakMap();

function clipboardImage(data) {
  for (const item of data?.items ?? []) {
    if (item.kind !== "file" || !item.type.startsWith("image/")) continue;
    const file = item.getAsFile();

    if (file) return file;
  }

  return Array.from(data?.files ?? []).find((file) => file.type.startsWith("image/"));
}

// Failed CSS font faces stay failed for the life of the document. Use a
// fresh face for each retry and retain only a completed load.
export async function prepareFont(signal) {
  if (loadedFont) return;
  const response = await fetch("/anton.woff2", { signal });

  if (!response.ok) throw Error("Caption font unavailable.");
  const font = await new FontFace("Anton", await response.arrayBuffer()).load();
  signal.throwIfAborted();
  document.fonts.add(font);
  loadedFont = font;
}

function measureCaption(board, ctx, text) {
  ctx.font = "1000px Anton, sans-serif";
  const widths = new Map();

  function measure(text) {
    if (!widths.has(text)) widths.set(text, Math.round(ctx.measureText(text).width));

    return widths.get(text);
  }

  const words = JSON.parse(board("caption-words", text));

  for (const word of words) {
    word.width = measure(word.text);

    for (const glyph of word.glyphs) glyph.width = measure(glyph.text);
  }

  return { words: JSON.stringify(words), space: String(measure(" ")) };
}

function drawText(board, ctx, layer, metrics, index) {
  const { width, align, uppercase } = layer;
  const text = uppercase ? layer.text.toUpperCase() : layer.text;

  // Keep only the current measurement for each layer while dragging.
  if (metrics[index]?.text !== text) metrics[index] = { text, ...measureCaption(board, ctx, text) };
  const { words, space } = metrics[index];

  const { size, anchor, stroke, baselines, panorama, lines, y, height } = JSON.parse(
    board(
      "lettering",
      JSON.stringify(layer),
      words,
      space,
      String(ctx.canvas.height),
      String(ctx.canvas.width),
    ),
  );

  layer.y = y;
  layer.height = height;

  ctx.font = `${size}px Anton, sans-serif`;
  ctx.textAlign = align;
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  ctx.strokeStyle = layer.stroke;
  ctx.fillStyle = layer.color;
  ctx.lineWidth = stroke;

  if (panorama) {
    metrics[index].ink = Math.max(0, ...lines.map((line) => ctx.measureText(line).width));
    metrics[index].stroke = stroke;
  }

  for (const [i, line] of lines.entries()) {
    const baseline = baselines[i];
    ctx.strokeText(line, anchor, baseline, width);
    ctx.fillText(line, anchor, baseline, width);
  }
}

export function setupCanvas(board, browser) {
  const form = document.querySelector("#creator");
  const field = (name) => form.elements.namedItem(name);
  const canvas = form.querySelector("canvas");
  const ctx = canvas.getContext("2d");
  const outline = form.querySelector(".outline");
  const panel = form.querySelector("#composition");
  const selected = form.querySelector("#selected");
  const details = form.querySelector("#publish-details");
  const images = new Map();
  const metrics = [];
  const controller = new AbortController();
  const { signal } = controller;
  let state;
  let base;
  let dragging;
  let snapshot;
  let submission;
  let original;
  let post;
  let publication;
  let pending;
  let loadedTemplate;
  let templateRequest;
  const publish = details.querySelector('[value="publish"]');
  const skip = details.querySelector('[value="skip"]');
  const discard = details.querySelector('[value="discard"]');
  const message = details.querySelector('[role="status"]');
  const offer = details.querySelector("#contribute");
  const workspace = form.querySelector(".workspace");
  const detail = form.querySelector(".loupe canvas");
  const chooser = selected.querySelector(".layers");
  const layerPicker = panel.querySelector(".layer-picker");
  const layerSelect = layerPicker.querySelector("select");
  const pickerNotice = form.querySelector(".studio-notice");
  const layerNotice = form.querySelector(".layer-notice");
  const scaleLabel = selected.querySelector(".scale span");
  const previous = selected.querySelector('[value="previous"]');
  const next = selected.querySelector('[value="next"]');
  const dimensions = form.querySelector(".readout span");
  let studio;
  let noticeTimeout;

  function feedback(text = "", error = false) {
    clearTimeout(noticeTimeout);
    const notice = panel.hidden ? pickerNotice : layerNotice;

    if (!text) pickerNotice.textContent = layerNotice.textContent = "";
    notice.classList.toggle("error", error);
    notice.textContent = text;

    if (text) noticeTimeout = setTimeout(() => feedback(), error ? 8500 : 3200);
  }

  function studioError(error) {
    if (form.isConnected) feedback(error.message, true);
  }

  function focus(control) {
    if (!form.isConnected) return;
    control.focus({ preventScroll: true });
    const rect = control.getBoundingClientRect();
    const stage = workspace.parentElement;

    const offset =
      panel.contains(control) && getComputedStyle(stage).position === "sticky"
        ? stage.getBoundingClientRect().bottom + dimensions.parentElement.offsetHeight + 8
        : 80;

    if (rect.top < offset || rect.bottom > innerHeight - 12)
      control.scrollIntoView({ block: rect.top < offset ? "start" : "end" });
  }

  // Native Tab navigation can stop behind the sticky canvas because the
  // focused control is technically inside the viewport. Check after the
  // browser's own scroll; never pull a manual pan back to the old focus.
  panel.addEventListener(
    "focusin",
    ({ target }) => {
      if (!target.matches(".inspector :focus-visible, .export :focus-visible")) return;
      requestAnimationFrame(() => {
        if (target !== document.activeElement) return;
        const stage = workspace.parentElement;

        if (getComputedStyle(stage).position !== "sticky") return;
        const edge = dimensions.parentElement.getBoundingClientRect().bottom + 16;
        const overlap = edge - target.getBoundingClientRect().top;

        if (overlap > 0) window.scrollBy(0, -overlap);
      });
    },
    { signal },
  );

  function stopDrag(cancel = false) {
    if (!dragging) return;
    const { id, origin } = dragging;
    dragging = null;
    delete workspace.dataset.drag;

    if (workspace.hasPointerCapture(id)) workspace.releasePointerCapture(id);

    if (cancel) state = JSON.parse(origin);
    update("select", state.selected);
  }

  function transition(action, ticket = "") {
    studio = JSON.parse(
      board(
        "studio",
        action,
        JSON.stringify(studio) ?? "",
        String(ticket),
        publication?.mode ?? "editable",
      ),
    );

    if (studio.locked) stopDrag();

    panel.disabled = studio.locked;
    form.dataset.work = studio.work;
    form.setAttribute("aria-busy", String(studio.locked));
    panel.hidden = !studio.editing;
    details.hidden = !studio.review;
    field("base").disabled = !studio.pick;

    return studio.effect;
  }

  transition("reset");

  function projectCanvas() {
    const box = canvas.getBoundingClientRect();
    const measured = metrics[state.selected];

    const view = JSON.parse(
      board(
        "canvas-view",
        JSON.stringify(state),
        String(measured?.ink ?? 0),
        String(measured?.stroke ?? 0),
        String(box.width),
        String(box.height),
        String(matchMedia("(pointer: coarse)").matches),
      ),
    );

    outline.querySelector("span").hidden = !view.handle;

    return view;
  }

  const observer = new ResizeObserver(() => {
    if (base && !outline.hidden) projectCanvas();
    // Rotating a phone may move the inspector into its own scrollport.
    const active = document.activeElement;
    const inspector = active?.closest("#composition .inspector");

    if (!inspector || inspector.scrollHeight <= inspector.clientHeight) return;
    const box = active.getBoundingClientRect();
    const bounds = inspector.getBoundingClientRect();

    if (box.top < bounds.top || box.bottom > bounds.bottom)
      inspector.scrollTop += box.top - bounds.top - inspector.clientHeight / 3;
  });

  observer.observe(canvas);

  // Sample the flattened artwork, never the selection chrome. Keep this
  // secondary view out of pointer routing, focus order and the export path.
  function magnify(plan) {
    detail.parentElement.hidden = !plan;

    if (!plan) return;
    detail.parentElement.classList.toggle("horizontal", plan.horizontal);
    detail.parentElement.classList.toggle("small", plan.small);
    detail.width = plan.width;
    detail.height = plan.height;
    detail.getContext("2d").drawImage(canvas, ...plan.source, 0, 0, detail.width, detail.height);
  }

  function draw() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(base, 0, 0);

    metrics.length = state.layers.length;

    for (const [index, layer] of state.layers.entries()) {
      if (layer.image)
        ctx.drawImage(images.get(layer.image), layer.x, layer.y, layer.width, layer.height);
      else drawText(board, ctx, layer, metrics, index);
    }

    const layer = state.layers[state.selected];
    const view = projectCanvas();
    workspace.classList.toggle("centered", view.centered);
    selected.hidden = outline.hidden = !layer;
    magnify(view.detail);
    dimensions.textContent = view.dimensions;
    workspace.ariaLabel = `Meme canvas, ${view.dimensions}`;
    dimensions.dataset.layer = view.count;
    layerPicker.hidden = !view.picker;

    if (view.picker && layerPicker.firstElementChild.textContent !== view.count)
      layerPicker.firstElementChild.textContent = view.count;

    if (!layer) return;
    Object.assign(outline.style, view.outline);

    for (const name of ["x", "y", "width"]) field(name).value = String(layer[name]);
  }

  function labelLayer(label, index) {
    const button = chooser.children[index];
    button.dataset.name = label.name;
    button.ariaLabel = button.title = label.title;
    button.lastChild.textContent = label.preview;
    layerSelect.options[index].text = label.option;
  }

  function update(action, a = "", b = "", ...extra) {
    if (action !== "drag" && action !== "stretch") stopDrag();
    const origin = dragging?.origin ?? JSON.stringify(state);

    const result = board("compose", origin, action, String(a), String(b), ...extra);

    if (!result.startsWith("{")) throw Error(result);
    const change = JSON.parse(result);
    state = change.state;

    if (change.release) {
      images.get(change.release)?.close();
      images.delete(change.release);
    }

    draw();
    const current = state.layers[state.selected];

    if (!current) {
      chooser.replaceChildren();
      focus(panel.querySelector('[value="caption"]'));

      return;
    }

    if (change.scale) scaleLabel.textContent = field("scale").ariaValueText = change.scale;

    if (change.label) labelLayer(change.label, state.selected);

    if (!change.options.length) return;

    const refocus = chooser.contains(document.activeElement);
    previous.disabled = change.first;
    next.disabled = change.last;

    // Retain the strip and its focus/scroll position through selection,
    // numeric edits and every keyboard repeat. Only rebuild on structural edits.
    if (chooser.childElementCount !== change.options.length) {
      // A native picker gives direct access to every layer when the
      // two-slot strip can no longer show all choices at once.
      layerSelect.replaceChildren(...change.options.map((_, i) => new Option("", String(i))));
      chooser.replaceChildren(
        ...change.options.map((_, index) => {
          const button = document.createElement("button");
          button.type = "button";
          button.dataset.layer = String(index);
          button.ariaPressed = String(index === state.selected);
          const image = images.get(state.layers[index].image);

          if (image) {
            const thumb = document.createElement("canvas");
            thumb.width = thumb.height = 48;
            thumb.getContext("2d").drawImage(image, 0, 0, 48, 48);
            button.append(thumb);
          }

          button.append(document.createElement("span"));

          return button;
        }),
      );
    }

    change.options.forEach((label, index) => {
      const button = chooser.children[index];
      button.ariaPressed = String(index === state.selected);
      labelLayer(label, index);
    });
    layerSelect.selectedIndex = state.selected;
    layerSelect.ariaLabel = change.picker;
    const active = chooser.children[state.selected];

    if (refocus || change.refocus) focus(active);

    if (
      active.offsetLeft < chooser.scrollLeft ||
      active.offsetLeft + active.offsetWidth > chooser.scrollLeft + chooser.clientWidth
    )
      chooser.scrollLeft = active.offsetLeft;
    selected.querySelector(".typography").hidden = Boolean(current.image);
    field("caption").value = current.text;
    field("fill").value = current.color;
    field("stroke").value = current.stroke;
    field("align").value = current.align;
    field("uppercase").checked = current.uppercase;
    field("scale").value = String(current.scale);

    if (change.focus) focus(field("caption"));
  }

  function reset() {
    stopDrag();
    feedback();
    chooser.replaceChildren();
    layerSelect.replaceChildren();
    base?.close();
    base = null;
    state = null;
    canvas.width = canvas.height = 0;
    outline.hidden = true;
    detail.width = detail.height = 0;

    for (const image of images.values()) image.close();
    images.clear();
    metrics.length = 0;
    snapshot = null;
    original = post = pending = loadedTemplate = null;
    publication = null;
    details.disabled = false;
    skip.hidden = true;
    discard.hidden = true;
    publish.textContent = "Publish meme";
    clearHint();
    field("templateName").required = false;
    field("templateName").parentElement.hidden = true;

    for (const input of details.querySelectorAll("input,select,textarea,[value=back]"))
      input.disabled = false;
    const preview = details.querySelector("img");

    if (preview.src) URL.revokeObjectURL(preview.src);
    preview.removeAttribute("src");
    form.reset();
  }

  function templateIntent(action, accepted) {
    const url = new URL(location.href);
    const ids = url.searchParams.getAll("template");

    const effect = board(
      "template-intent",
      action,
      ids[0] ?? "",
      accepted ?? String(Boolean(pending)),
      String(ids.length),
    );

    if (effect === "clear") {
      url.searchParams.delete("template");
      history.replaceState(history.state, "", url);
    }

    return effect;
  }

  async function select(file, action, templateId = null) {
    if (!file) return;
    const effect = transition(action);

    if (effect === "ignore") return;
    const request = studio.ticket;
    feedback();

    try {
      await decode(file, effect, templateId, request);
    } catch (error) {
      if (request === studio.ticket && form.isConnected) throw error;
    } finally {
      if (transition("cancel", request) === "cancel")
        focus(field(effect === "insert" ? "insert" : "base"));
    }
  }

  async function decode(file, effect, templateId, request) {
    const check = board("creator-image", file.type, String(file.size));

    if (check !== "ok") throw Error(check);

    if (browser.still(new Uint8Array(await file.arrayBuffer())) !== file.type)
      throw Error("Can’t use this file. Pick a still JPG, PNG or WebP.");

    const image = await createImageBitmap(file);

    if (request !== studio.ticket || !form.isConnected) return image.close();

    const initial = board("creator-image", "decoded", String(image.width), String(image.height));

    if (!initial.startsWith("{")) {
      image.close();
      throw Error(initial);
    }

    if (effect === "insert") {
      const key = crypto.randomUUID();
      images.set(key, image);

      try {
        update("insert", image.width, image.height, key);
        transition("finish", request);
        focus(chooser.children[state.selected]);
      } catch (error) {
        images.delete(key);
        image.close();
        throw error;
      }

      return;
    }

    if (
      base &&
      !(await confirmAction(
        browser,
        "Replace the composition",
        "local",
        undefined,
        `All layers and publish details will be lost. This can’t be undone. New image: ${image.width}×${image.height}.`,
      ))
    )
      return image.close();

    if (
      request !== studio.ticket ||
      !form.isConnected ||
      (templateId && templateIntent("load") !== templateId)
    )
      return image.close();
    reset();
    transition("finish", request);

    if (!templateId) templateIntent("clear");
    base = image;
    loadedTemplate = templateId;
    original = templateId ? null : file;
    offer.hidden = !original;
    state = JSON.parse(initial);
    canvas.width = image.width;
    canvas.height = image.height;
    draw();
    focus(panel.querySelector('[value="caption"]'));
  }

  function exportFile() {
    return new Promise((resolve, reject) =>
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(Error("PNG export failed.")))),
    );
  }

  async function command(action) {
    if (details.disabled) return;
    const effect = transition(action);

    feedback();

    if (effect === "edit") {
      publish.textContent = "Publish meme";
      clearHint();

      if (getComputedStyle(workspace.parentElement).position === "sticky") {
        panel.scrollIntoView({ block: "start" });

        return focus(chooser.children[state.selected] || panel.querySelector('[value="caption"]'));
      }

      return focus(panel.querySelector('[value="details"]'));
    }

    if (effect === "layer") return update(action);

    if (effect === "local" || effect === "discard-local") {
      const { ticket } = studio;

      const accepted = await confirmAction(
        browser,
        "Discard composition",
        effect,
        undefined,
        studio.warning || undefined,
      );

      if (
        accepted &&
        form.isConnected &&
        !details.disabled &&
        transition("confirmed", ticket) === "clear"
      ) {
        reset();
        templateIntent("clear");
        focus(field("base"));
      }

      return;
    }

    const { ticket: request, output } = studio;

    if (!output) return;
    const control = panel.querySelector(`[value="${effect}"]`);
    let file;

    const preparing =
      output.preparing &&
      setTimeout(() => {
        if (studio.ticket === request && form.isConnected) {
          if (document.activeElement === document.body) workspace.focus({ preventScroll: true });
          feedback(output.preparing);
        }
      }, 100);

    try {
      if (output.clipboard)
        await navigator.clipboard.write([new ClipboardItem({ "image/png": exportFile() })]);
      else file = await exportFile();
    } catch (error) {
      if (transition("cancel", request) !== "ignore" && form.isConnected) {
        focus(control);
        throw output.failure ? Error(output.failure) : error;
      }

      return;
    } finally {
      clearTimeout(preparing);

      if (preparing && studio.ticket === request) feedback();
    }

    if (transition("finish", request) === "ignore" || !form.isConnected) return;

    if (output.download) {
      const anchor = document.createElement("a");
      anchor.download = output.download;
      anchor.href = URL.createObjectURL(file);
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(anchor.href), 1000);
    }

    if (!studio.review) {
      feedback(output.success);

      return focus(control);
    }

    snapshot = file;
    submission = crypto.randomUUID();
    const preview = details.querySelector("img");

    if (preview.src) URL.revokeObjectURL(preview.src);
    preview.src = URL.createObjectURL(snapshot);

    if (
      details.getBoundingClientRect().top < 72 ||
      getComputedStyle(workspace.parentElement).position === "sticky"
    )
      details.scrollIntoView({ block: "start" });
    focus(field("title"));
  }

  form.onclick = (event) => {
    const button = event.target.closest('button[type="button"]');

    if (button?.hasAttribute("data-layer")) {
      feedback();

      return update("select", button.dataset.layer);
    }

    if (button === previous || button === next) return update(button.value);

    if (button) command(button.value).catch(studioError);
  };

  function clearHint() {
    message.textContent = "";
    field("templateName").removeAttribute("aria-invalid");
    field("templateName").removeAttribute("aria-describedby");
  }

  field("templateName").oninvalid = (event) => {
    event.preventDefault();
    message.textContent = "Enter a name for your public template.";
    event.target.setAttribute("aria-invalid", "true");
    event.target.setAttribute("aria-describedby", "review-status");
    focus(event.target);
  };

  form.onchange = (event) => {
    const input = event.target;

    if (input === layerSelect) {
      feedback();

      return update("select", input.value);
    }

    if (input.name === "contribute") {
      clearHint();
      field("templateName").required = input.checked;
      field("templateName").parentElement.hidden = !input.checked;

      if (input.checked) {
        field("templateName").focus({ preventScroll: true });

        if (publish.getBoundingClientRect().bottom > innerHeight - 20)
          publish.scrollIntoView({ block: "end" });
      }
    }

    if (input.type === "file") {
      const file = input.files[0];
      input.value = "";
      select(file, input.name).catch(studioError);
    }
  };

  form.addEventListener("focusout", ({ target: input }) => {
    if (input.type !== "number" || input.disabled) return;

    if (input.name === "width") update("size", input.value);

    if (input.name === "x" || input.name === "y")
      update("move", field("x").value, field("y").value);
  });

  form.onkeydown = (event) => {
    if (chooser.contains(event.target) && ["ArrowLeft", "ArrowRight"].includes(event.key)) {
      event.preventDefault();
      update(event.key === "ArrowLeft" ? "previous" : "next");
    }

    if (event.key === "Enter" && !event.isComposing && event.target.type === "number") {
      event.preventDefault();
      const input = event.target;
      input.blur();
      focus(input);
    }
  };

  form.oninput = (event) => {
    if (details.contains(event.target) && !pending) clearHint();

    if (!event.target.closest(".typography")) return;
    update(
      "style",
      field("caption").value,
      field("fill").value,
      field("stroke").value,
      field("align").value,
      String(field("uppercase").checked),
      field("scale").value,
      chooser.children[state.selected].dataset.name,
    );
  };

  workspace.onkeydown = (event) => {
    if (studio.locked || event.isComposing || event.altKey || event.metaKey || event.ctrlKey)
      return;

    const action = board(
      "creator-key",
      event.key,
      String(Boolean(dragging)),
      String(state.layers.length),
    );

    if (action === "ignore") return;
    event.preventDefault();

    if (action === "cancel") stopDrag(true);
    else update(action, event.key, event.shiftKey);
  };

  workspace.onpointerdown = (event) => {
    if (studio.locked || dragging || !event.isPrimary || event.button !== 0) return;

    if (form.contains(document.activeElement) && document.activeElement.type === "number")
      document.activeElement.blur();
    const box = canvas.getBoundingClientRect();

    if (!event.target.matches("span")) {
      const x = ((event.clientX - box.left) * canvas.width) / box.width;
      const y = ((event.clientY - box.top) * canvas.height) / box.height;

      const index = board(
        "target",
        JSON.stringify(state),
        "hit",
        String(Math.floor(x)),
        String(Math.floor(y)),
      );

      if (index === "none") return;
      update("select", index);
    }

    feedback();
    workspace.focus({ preventScroll: true });
    dragging = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      action: event.target.matches("span") ? "stretch" : "drag",
      origin: JSON.stringify(state),
      box,
    };
    workspace.dataset.drag = dragging.action;
    workspace.setPointerCapture(event.pointerId);
  };

  workspace.onpointermove = (event) => {
    if (studio.locked || dragging?.id !== event.pointerId) return;
    const { box, action, x, y } = dragging;
    update(action, (event.clientX - x) / box.width, (event.clientY - y) / box.height);
  };

  workspace.onpointerup = (event) => {
    if (dragging?.id === event.pointerId) stopDrag();
  };

  workspace.onpointercancel = workspace.onlostpointercapture = (event) => {
    if (dragging?.id === event.pointerId) stopDrag(true);
  };

  window.addEventListener("blur", () => stopDrag(true), { signal });

  window.addEventListener(
    "paste",
    (event) => {
      if (
        !form.isConnected ||
        event.defaultPrevented ||
        !studio.pick ||
        document.querySelector("dialog:modal") ||
        (event.target instanceof Element &&
          event.target.closest(
            "input:not([type=file]),textarea,[contenteditable]:not([contenteditable=false]),[role=textbox],dialog,[role=dialog],[role=alertdialog]",
          ))
      )
        return;
      const file = clipboardImage(event.clipboardData);

      if (file) {
        event.preventDefault();
        select(file, "paste").catch(studioError);
      }
    },
    { signal },
  );
  window.addEventListener(
    "beforeunload",
    (event) => {
      if (base) event.preventDefault();
    },
    { signal },
  );

  async function loadTemplate() {
    const entry = globalThis.navigation?.currentEntry;
    const accepted = acceptedTemplates.get(entry);

    if (accepted) {
      // Replacing history mid-traversal aborts the browser's finished promise.
      await navigation.transition?.finished.catch(() => {});

      if (navigation.currentEntry !== entry || !form.isConnected) return;
      acceptedTemplates.delete(entry);
      templateIntent("accepted", accepted);
    }

    const path = templateIntent("load");

    if (path === "keep" || path === loadedTemplate) return;
    const request = studio.ticket;
    templateRequest?.abort();
    const read = new AbortController();
    templateRequest = read;
    const timeout = AbortSignal.timeout(Number(browser("editor-deadline", "template")));

    try {
      const response = await fetch(path, {
        signal: AbortSignal.any([signal, read.signal, timeout]),
      });

      if (!response.ok) throw Error("Template unavailable.");
      const file = await response.blob();

      if (request === studio.ticket && form.isConnected && templateIntent("load") === path)
        await select(file, "base", path);
    } catch (error) {
      if (
        !signal.aborted &&
        !read.signal.aborted &&
        form.isConnected &&
        templateIntent("load") === path
      )
        studioError(
          error.name === "TimeoutError"
            ? Error("Template timed out. Choose it again to retry.")
            : error,
        );
    } finally {
      if (templateRequest === read) templateRequest = null;
    }
  }

  void loadTemplate();

  function advance(event, value = "", detail = "") {
    publication = JSON.parse(
      board("publication", event, JSON.stringify(publication.state), value, detail),
    );

    return publication;
  }

  async function submit(action, transfer) {
    if (!snapshot || details.disabled) return;
    const effect = transition(action);

    if (effect === "ignore") return;

    if (effect === "accepted") return post;

    if (effect === "prepare") {
      const request = board(
        "creator-request",
        JSON.stringify({
          title: field("title").value,
          tags: field("tags").value,
          visibility: field("visibility").value,
          submission,
          size: snapshot.size,
          local: Boolean(original),
          contribute: field("contribute").checked,
          name: field("templateName").value,
        }),
      );

      if (!request.startsWith("{")) {
        message.textContent = request;
        focus(message);

        return;
      }

      const plan = JSON.parse(request);
      const files = { snapshot, original };
      pending = { entry: globalThis.navigation?.currentEntry };

      for (const { operation, fields, file, filename } of plan.forms) {
        const body = new FormData();

        for (const [key, value] of fields) body.set(key, value);

        if (file) body.set("file", files[file], filename);
        pending[operation] = body;
      }

      publication = plan.publication;
    }

    details.disabled = true;
    message.textContent = "";
    message.focus({ preventScroll: true });
    const work = publication;

    async function send({ steps }) {
      for (const { action, form, lookup, timeout, label, message: status } of steps) {
        publish.textContent = label;
        message.textContent = status;
        const request = AbortSignal.any([signal, AbortSignal.timeout(timeout)]);
        const result = await transfer(action, pending[form], request);
        signal.throwIfAborted();
        const reply = board("upload-reply", action, String(lookup), JSON.stringify(result));

        if (reply.startsWith("{")) return JSON.parse(reply);

        if (reply !== "continue") throw Error(reply);
      }

      throw Error("Upload unavailable. Retry to upload again.");
    }

    try {
      for (const task of work.transfers) {
        try {
          const result = await send(task);

          advance(task.operation);

          if (task.operation === "publish") post = result;
        } catch (error) {
          if (signal.aborted) return;

          const recovery = advance(
            "failed",
            `${task.operation}:${error.upload ?? error.status ?? error.name}`,
            String(error.message),
          );

          if (recovery.unlock) {
            pending = null;
            // Only a definitive rejection can reopen editing. Keep the
            // snapshot and submission key in review for an immediate retry.
            message.textContent = recovery.message;
            publish.textContent = recovery.label;
            focus(message);

            return;
          }
        }
      }

      const next = advance("settled");

      if (!next.transfers.length) {
        if (loadedTemplate) {
          if (pending.entry?.key === globalThis.navigation?.currentEntry?.key)
            templateIntent("accepted", loadedTemplate);
          else acceptedTemplates.set(pending.entry, loadedTemplate);
        }

        return post;
      }

      message.textContent = next.errors;

      if (next.message) {
        const receipt = document.createElement("strong");
        receipt.textContent = next.message;
        message.append(receipt);
      }

      skip.hidden = !next.skip;
      discard.hidden = !next.discard;
      publish.textContent = next.label;
      focus(message);

      for (const input of details.querySelectorAll("input,select,textarea,[value=back]"))
        input.disabled = true;
    } finally {
      details.disabled = false;

      if (
        message.textContent &&
        form.isConnected &&
        publish.getBoundingClientRect().bottom > innerHeight - 12
      )
        publish.scrollIntoView({ block: "end" });
    }
  }

  return {
    loadTemplate,
    submit,
    accepted(result) {
      transition("reset");
      reset();
      void loadTemplate();

      return board("upload-receipt", result.id, String(result.processing), "creator", "");
    },
    suspend() {
      templateRequest?.abort();
      stopDrag(true);
      feedback();
      transition("leave");
    },
    dispose() {
      transition("reset");
      observer.disconnect();
      controller.abort();
      reset();
    },
  };
}
