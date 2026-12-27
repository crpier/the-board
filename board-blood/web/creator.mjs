import { applyControls } from "../platform/dom.mjs";
import { bindCommands, readScope, runEffects } from "../platform/effects.mjs";
import { bridge } from "./bridge.mjs";
import { confirmAction } from "./interactions.mjs";

let loadedFont;

// A receipt may arrive while another history entry is active. Only that
// original entry should consume the launch, never a new visit to the same URL.
const acceptedTemplates = new WeakMap();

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

export function canvasBridge(module, ctx) {
  // The cache belongs to one editor, and only the active layer binds it during paint.
  let widths;

  const board = bridge(module, {
    advance(text) {
      if (!widths.has(text)) widths.set(text, Math.round(ctx.measureText(text).width));

      return widths.get(text);
    },
    font(size, stroke) {
      ctx.font = `${size}px Anton, sans-serif`;
      ctx.lineWidth = stroke;
    },
    line(text, x, y, width, panorama) {
      ctx.strokeText(text, x, y, width);
      ctx.fillText(text, x, y, width);

      return panorama ? ctx.measureText(text).width : 0;
    },
  });

  board.drawText = (layer, metrics, index) => {
    const text = layer.uppercase ? layer.text.toUpperCase() : layer.text;

    if (metrics[index]?.text !== text) {
      metrics[index] = { text, widths: new Map() };
      ctx.font = "1000px Anton, sans-serif";
    }

    widths = metrics[index].widths;
    ctx.textAlign = layer.align;
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    ctx.strokeStyle = layer.stroke;
    ctx.fillStyle = layer.color;

    const { y, height, ink, stroke } = board.plan(
      "paint",
      JSON.stringify({ ...layer, text }),
      ctx.canvas.height,
      ctx.canvas.width,
    );

    widths = undefined;
    layer.y = y;
    layer.height = height;
    Object.assign(metrics[index], { ink, stroke });
  };

  return board;
}

