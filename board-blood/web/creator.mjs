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

export function canvasBridge(module, ctx, images, metrics = []) {
  let layers;
  let widths;

  const board = bridge(module, {
    image(index) {
      const { image, x, y, width, height } = layers[index];
      ctx.drawImage(images.get(image), x, y, width, height);
    },
    caption(index) {
      const { text, align, color, stroke } = layers[index];

      if (metrics[index]?.text !== text) {
        metrics[index] = { text, widths: new Map() };
        ctx.font = "1000px Anton, sans-serif";
      }

      widths = metrics[index].widths;
      ctx.textAlign = align;
      ctx.strokeStyle = stroke;
      ctx.fillStyle = color;
    },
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

  board.paint = (state, display) => {
    // Native full Unicode casing can expand a scalar (ß → SS). Keep these
    // strings local to this frame, separate from the editable captions.
    layers = state.layers.map((layer) =>
      layer.uppercase ? { ...layer, text: layer.text.toUpperCase() } : layer,
    );
    metrics.length = layers.length;
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    const { wraps, view } = board.plan("paint", JSON.stringify({ ...state, layers }), display);
    layers = widths = undefined;

    for (const { index, y, height } of wraps) Object.assign(state.layers[index], { y, height });

    return view;
  };

  return board;
}

export function setupCanvas(module, browser) {
  const form = document.querySelector("#creator");
  const field = (name) => form.elements.namedItem(name);
  const canvas = form.querySelector("canvas");
  const ctx = canvas.getContext("2d");
  const images = new Map();
  const metrics = [];
  const board = canvasBridge(module, ctx, images, metrics);
  const bindings = board.plan("creator-bindings", "");

  const value = (name) =>
    field(name).type === "checkbox" ? field(name).checked : field(name).value;

  const values = (names) => Object.fromEntries(names.map((name) => [name, value(name)]));

  const panel = form.querySelector("#composition");
  const details = form.querySelector("#publish-details");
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
  const pickerNotice = form.querySelector(".studio-notice");
  const layerNotice = form.querySelector(".layer-notice");

  const inspectorNodes = Object.fromEntries(
    bindings.inspector.map(({ target, selector }) => [target, form.querySelector(selector)]),
  );

  const { workspace, chooser, outline, layerSelect, scaleLabel, dimensions, addCaption, loupe } =
    inspectorNodes;

  const detail = loupe.querySelector("canvas");
  const stage = workspace.parentElement;
  const sticky = () => getComputedStyle(stage).position === "sticky";
  const layout = (event) => board("creator-layout", JSON.stringify(event));
  let studio;
  const session = () => JSON.stringify(studio?.session) ?? "";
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
    update({ Select: { index: state.selected } });
  }

  function transition(action, ticket = "", layer = "") {
    const mode = publication?.mode ?? "editable";
    studio = board.plan("studio", action, session(), ticket, mode, layer);

    if (studio.locked) stopDrag();

    applyControls(review, studio.controls);
    form.dataset.work = studio.session.work ?? "";
    form.setAttribute("aria-busy", String(studio.locked));

    return studio.effect;
  }

  transition("reset");

  function displaySize() {
    const { width, height } = canvas.getBoundingClientRect();

    return JSON.stringify({ width, height, coarse: matchMedia("(pointer: coarse)").matches });
  }

  const observer = new ResizeObserver(() => {
    if (base && !outline.hidden) {
      const handle = board.plan("canvas-handle", JSON.stringify(state), displaySize());
      inspectorNodes.handle.hidden = !handle;
    }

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
    if (!plan) return;
    loupe.classList.toggle("horizontal", plan.horizontal);
    loupe.classList.toggle("small", plan.small);
    detail.width = plan.width;
    detail.height = plan.height;
    detail.getContext("2d").drawImage(canvas, ...plan.source, 0, 0, detail.width, detail.height);
  }

  function draw() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(base, 0, 0);

    const view = board.paint(state, displaySize());
    workspace.classList.toggle("centered", view.centered);
    applyControls(inspectorNodes, view.controls);
    magnify(view.detail);
    dimensions.dataset.layer = view.count;

    Object.assign(outline.style, view.outline);
  }

  function update(edit) {
    stopDrag();
    const result = board("compose", JSON.stringify(state), JSON.stringify(edit));

    if (!result.startsWith("{")) throw Error(result);
    applyChange(JSON.parse(result));
  }

  const inspect = bindCommands({
    Release({ image }) {
      images.get(image)?.close();
      images.delete(image);
    },
    Rebuild({ strip }) {
      layerSelect.innerHTML = strip.options;
      chooser.innerHTML = strip.buttons;

      for (const thumb of chooser.querySelectorAll("canvas")) {
        const layer = state.layers[thumb.parentElement.dataset.layer];
        thumb.getContext("2d").drawImage(images.get(layer.image), 0, 0, thumb.width, thumb.height);
      }
    },
    Scale({ text }) {
      scaleLabel.textContent = field("scale").ariaValueText = text;
    },
    Label({ label }) {
      const button = chooser.children[label.index];
      button.ariaPressed = String(label.pressed);
      button.dataset.name = label.name;
      button.ariaLabel = button.title = label.title;
      button.lastChild.textContent = label.preview;
      layerSelect.options[label.index].text = label.option;
    },
    Reveal({ index, refocus }, hadFocus) {
      const active = chooser.children[index];

      if (hadFocus || refocus) focus(active);
      const { offsetLeft, offsetWidth } = active;
      const { scrollLeft, clientWidth } = chooser;
      chooser.scrollLeft = Number(
        layout({ Strip: { offsetLeft, offsetWidth, scrollLeft, clientWidth } }),
      );
    },
    Inspect: ({ controls }) => applyControls(inspectorNodes, controls),
    Focus: ({ target }) => focus(inspectorNodes[target]),
  });

  function applyChange({ state: next, commands }) {
    state = next;
    draw();
    const hadFocus = chooser.contains(document.activeElement);

    for (const command of commands) inspect(command, hadFocus);
  }

  function replacePreview(file) {
    const preview = details.querySelector("img");

    if (preview.src) URL.revokeObjectURL(preview.src);

    if (file) preview.src = URL.createObjectURL(file);
    else preview.removeAttribute("src");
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

    replacePreview();
    form.reset();
  }

  function launch(event) {
    const url = new URL(location.href);
    const ids = url.searchParams.getAll("template");
    const [id = ""] = ids;
    const current = pending?.entry?.key === globalThis.navigation?.currentEntry?.key;

    const request = {
      event,
      id,
      count: ids.length,
      loaded: loadedTemplate ?? "",
      ticket: studio.session.ticket,
      current,
      frozen: Boolean(pending),
    };

    const plan = board.plan("creator-launch", JSON.stringify(request));

    if (plan.deferReceipt) acceptedTemplates.set(pending.entry, plan.deferReceipt);

    if (plan.clear) {
      url.searchParams.delete("template");
      history.replaceState(history.state, "", url);
    }

    if (plan.error) studioError(Error(plan.error));

    return plan.path;
  }

  function exportFile() {
    return new Promise((resolve, reject) =>
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(Error("PNG export failed.")))),
    );
  }

  async function command(action, layer, file, path = "") {
    if (details.disabled) return;
    const effect = transition(action, "", layer);

    feedback();

    if (effect === "edit") {
      hint("clear");

      if (sticky()) {
        panel.scrollIntoView({ block: "start" });

        return focus(chooser.children[state.selected] || addCaption);
      }

      return focus(panel.querySelector('[value="details"]'));
    }

    if (studio.edit) return update(studio.edit);

    if (effect === "ignore") return;
    const { ticket } = studio.session;
    const { output } = studio;
    const current = () => ticket === studio.session.ticket;
    const { type: mime = "", size: bytes = 0 } = file ?? {};
    const source = JSON.stringify({ ticket, action: effect, mime, size: bytes, path });

    const plan = (stage) =>
      board.plan("creator-work", session(), source, JSON.stringify(stage), path && launch("Check"));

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
      if (!current() || !form.isConnected) return;

      if (document.activeElement === document.body) workspace.focus({ preventScroll: true });
      feedback(output.preparing);
    }

    const timer = output?.preparing && setTimeout(preparing, 100);

    try {
      const next = await runEffects(plan("Start"), handlers, advance, signal);

      if (!next || !current() || !form.isConnected || details.disabled) return;

      if (next.error) throw Error(next.error);

      if (next.discard && transition("confirmed", ticket) === "clear") {
        reset();
        launch("Clear");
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

        if (next.local) launch("Clear");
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

      if (studio.locked && current() && transition("cancel", ticket) === "cancel")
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
    replacePreview(snapshot);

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
      if (start.select != null) update({ Select: { index: start.select } });
      feedback();
      workspace.focus({ preventScroll: true });
      dragging = { id: start.id, start: JSON.stringify(start), origin: JSON.stringify(state) };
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
    const start = dragging?.start ?? "null";
    const box = dragging ? "" : JSON.stringify(canvas.getBoundingClientRect());

    const origin = dragging?.origin ?? JSON.stringify(state);
    const handle = event.target.matches("span");
    const step = board.plan("creator-pointer", sample, start, box, handle, origin);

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
      command("paste", undefined, file).catch(studioError);
      break;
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
    }

    const path = launch({ Visit: { accepted: accepted ?? "" } });

    if (!path) return;
    const ticket = studio.session.ticket;
    const read = templates.start();
    const timeout = AbortSignal.timeout(bindings.templateTimeout);

    try {
      const response = await fetch(path, {
        signal: AbortSignal.any([signal, read, timeout]),
      });

      if (!response.ok) throw Error(bindings.unavailable);
      const file = await response.blob();

      if (!read.aborted && form.isConnected && launch({ Read: { ticket, path } }))
        await command("base", undefined, file, path);
    } catch ({ name, message }) {
      if (!signal.aborted && !read.aborted && form.isConnected)
        launch({ Failed: { path, name, message } });
    }
  }

  void loadTemplate();

  async function submit(action, transfer) {
    if (!snapshot || details.disabled) return;
    const effect = transition(action);

    if (effect === "ignore") return;

    if (effect === "accepted") return publication.state.post;

    const metadata = { submission, size: snapshot.size, local: Boolean(original) };
    const draft = pending ? "" : JSON.stringify({ ...values(bindings.review), ...metadata });

    const request = board("publication", effect, JSON.stringify(publication?.state), draft, "");

    if (!request.startsWith("{")) {
      message.textContent = request;

      return focus(message);
    }

    publication = JSON.parse(request);
    pending ??= { entry: globalThis.navigation?.currentEntry };
    const files = { snapshot, original };

    for (const { operation, fields, file, filename } of publication.forms) {
      const body = new FormData();

      for (const [key, value] of fields) body.set(key, value);

      if (file) body.set("file", files[file], filename);
      pending[operation] = body;
    }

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
        launch("Published");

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
