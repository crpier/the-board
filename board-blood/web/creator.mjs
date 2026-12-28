import { applyControls, subscribe } from "../platform/dom.mjs";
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
    const { wraps, view } = board.message("paint", { state: { ...state, layers }, display });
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
  const bindings = board.message("creator-bindings", {});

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
  const layout = (event) => board.message("creator-layout", event);
  const rect = ({ left, top, width, height }) => ({ left, top, width, height });
  const sample = (event, keys) => Object.fromEntries(keys.map((key) => [key, event[key]]));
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

    const block = layout({
      Focus: { box: rect(box), readout, stage: bottom, viewport: innerHeight },
    });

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

    if (cancel) state = origin;
    update({ Select: { index: state.selected } });
  }

  function showStudio(next) {
    studio = next;

    if (studio.locked) stopDrag();
    applyControls(review, studio.controls);
    form.dataset.work = studio.session.work ?? "";
    form.setAttribute("aria-busy", String(studio.locked));
  }

  function transition(action) {
    showStudio(board.message("studio", { action, session: studio?.session ?? {} }));
  }

  transition("reset");

  function displaySize() {
    const { width, height } = canvas.getBoundingClientRect();

    return { width, height, coarse: matchMedia("(pointer: coarse)").matches };
  }

  const observer = new ResizeObserver(() => {
    if (base && !outline.hidden) {
      const handle = board.message("canvas-handle", { state, display: displaySize() });
      inspectorNodes.handle.hidden = !handle;
    }

    // Rotating a phone may move the inspector into its own scrollport.
    const active = document.activeElement;
    const inspector = active?.closest("#composition .inspector");

    if (!inspector || inspector.scrollHeight <= inspector.clientHeight) return;
    const box = active.getBoundingClientRect();
    const bounds = inspector.getBoundingClientRect();
    const height = inspector.clientHeight;
    inspector.scrollTop += Number(
      layout({ Rotate: { box: rect(box), bounds: rect(bounds), height } }),
    );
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
    const result = board.message("compose", { state, edit });

    if (result.error) throw Error(result.error);
    applyChange(result);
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
    details.disabled = false;
    hint("reset");

    replacePreview();
    form.reset();
  }

  function launch(event) {
    const url = new URL(location.href);
    const current = pending?.entry?.key === globalThis.navigation?.currentEntry?.key;

    const request = {
      event,
      ids: url.searchParams.getAll("template"),
      loaded: loadedTemplate ?? "",
      ticket: studio.session.ticket,
      current,
      frozen: Boolean(pending),
    };

    const plan = board.message("creator-launch", request);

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

  Object.assign(review, { message, templateLabel: templateName.parentElement });
  const nodes = { ...review, ...inspectorNodes, window, form };

  const targets = {
    ...nodes,
    details: inspectorNodes.detailsButton,
    get selection() {
      return chooser.children[state.selected] || addCaption;
    },
  };

  const execute = bindCommands({
    CaptureLayer({ start, change }) {
      if (change) applyChange(change);
      feedback();
      workspace.focus({ preventScroll: true });
      dragging = { id: start.id, start, origin: structuredClone(state) };
      workspace.dataset.drag = start.action;
      workspace.setPointerCapture(start.id);
    },
    Apply({ change }) {
      applyChange(change);
    },
    Release({ restore }) {
      stopDrag(restore);
    },
    Commit({ refocus }, input) {
      input.blur();

      if (refocus) focus(input);
    },
    Show: ({ studio }) => showStudio(studio),
    Edit: ({ edit }) => update(edit),
    Focus: ({ target }) => focus(targets[target]),
    Notice: ({ text, error }) => feedback(text, error),
    Resume({ sticky: mobile, desktop }) {
      hint("clear");

      if (!sticky()) return focus(targets[desktop]);
      panel.scrollIntoView({ block: "start" });
      focus(targets[mobile]);
    },
    Clear({ launch: event }) {
      reset();

      if (event) launch(event);
    },
    Insert({ width, height }, local) {
      local.key = crypto.randomUUID();
      images.set(local.key, local.image);
      update({ Insert: { image: local.key, width, height } });
      local.image = null;
    },
    Replace({ state: initial, local, path }, resources) {
      base = resources.image;
      resources.image = null;
      loadedTemplate = path;
      original = local ? resources.file : null;
      offer.hidden = !local;
      state = initial;
      canvas.width = state.width;
      canvas.height = state.height;
      draw();
    },
    Download({ filename }, { encoded }) {
      const anchor = document.createElement("a");
      anchor.download = filename;
      anchor.href = URL.createObjectURL(encoded);
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(anchor.href), 1000);
    },
    Preview({ margin }, { encoded }) {
      snapshot = encoded;
      submission = crypto.randomUUID();
      replacePreview(snapshot);

      if (details.getBoundingClientRect().top < margin || sticky())
        details.scrollIntoView({ block: "start" });
    },
  });

  async function command(action, layer, file, path = "") {
    if (details.disabled) return;
    const { type: mime, size } = file ?? {};
    const input = { action, layer, path, frozen: Boolean(pending), mime, size };
    const first = board.message("creator-work", { Begin: { session: studio.session, input } });
    const local = { file };
    const apply = (plan) => plan.commands.forEach((command) => execute(command, local));
    feedback();
    apply(first);

    if (!first.source) return;

    const { source } = first;
    const current = () => source.ticket === studio.session.ticket;

    const plan = (stage) =>
      board.message("creator-work", {
        Resume: {
          session: studio.session,
          source,
          stage,
          templates: path ? new URL(location.href).searchParams.getAll("template") : [],
        },
      });

    const advance = (_, outcome, value) =>
      plan(outcome === "error" ? { Failed: { message: value.message } } : value);

    const bitmapSize = () => ({ width: local.image.width, height: local.image.height });

    const handlers = {
      async identify() {
        const mime = browser.still(new Uint8Array(await file.arrayBuffer()));

        return { Identified: { mime: mime ?? "" } };
      },
      async decode() {
        local.image = await createImageBitmap(file);

        return { Decoded: bitmapSize() };
      },
      async confirm({ label, dialog, warning }) {
        if (!(await confirmAction(browser, label, dialog, undefined, warning))) return "Cancelled";

        return local.image ? { Approved: bitmapSize() } : "Confirmed";
      },
      async copy() {
        await navigator.clipboard.write([new ClipboardItem({ "image/png": exportFile() })]);

        return "Encoded";
      },
      async encode() {
        local.encoded = await exportFile();

        return "Encoded";
      },
    };

    const timer =
      first.delay &&
      setTimeout(() => {
        if (!current() || !form.isConnected) return;

        if (document.activeElement === document.body) workspace.focus({ preventScroll: true });
        feedback(first.preparing);
      }, first.delay);

    try {
      const next = await runEffects(first, handlers, advance, signal);

      if (next && current() && form.isConnected && !details.disabled) apply(next);
    } finally {
      clearTimeout(timer);

      if (local.image && local.key) images.delete(local.key);
      local.image?.close();

      if (studio.locked && current()) apply(plan("Cancelled"));
    }
  }

  function revealPublish(margin) {
    if (margin && form.isConnected && publish.getBoundingClientRect().bottom > innerHeight - margin)
      publish.scrollIntoView({ block: "end" });
  }

  function hint(action) {
    const view = board.message("template-field", { action, checked: contribute.checked });
    applyControls(review, view.controls);

    if (view.invalid) templateName.setAttribute("aria-describedby", message.id);
    else templateName.removeAttribute("aria-describedby");

    if (view.focus) focus(templateName);
    revealPublish(view.reveal);
  }

  function shortcut(event) {
    const scope = event.target.closest("[data-keys]")?.dataset.keys;

    if (!scope || studio.locked) return;

    const action = board.message("creator-key", {
      key: sample(event, bindings.keyboard),
      dragging: Boolean(dragging),
      layers: state.layers.length,
      scope,
    });

    if (!action) return;
    event.preventDefault();
    execute(action, event.target);
  }

  function gesture(event) {
    if (studio.locked || (!dragging && event.type !== "pointerdown")) return;

    if (!dragging && event.isPrimary && !event.button)
      form.querySelector('input[type="number"]:focus')?.blur();

    const step = board.message("creator-pointer", {
      point: sample(event, bindings.pointer),
      active: dragging?.start ?? null,
      box: dragging ? null : rect(canvas.getBoundingClientRect()),
      handle: event.target.matches("span"),
      origin: dragging?.origin ?? state,
    });

    if (step) execute(step);
  }

  function paste(event) {
    if (!form.isConnected || event.defaultPrevented || !event.clipboardData) return;
    const { items, files } = event.clipboardData;
    const sources = [...(items ?? []), ...(files ?? [])];
    const modal = Boolean(document.querySelector("dialog:modal"));
    const excluded = Boolean(event.target.closest?.(bindings.pasteExclusions));
    const types = sources.map((item) => (item.kind === "string" ? "" : item.type));

    const candidates = board.message("creator-paste", {
      pick: studio.pick,
      modal,
      excluded,
      types,
    });

    for (const index of candidates) {
      const item = sources[index];
      const file = item.getAsFile ? item.getAsFile() : item;

      if (!file) continue;
      event.preventDefault();
      command("paste", undefined, file).catch(studioError);
      break;
    }
  }

  subscribe(
    nodes,
    bindings.events,
    {
      shortcut,
      gesture,
      paste,
      cancel: () => stopDrag(true),
      invalid: () => hint("invalid"),
      optIn: () => hint("change"),
      clearHint: () => {
        if (!pending) hint("clear");
      },
      warn(event) {
        if (studio.base) event.preventDefault();
      },
      tool({ target }) {
        const button = target.closest('button[type="button"]');

        if (button) command(button.value, button.dataset.layer).catch(studioError);
      },
      select: () => command("select", layerSelect.value).catch(studioError),
      file({ target: input }) {
        const file = input.files[0];
        input.value = "";

        if (file) command(input.name, undefined, file).catch(studioError);
      },
      geometry({ target: input }) {
        if (!input.disabled)
          update({ Geometry: { field: input.name, ...values(bindings.geometry) } });
      },
      style() {
        const name = chooser.children[state.selected].dataset.name;
        update({ Style: { ...values(bindings.typography), name } });
      },
    },
    signal,
  );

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
    const metadata = { submission, size: snapshot.size, local: Boolean(original) };

    const source = pending
      ? { Retained: { state: pending.state } }
      : { Draft: { request: { ...values(bindings.review), ...metadata } } };

    const first = board.message("creator-submit", { action, session: studio.session, source });

    if (!first) return;

    if (first.forms.length) pending = { entry: globalThis.navigation?.currentEntry };
    const files = { snapshot, original };

    for (const { operation, fields, file, filename } of first.forms) {
      const body = new FormData();

      for (const [key, value] of fields) body.set(key, value);

      if (file) body.set("file", files[file], filename);
      pending[operation] = body;
    }

    function send({ action, form, timeout, controls }) {
      applyControls(review, controls);

      return transfer(
        action,
        pending[form],
        AbortSignal.any([signal, AbortSignal.timeout(timeout)]),
      );
    }

    function advance({ state }, outcome, result) {
      const observation =
        outcome === "error"
          ? {
              Failed: {
                code: String(result.upload ?? result.status ?? result.name),
                message: String(result.message),
              },
            }
          : { Received: { raw: JSON.stringify(result) ?? "" } };

      return board.message("publication", { state, outcome: observation });
    }

    try {
      const next = await runEffects(first, { transfer: send }, advance, signal);

      if (!next || signal.aborted) return;

      if (next.launch) launch(next.launch);

      if (next.mode === "accepted") return next.state.post;

      if (next.mode === "editable") pending = null;
      else pending.state = next.state;
      applyControls(review, next.controls);
      message.innerHTML = next.status;
      focus(message);
      revealPublish(next.reveal);
    } finally {
      details.disabled = false;
    }
  }

  return {
    loadTemplate,
    submit,
    accepted(result) {
      transition("reset");
      reset();
      void loadTemplate();

      return board.message("upload-receipt", { id: result.id, processing: result.processing });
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
