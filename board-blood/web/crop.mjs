import { applyControls, subscribe } from "../platform/dom.mjs";
import { guardEditor, untilAbort } from "./editor-session.mjs";
import { readStill } from "./still.mjs";

export async function crop(board, article, mutate, visit, upload) {
  const image = article.querySelector("img");
  await image.decode();

  if (visit.aborted || !article.isConnected || document.querySelector("dialog[open]")) return;
  const id = article.dataset.post;
  const sourceBox = { left: 0, top: 0, width: image.naturalWidth, height: image.naturalHeight };

  const mount = board.message("crop-mount", sourceBox);
  document.body.insertAdjacentHTML("beforeend", mount.html);
  const dialog = document.body.lastElementChild;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const trigger = article.querySelector('[value="crop-start"]');
  const nodes = { dialog, reduced, window, trigger };

  for (const { node, selector } of mount.bindings) nodes[node] = dialog.querySelector(selector);

  for (const button of dialog.querySelectorAll("button[value]")) nodes[button.value] = button;

  const { editor, viewport, surface, display, overlay, preview, map, heading, message, ratio } =
    nodes;

  const inputs = [...dialog.querySelectorAll("input")];

  for (const field of inputs) nodes[field.name] = field;
  const values = () => inputs.map((field) => field.value);
  nodes.post.href = article.querySelector("a.timestamp").href;
  nodes.settings.open = !matchMedia(mount.compact).matches;
  const miniature = image.cloneNode(false);
  miniature.removeAttribute("id");
  miniature.alt = "";
  map.prepend(miniature);

  const viewPlan = (input) => board.message("crop-view", input);

  function bounds(node) {
    const { left, top, width, height } = node.getBoundingClientRect();

    return { left, top, width, height };
  }

  function clipBox() {
    const { left, top } = viewport.getBoundingClientRect();

    return { left, top, width: viewport.clientWidth, height: viewport.clientHeight };
  }

  Object.assign(display, mount.canvas);
  display.getContext("2d").drawImage(image, 0, 0, display.width, display.height);
  let plan = mount.initial;
  let pendingFocus;

  const lifetime = guardEditor(board, dialog, visit, () => plan.exit, {
    id,
    command: "crop-start",
  });

  // FLIP only the view, never interpolate the validated pixel rectangle.
  // New input interrupts immediately (including another zoom step).
  const handles = [...overlay.querySelectorAll("button")];
  const animations = [];
  let prior;
  let clip;

  function settle() {
    for (const animation of animations) animation.cancel();
    animations.length = 0;
  }

  const measure = (name) => bounds(nodes[name]);

  function animate({ node, to, kind }) {
    if (reduced.matches) return;
    const end = measure(to);
    const box = node === to ? end : measure(node);
    const { rect } = plan.state.selection;
    const motion = board.message("crop-animation", { kind, prior, end, box, rect });

    if (!motion) return;
    const { handles: fade, frames, timing } = motion;

    if (fade.length)
      for (const handle of handles) animations.push(handle.animate(fade, timing.duration));
    animations.push(nodes[node].animate(frames, timing));
  }

  // Keep the last measured view across changes to the workspace size (e.g.
  // folding coordinates on a phone). Never anchor to an in-flight transform.
  let mapped;

  function updateMap() {
    if (map.hidden || editor.hidden || surface.getAnimations().length) return;
    mapped = { picture: measure("surface"), view: clipBox() };
    Object.assign(nodes.marker.style, viewPlan({ Map: mapped }));
  }

  function layout() {
    if (editor.hidden) return;

    Object.assign(
      surface.style,
      viewPlan({ Layout: { source: sourceBox, view: clipBox(), zoom: plan.state.workspace.zoom } }),
    );
    surface.style.setProperty("--picture-height", surface.style.height);
    updateMap();
  }

  const grips = new Map([overlay, ...handles].map((node) => [node.dataset.grip, node]));

  function point({ type, pointerId, clientX, clientY, button, isPrimary }) {
    return { type, pointerId, clientX, clientY, button, isPrimary };
  }

  subscribe(
    nodes,
    mount.events,
    {
      settle,
      updateMap,
      grab(event) {
        const hits = [];

        for (const handle of document.elementsFromPoint(event.clientX, event.clientY)) {
          if (handle === overlay) break;

          if (handles.includes(handle))
            hits.push({ grip: handle.dataset.grip, box: bounds(handle) });
        }

        send({ Grab: { point: point(event), hits, box: bounds(display) } }, event);
      },
      pan(event) {
        if (!plan.state.workspace.pan) return;
        const mouse = event.pointerType === "mouse";
        const { scrollLeft: left, scrollTop: top } = viewport;
        send({ Pan: { point: point(event), mouse, left, top } }, event);
      },
      pointer(event) {
        // Skip hover and the implicit capture loss following pointerup.
        if ((plan.state.drag ?? plan.state.pan)?.id === event.pointerId)
          send({ Pointer: { point: point(event) } });
      },
      blur: () => send("Blur"),
      input: ({ target }) =>
        send(target === ratio ? { Preset: { ratio: ratio.value, values: values() } } : "Edit"),
      key(event) {
        const keys = Object.fromEntries(mount.keyboard.map((key) => [key, event[key]]));
        const { localName: element, dataset } = event.target;
        const grip = dataset.grip ?? "";
        send({ Key: { ...keys, grip, element, values: values() } }, event);
      },
      press(event) {
        const button = Boolean(event.target.closest("button"));
        send({ Press: { button, detail: event.detail } }, event);
      },
      click(event) {
        const action = event.target.closest("button[value]")?.value;

        if (action) send({ Click: { action, repeated: event.detail > 1, values: values() } });
      },
      cancel: (event) => send("Cancel", event),
    },
    lifetime.signal,
  );

  const observer = new ResizeObserver(() => {
    if (editor.hidden) return;
    const previous = mapped;
    layout();

    if (map.hidden || !previous) return;
    const { picture, view } = previous;
    const current = clipBox();

    if (view.width === current.width && view.height === current.height) return;
    settle();
    viewport.scrollBy(
      viewPlan({ Reflow: { picture, view, next: measure("surface"), target: current } }),
    );
    updateMap();
  });

  observer.observe(viewport);
  dialog.onclose = () => {
    clearTimeout(pendingFocus);
    observer.disconnect();
  };

  let target;

  function handoff() {
    const url = local.src;
    local = null;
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
  const execute = lifetime.bind(
    {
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

        const card = document.querySelector(`article[data-post="${CSS.escape(id)}"]`);
        target = card?.querySelector("img");
        const before = article.dataset.revision;
        const after = card?.dataset.revision ?? "";
        const owner = article.querySelector(".byline a")?.href ?? "";
        const author = card?.querySelector(".byline a")?.href ?? "";
        const editable = Boolean(target && card.querySelector('[value="crop-start"]'));

        return { Saved: { card: { before, after, owner, author, editable } } };
      },
      Local: ({ action }) => localCommands[action](),
      Controls: ({ changes }) => applyControls(nodes, changes),
      Workspace({ pan, dragging, limit, status }) {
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
          const field = nodes[name];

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
        Object.assign(nodes.cropMarker.style, position);
      },
      Capture({ id, grip }) {
        grips.get(grip).focus({ preventScroll: true });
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
        const { rect } = plan.state.selection;
        const next = measure("display");
        viewport.scrollBy(
          viewPlan({
            Zoom: { picture: prior, view: clip, next, rect, source: sourceBox, previous },
          }),
        );
        updateMap();
      },
      Reveal({ handle }, target) {
        viewport.scrollBy(
          viewPlan({ Reveal: { box: bounds(handle ? target : overlay), view: clipBox() } }),
        );
        updateMap();
      },
      PanStart({ id }) {
        viewport.focus({ preventScroll: true });
        viewport.setPointerCapture(id);
      },
      Scroll: ({ left, top }) => viewport.scrollTo(left, top),
      Phase({ status, recovery, prefix, delay }) {
        clearTimeout(pendingFocus);
        dialog.dataset.state = status;
        dialog.toggleAttribute("data-recovery", recovery);

        if (prefix) {
          nodes.proof.prepend(prefix);
          nodes.cancel.setAttribute("aria-describedby", message.id);
        }

        if (delay)
          pendingFocus = setTimeout(() => {
            if (dialog.open) send({ Progress: { heading: document.activeElement === heading } });
          }, delay);
      },
      Focus: ({ target, preventScroll }) => nodes[target].focus({ preventScroll }),
      Select({ name }) {
        nodes[name].focus();
        nodes[name].select();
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
    },
    send,
    (error) => {
      dropLocal();
      const { status = 0, name = "", message = "" } = error;

      return { Failed: { status, name, message, aborted: Boolean(transfer?.signal.aborted) } };
    },
  );

  const localCommands = {
    show: () => dialog.showModal(),
    handoff,
    layout,
    abort: () => transfer.abort(),
    drop: () => {
      staged = null;
    },
  };

  function send(input, event) {
    plan = board.message("crop-session", { state: plan.state, event: input });

    if (plan.handled) event.preventDefault();
    void execute(plan.effects, event?.target);
  }

  void execute(plan.effects);
}