export function setupCanvas(module, browser) {
  const form = document.querySelector("#creator");
  const field = (name) => form.elements.namedItem(name);
  const canvas = form.querySelector("canvas");
  const ctx = canvas.getContext("2d");
  const board = canvasBridge(module, ctx);
  const bindings = board.plan("creator-bindings", "");

  const value = (name) =>
    field(name).type === "checkbox" ? field(name).checked : field(name).value;

  const values = (names) => Object.fromEntries(names.map((name) => [name, value(name)]));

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
  let publication;
  let pending;
  let loadedTemplate;
  const templates = readScope();

  const review = Object.fromEntries(
    Array.from(details.elements, (node) => [node.name || node.value, node]),
  );

  Object.assign(review, { panel, details, base: field("base") });
  const { publish, templateName, contribute } = review;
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
  const dimensions = form.querySelector(".readout span");

  const inspectorNodes = {
    selected,
    outline,
    dimensions,
    picker: layerPicker,
    count: layerPicker.firstElementChild,
    previous: selected.querySelector('[value="previous"]'),
    next: selected.querySelector('[value="next"]'),
    typography: selected.querySelector(".typography"),
  };

  const addCaption = panel.querySelector('[value="caption"]');
  const stage = workspace.parentElement;
  const sticky = () => getComputedStyle(stage).position === "sticky";
  const layout = (event) => board("creator-layout", JSON.stringify(event));
  let studio;
  let noticeTimeout;

  function feedback(text = "", error = false) {
    clearTimeout(noticeTimeout);
    const notice = panel.hidden ? pickerNotice : layerNotice;

    if (!text) pickerNotice.textContent = layerNotice.textContent = "";
    notice.classList.toggle("error", error);
    notice.textContent = text;

    if (text)
      noticeTimeout = setTimeout(() => feedback(), error ? bindings.error : bindings.notice);
  }

  function studioError(error) {
    if (form.isConnected) feedback(error.message, true);
  }

  function focus(control) {
    if (!form.isConnected) return;
    control.focus({ preventScroll: true });
    const box = control.getBoundingClientRect();
    const readout = dimensions.parentElement.offsetHeight;

    const bottom =
      panel.contains(control) && sticky() ? stage.getBoundingClientRect().bottom : null;

    const block = layout({ Focus: { box, readout, stage: bottom, viewport: innerHeight } });

    if (block !== "none") control.scrollIntoView({ block });
  }

  // Native Tab navigation can stop behind the sticky canvas because the
  // focused control is technically inside the viewport. Check after the
  // browser's own scroll; never pull a manual pan back to the old focus.
  panel.addEventListener(
    "focusin",
    ({ target }) => {
      if (!target.matches(".inspector :focus-visible, .export :focus-visible")) return;
      requestAnimationFrame(() => {
        if (target !== document.activeElement || !sticky()) return;
        const edge = dimensions.parentElement.getBoundingClientRect().bottom;
        const top = target.getBoundingClientRect().top;
        const delta = Number(layout({ Tab: { top, edge } }));

        if (delta) window.scrollBy(0, delta);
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
    studio = board.plan(
      "studio",
      action,
      JSON.stringify(studio) ?? "",
      ticket,
      publication?.mode ?? "editable",
    );

    if (studio.locked) stopDrag();

    applyControls(review, studio.controls);
    form.dataset.work = studio.work;
    form.setAttribute("aria-busy", String(studio.locked));

    return studio.effect;
  }

  transition("reset");

  function projectCanvas() {
    const box = canvas.getBoundingClientRect();
    const measured = metrics[state.selected];

    const view = board.plan(
      "canvas-view",
      JSON.stringify(state),
      measured?.ink ?? 0,
      measured?.stroke ?? 0,
      box.width,
      box.height,
      matchMedia("(pointer: coarse)").matches,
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
    const height = inspector.clientHeight;
    inspector.scrollTop += Number(layout({ Rotate: { box, bounds, height } }));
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
      else board.drawText(layer, metrics, index);
    }

    const layer = state.layers[state.selected];
    const view = projectCanvas();
    workspace.classList.toggle("centered", view.centered);
    applyControls(inspectorNodes, view.controls);
    magnify(view.detail);
    workspace.ariaLabel = view.accessible;
    dimensions.dataset.layer = view.count;

    if (!layer) return;
    Object.assign(outline.style, view.outline);

    for (const name of bindings.geometry) field(name).value = String(layer[name]);
  }

  function labelLayer(label) {
    const { index, pressed } = label;
    const button = chooser.children[index];
    button.ariaPressed = String(pressed);
    button.dataset.name = label.name;
    button.ariaLabel = button.title = label.title;
    button.lastChild.textContent = label.preview;
    layerSelect.options[index].text = label.option;
  }

  function update(edit, index = "") {
    stopDrag();
    const action = typeof edit === "string" ? edit : JSON.stringify(edit);
    const result = board("compose", JSON.stringify(state), action, index);

    if (!result.startsWith("{")) throw Error(result);
    applyChange(JSON.parse(result));
  }

  function applyChange(change) {
    state = change.state;

    if (change.release) {
      images.get(change.release)?.close();
      images.delete(change.release);
    }

    draw();
    const { inspector } = change;

    const refocus = chooser.contains(document.activeElement);

    if (change.strip) {
      layerSelect.innerHTML = change.strip.options;
      chooser.innerHTML = change.strip.buttons;

      for (const thumb of chooser.querySelectorAll("canvas")) {
        const layer = state.layers[thumb.parentElement.dataset.layer];
        thumb.getContext("2d").drawImage(images.get(layer.image), 0, 0, thumb.width, thumb.height);
      }
    }

    if (!state.layers.length) return focus(addCaption);

    if (change.scale) scaleLabel.textContent = field("scale").ariaValueText = change.scale;

    if (change.label) labelLayer(change.label);

    if (!inspector) return;
    change.options.forEach(labelLayer);
    layerSelect.selectedIndex = state.selected;
    layerSelect.ariaLabel = inspector.picker;
    const active = chooser.children[state.selected];

    if (refocus || inspector.refocus) focus(active);
    const { offsetLeft, offsetWidth } = active;
    const { scrollLeft, clientWidth } = chooser;
    const strip = { offsetLeft, offsetWidth, scrollLeft, clientWidth };
    chooser.scrollLeft = Number(layout({ Strip: strip }));
    applyControls(inspectorNodes, inspector.controls);

    for (const [name, value] of Object.entries(inspector.values)) field(name).value = value;
    field("uppercase").checked = inspector.uppercase;

    if (inspector.focus) focus(field("caption"));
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
    original = pending = loadedTemplate = null;
    publication = null;
    details.disabled = false;
    hint("reset");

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
      ids.length,
    );

    if (effect === "clear") {
      url.searchParams.delete("template");
      history.replaceState(history.state, "", url);
    }

    return effect;
  }

  function exportFile() {
    return new Promise((resolve, reject) =>
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(Error("PNG export failed.")))),
    );
  }

  async function command(action, layer, file, path = "") {
    if (details.disabled) return;
    const effect = transition(action);

    feedback();

    if (effect === "edit") {
      hint("clear");

      if (sticky()) {
        panel.scrollIntoView({ block: "start" });

        return focus(chooser.children[state.selected] || addCaption);
      }

      return focus(panel.querySelector('[value="details"]'));
    }

    if (effect === "layer") return update(action, layer);

    if (effect === "ignore") return;
    const { ticket, output } = studio;

    const source = JSON.stringify({
      ticket,
      action: effect,
      mime: file?.type ?? "",
      size: file?.size ?? 0,
      path,
    });

    const plan = (stage) =>
      board.plan(
        "creator-work",
        JSON.stringify(studio),
        source,
        JSON.stringify(stage),
        path && templateIntent("load"),
      );

    const advance = (_, outcome, value) =>
      plan(outcome === "error" ? { Failed: { message: value.message } } : value);

    let image, encoded, key;
    const size = () => ({ width: image.width, height: image.height });

    const handlers = {
      async identify() {
        const mime = browser.still(new Uint8Array(await file.arrayBuffer()));

        return { Identified: { mime: mime ?? "" } };
      },
      async decode() {
        image = await createImageBitmap(file);

        return { Decoded: size() };
      },
      async confirm({ label, dialog, warning }) {
        if (!(await confirmAction(browser, label, dialog, undefined, warning))) return "Cancelled";

        return image ? { Approved: size() } : "Confirmed";
      },
      async copy() {
        await navigator.clipboard.write([new ClipboardItem({ "image/png": exportFile() })]);

        return "Encoded";
      },
      async encode() {
        encoded = await exportFile();

        return "Encoded";
      },
    };

    function preparing() {
      if (ticket !== studio.ticket || !form.isConnected) return;

      if (document.activeElement === document.body) workspace.focus({ preventScroll: true });
      feedback(output.preparing);
    }

    const timer = output?.preparing && setTimeout(preparing, 100);

    try {
      const next = await runEffects(plan("Start"), handlers, advance, signal);

      if (!next || ticket !== studio.ticket || !form.isConnected || details.disabled) return;

      if (next.error) throw Error(next.error);

      if (next.discard && transition("confirmed", ticket) === "clear") {
        reset();
        templateIntent("clear");
        focus(field("base"));
      } else if (next.insert) {
        key = crypto.randomUUID();
        images.set(key, image);
        update({ Insert: { image: key, ...size() } });
        image = null;
        transition("finish", ticket);
        focus(chooser.children[state.selected]);
      } else if (next.initial) {
        reset();
        transition("finish", ticket);

        if (next.local) templateIntent("clear");
        base = image;
        image = null;
        loadedTemplate = path;
        original = next.local ? file : null;
        offer.hidden = !next.local;
        state = next.initial;
        canvas.width = state.width;
        canvas.height = state.height;
        draw();
        focus(addCaption);
      } else if (next.output && transition("finish", ticket) !== "ignore") {
        feedback(next.output.success);
        present(encoded, next.output, effect);
      }
    } finally {
      clearTimeout(timer);

      if (image && key) images.delete(key);
      image?.close();

      if (studio.locked && ticket === studio.ticket && transition("cancel", ticket) === "cancel")
        focus(file ? field(effect) : panel.querySelector(`[value="${effect}"]`));
    }
  }

  function present(file, output, effect) {
    if (output.download) {
      const anchor = document.createElement("a");
      anchor.download = output.download;
      anchor.href = URL.createObjectURL(file);
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(anchor.href), 1000);
    }

    if (!studio.review) return focus(panel.querySelector(`[value="${effect}"]`));

    snapshot = file;
    submission = crypto.randomUUID();
    const preview = details.querySelector("img");

    if (preview.src) URL.revokeObjectURL(preview.src);
    preview.src = URL.createObjectURL(snapshot);

    if (details.getBoundingClientRect().top < 72 || sticky())
      details.scrollIntoView({ block: "start" });
    focus(field("title"));
  }

  form.onclick = (event) => {
    const button = event.target.closest('button[type="button"]');

    if (button) command(button.value, button.dataset.layer).catch(studioError);
  };

  function hint(action) {
    const view = board.plan("template-field", action, contribute.checked);
    message.textContent = view.message;
    templateName.required = view.required;
    templateName.parentElement.hidden = view.hidden;
    templateName.ariaInvalid = view.invalid ? "true" : null;

    if (view.invalid) templateName.setAttribute("aria-describedby", message.id);
    else templateName.removeAttribute("aria-describedby");

    if (view.focus) focus(templateName);
  }

  templateName.oninvalid = (event) => {
    event.preventDefault();
    hint("invalid");
  };

  form.onchange = (event) => {
    const input = event.target;

    if (input === layerSelect) return command("select", input.value).catch(studioError);

    if (input === contribute) {
      hint("change");

      if (input.checked && publish.getBoundingClientRect().bottom > innerHeight - 20)
        publish.scrollIntoView({ block: "end" });
    }

    if (input.type === "file") {
      const file = input.files[0];
      input.value = "";

      if (file) command(input.name, undefined, file).catch(studioError);
    }
  };

  form.addEventListener("focusout", ({ target: input }) => {
    if (input.type !== "number" || input.disabled) return;

    update({ Geometry: { field: input.name, ...values(bindings.geometry) } });
  });

  form.onkeydown = (event) => {
    const scope = event.target.closest("[data-keys]")?.dataset.keys;

    if (!scope || studio.locked) return;
    const key = JSON.stringify(event, bindings.keyboard);
    const action = board.plan("creator-key", key, Boolean(dragging), state.layers.length, scope);

    if (!action) return;
    event.preventDefault();

    if (action === "Cancel") stopDrag(true);
    else if (action === "Commit") {
      event.target.blur();
      focus(event.target);
    } else update(action.Edit.edit);
  };

  form.oninput = (event) => {
    if (details.contains(event.target) && !pending) hint("clear");

    if (!event.target.closest(".typography")) return;
    const name = chooser.children[state.selected].dataset.name;
    update({ Style: { ...values(bindings.typography), name } });
  };

  const pointer = bindCommands({
    CaptureLayer({ start }) {
      if (start.select != null) update("select", start.select);
      feedback();
      workspace.focus({ preventScroll: true });
      dragging = { id: start.id, start, origin: JSON.stringify(state) };
      workspace.dataset.drag = start.action;
      workspace.setPointerCapture(start.id);
    },
    Apply({ change }) {
      applyChange(change);
    },
    Release({ restore }) {
      stopDrag(restore);
    },
  });

  function gesture(event) {
    if (studio.locked || (!dragging && event.type !== "pointerdown")) return;
    const active = document.activeElement;

    if (
      !dragging &&
      event.isPrimary &&
      !event.button &&
      form.contains(active) &&
      active.type === "number"
    )
      active.blur();
    const sample = JSON.stringify(event, bindings.pointer);
    const start = JSON.stringify(dragging?.start ?? null);
    const box = dragging ? "" : JSON.stringify(canvas.getBoundingClientRect());

    const step = board.plan(
      "creator-pointer",
      sample,
      start,
      box,
      event.target.matches("span"),
      dragging?.origin ?? JSON.stringify(state),
    );

    if (step) pointer(step);
  }

  for (const name of bindings.gestures) workspace.addEventListener(name, gesture, { signal });

  window.addEventListener("blur", () => stopDrag(true), { signal });

  function paste(event) {
    if (!form.isConnected || event.defaultPrevented || !event.clipboardData) return;
    const { items, files } = event.clipboardData;
    const sources = [...(items ?? []), ...(files ?? [])];
    const modal = Boolean(document.querySelector("dialog:modal"));
    const excluded = Boolean(event.target.closest?.(bindings.pasteExclusions));
    const types = sources.map((item) => (item.kind === "string" ? "" : item.type));
    const candidates = board.plan(
      "creator-paste",
      JSON.stringify({ pick: studio.pick, modal, excluded, types }),
    );

    for (const index of candidates) {
      const item = sources[index];
      const file = item.getAsFile ? item.getAsFile() : item;
      if (!file) continue;
      event.preventDefault();
      return command("paste", undefined, file).catch(studioError);
    }
  }

  function warn(event) {
    if (studio.base) event.preventDefault();
  }

  window.addEventListener("paste", paste, { signal });
  window.addEventListener("beforeunload", warn, { signal });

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
    const read = templates.start();
    const timeout = AbortSignal.timeout(bindings.templateTimeout);

    try {
      const response = await fetch(path, {
        signal: AbortSignal.any([signal, read, timeout]),
      });

      if (!response.ok) throw Error(bindings.unavailable);
      const file = await response.blob();

      if (request === studio.ticket && form.isConnected && templateIntent("load") === path)
        await command("base", undefined, file, path);
    } catch (error) {
      if (!signal.aborted && !read.aborted && form.isConnected && templateIntent("load") === path)
        studioError(error.name === "TimeoutError" ? Error(bindings.timeout) : error);
    }
  }

  void loadTemplate();

  async function submit(action, transfer) {
    if (!snapshot || details.disabled) return;
    const effect = transition(action);

    if (effect === "ignore") return;

    if (effect === "accepted") return publication.state.post;

    if (effect === "prepare") {
      const fields = values(bindings.review);
      const draft = { ...fields, submission, size: snapshot.size, local: Boolean(original) };
      const request = board("creator-request", JSON.stringify(draft));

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
    } else
      publication = board.plan("publication", effect, JSON.stringify(publication.state), "", "");

    details.disabled = true;
    message.textContent = "";
    message.focus({ preventScroll: true });

    function send({ action, form, timeout, label, message: status }) {
      publish.textContent = label;
      message.textContent = status;

      return transfer(
        action,
        pending[form],
        AbortSignal.any([signal, AbortSignal.timeout(timeout)]),
      );
    }

    function advance({ state }, outcome, result) {
      const failed = outcome === "error";

      return board.plan(
        "publication",
        outcome,
        JSON.stringify(state),
        failed ? (result.upload ?? result.status ?? result.name) : JSON.stringify(result),
        failed ? String(result.message) : "",
      );
    }

    try {
      const next = await runEffects(publication, { transfer: send }, advance, signal);

      if (!next || signal.aborted) return;
      publication = next;

      if (next.mode === "editable") pending = null;

      if (next.mode === "accepted") {
        if (loadedTemplate) {
          if (pending.entry?.key === globalThis.navigation?.currentEntry?.key)
            templateIntent("accepted", loadedTemplate);
          else acceptedTemplates.set(pending.entry, loadedTemplate);
        }

        return publication.state.post;
      }

      applyControls(review, next.controls);
      message.innerHTML = next.status;
      focus(message);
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

      return board("upload-receipt", result.id, result.processing, "creator", "");
    },
    suspend() {
      templates.abort();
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
