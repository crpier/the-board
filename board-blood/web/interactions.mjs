import { applyControls, focusTarget, subscribe } from "../platform/dom.mjs";
import { bindCommands, runEffects } from "../platform/effects.mjs";
import { modalChoice } from "../platform/modal.mjs";
import { cardAt, cardPlace, stepMotion, dragCard, releaseCard } from "./motion.mjs";
import { cancelStep, discovering, nextPost } from "./navigation.mjs";
import { preference } from "./preferences.mjs";
import { attachPlayer } from "./video.mjs";

export function labelCard(board, card) {
  const time = card.querySelector("time");
  const title = card.querySelector("h1,h2,h3").textContent;
  const author = card.querySelector('a[href^="/profile/"]').textContent;

  const labels = board.plan("card-labels", title, author, time.textContent, card.dataset.kind);

  time.parentElement.ariaLabel = labels.open;
  card.querySelector('[value="share"]').ariaLabel = labels.share;
  const report = card.querySelector("[data-report] summary,a[data-login-report]");

  if (report) report.ariaLabel = labels.report;
}

export function closeConfirmations() {
  for (const dialog of document.querySelectorAll("dialog[data-confirmation][open]"))
    dialog.close("no");
}

function createDialog(content) {
  const template = document.createElement("template");
  template.innerHTML = content;

  return template.content.firstElementChild;
}

export function confirmAction(board, label, action = "local", commit, title) {
  const content = board("confirmation", action, label, title ?? "");

  if (content === "skip") return commit();

  return modalChoice(createDialog(content), {
    commit,
    decide: (event, busy, value, flag) => board("confirm-event", event, busy, value, flag),
    fallback: () => document.querySelector("#undo-notice [value=restore]"),
  });
}

function capture(media, canvas = document.createElement("canvas")) {
  canvas.width = media.naturalWidth;
  canvas.height = media.naturalHeight;
  canvas.getContext("2d").drawImage(media, 0, 0);

  return canvas;
}

function manualCopy(board, html, url, signal) {
  const dialog = createDialog(html);
  const input = dialog.querySelector("textarea");
  input.value = url;
  input.onfocus = input.onclick = () => input.select();
  dialog.onkeydown = (event) => {
    const { key, ctrlKey, metaKey, altKey, shiftKey, target } = event;
    const modified = ctrlKey || metaKey || altKey;
    const selector = board.plan("copy-focus", key, modified, shiftKey, target.localName);

    if (!selector) return;
    event.preventDefault();
    dialog.querySelector(selector).focus();
  };

  const close = () => dialog.close();
  dialog.onclose = () => {
    signal.removeEventListener("abort", close);
    dialog.remove();
  };

  signal.addEventListener("abort", close, { once: true });
  document.body.append(dialog);

  try {
    dialog.showModal();
  } catch (error) {
    dialog.onclose();
    throw error;
  }
}

export async function copyMedia(board, card, signal) {
  const media = card.querySelector("img,video");
  const url = media.src;
  const button = card.querySelector('[value="share"]');
  const receipt = button.nextElementSibling;
  let blob;

  function advance({ effect = null, payload = null }, outcome, result) {
    const state = {
      completed: effect,
      failed: outcome === "error",
      payload,
      visible: result === true,
      mime: blob?.type ?? null,
      kind: card.dataset.kind,
      connected: media.isConnected,
      contained: card.contains(media),
      unchanged: media.src === url,
      supported: Boolean(navigator.clipboard?.write && globalThis.ClipboardItem),
      dialog: Boolean(document.querySelector("dialog[open]")),
      touch: matchMedia("(pointer: coarse)").matches,
      mac: /mac/i.test(navigator.platform),
    };

    const plan = board.plan("copy-step", JSON.stringify(state));
    plan.effect ??= "";

    return plan;
  }

  function clear() {
    delete button.dataset.copied;
    receipt.textContent = "";
  }

  const handlers = {
    async Fetch() {
      const response = await fetch(url, { signal });
      blob = response.ok ? await response.blob() : null;
    },
    Decode: () => media.decode(),
    async Encode() {
      blob = await new Promise((resolve) => capture(media).toBlob(resolve));
    },
    Pixels: () => navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]),
    Link: () => navigator.clipboard.writeText(url),
    Locate() {
      const { left, top, width, height } = button.getBoundingClientRect();

      return button.contains(document.elementFromPoint(left + width / 2, top + height / 2));
    },
    Manual: ({ dialog }) => manualCopy(board, dialog, url, signal),
    Receipt({ message, label, delay }) {
      button.dataset.copied = String(window.setTimeout(clear, delay));
      receipt.textContent = message;
      button.dataset.success = label;
    },
  };

  clearTimeout(Number(button.dataset.copied));
  clear();
  const plan = await runEffects(advance({}), handlers, advance, signal);

  return plan?.message ?? "";
}

function installGif(board, button, signal) {
  const img = button.querySelector("img");
  const canvas = button.querySelector("canvas");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");

  function update({ type }) {
    const state = {
      event: type,
      initialized: Boolean(button.dataset.initialized),
      complete: img.complete,
      ready: Boolean(img.naturalWidth),
      reduced: reduced.matches,
      stopped: !canvas.hidden,
      alt: img.alt,
    };

    const { wait, initialize, control } = board.plan("gif-step", JSON.stringify(state));

    if (wait) img.addEventListener("load", update, { once: true, signal });

    if (initialize) button.dataset.initialized = "true";

    if (!control) return;

    if (control.capture) capture(img, canvas);
    canvas.hidden = !control.capture;
    img.ariaHidden = String(control.capture);
    button.title = control.title;
    button.ariaLabel = control.label;
  }

  button.onclick = update;
  reduced.addEventListener("change", update, { signal });
  update({ type: "mount" });
}

export function browse(app, board, route, routeBusy) {
  const controller = new AbortController();
  const { signal } = controller;
  const cards = [...app.querySelectorAll("article[data-post]")];
  const count = app.querySelector("#post-count");
  const joined = app.querySelector("time[data-joined]");
  const previous = app.querySelector('.post-actions [value="back"]');
  const nav = globalThis.navigation;
  const entry = previous && nav?.currentEntry;
  const prior = entry && nav.entries()[entry.index - 1];
  const path = prior?.url && new URL(prior.url);
  const first = cards[0]?.dataset;
  const month = new Intl.DateTimeFormat(undefined, { year: "numeric", month: "long" });

  const collection = () => ({
    count: cards.length,
    more: Boolean(app.querySelector('[value="next"]')),
  });

  const random = app.querySelector('a[href="/random"]');

  const mount = board.plan(
    "card-mount",
    JSON.stringify({
      route,
      random: Boolean(random),
      post: first?.post ?? "",
      kind: first?.kind ?? "",
      y: scrollY,
      ...collection(),
      history: {
        expected: entry?.getState()?.previousPost ?? "",
        key: prior?.key ?? "",
        path: path?.origin === location.origin ? path.pathname : "",
        current: previous?.dataset.id ?? "",
      },
      joined: joined ? month.format(Number(joined.dataset.joined)) : "",
    }),
  );

  if (joined) joined.textContent = mount.joined;

  if (previous) previous.disabled = !mount.back;

  for (const image of app.querySelectorAll(".avatar img")) {
    image.onerror = () => image.remove();

    if (image.complete && !image.naturalWidth) image.remove();
  }

  const expanded = app.querySelector("[data-index]");

  if (expanded) {
    expanded.open = preference("indexed-context-expanded") === "true";
    expanded.ontoggle = () => preference("indexed-context-expanded", expanded.open);
  }

  if (mount.image) {
    const media = cards[0].querySelector("img");
    const feedback = cards[0].querySelector(".media-status");
    const retry = feedback.querySelector("button");

    const nodes = { status: feedback, label: feedback.querySelector("span"), retry };
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");

    function update({ type }) {
      const picture = {
        event: type,
        kind: first.kind,
        complete: media.complete,
        width: media.naturalWidth,
        hidden: feedback.hidden,
        retryHidden: retry.hidden,
        reduced: reduced.matches,
      };

      const plan = board.plan("media-feedback", JSON.stringify({ Picture: picture }));

      applyControls(nodes, plan.controls);

      if (plan.reload) media.setAttribute("src", media.src);

      if (plan.fade) media.animate(plan.fade.frames, plan.fade.options);
    }

    media.addEventListener("load", update, { signal });
    media.addEventListener("error", update, { signal });
    retry.onclick = () => update({ type: "retry" });
    update({ type: "observe" });
  }

  let playback;
  let blockedClick;

  if (random) random.href = mount.random;

  const header = app.querySelector("nav");
  const mobile = matchMedia(mount.mobile);
  const date = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

  const attachMedia = bindCommands({
    Video: ({ selector }, { card, index }) => attachVideo(card.querySelector(selector), index),
    Gif: ({ selector }, { card }) => installGif(board, card.querySelector(selector), signal),
  });

  function attachCard(card, index) {
    const time = card.querySelector("time");
    const created = new Date(Number(time.dataset.ms));
    const plan = board.plan("card-attach", Date.now(), time.dataset.ms, card.dataset.kind);
    time.dateTime = created.toISOString();
    time.title = date.format(created);
    time.textContent = plan.age;
    labelCard(board, card);

    if (plan.media) attachMedia(plan.media, { card, index });

    const trigger = card.querySelector(".overflow");

    if (!trigger) return;
    const menu = card.querySelector(".commands");
    trigger.popoverTargetElement = menu;

    function positionMenu() {
      const { top, bottom, right } = trigger.getBoundingClientRect();
      const anchor = { top, bottom, right, width: innerWidth, height: innerHeight };
      Object.assign(menu.style, board.plan("action-menu", JSON.stringify(anchor)));
    }

    menu.onbeforetoggle = ({ newState }) => {
      if (newState === "open") {
        positionMenu();
        window.addEventListener("resize", positionMenu, { signal });
        window.addEventListener("scroll", positionMenu, { passive: true, signal });
      } else {
        window.removeEventListener("resize", positionMenu);
        window.removeEventListener("scroll", positionMenu);
      }
    };

    menu.onclick = ({ target }) => {
      if (target.closest(plan.dismiss)) menu.hidePopover();
    };
  }

  function help() {
    const dialog = createDialog(board("shortcuts", ""));
    dialog.onclose = () => dialog.remove();
    document.body.append(dialog);
    dialog.showModal();
  }

  // Card indices are append-only for the lifetime of this mount.
  const players = new Map();
  const observe = () => autoplay("observe");
  const observer = new IntersectionObserver(observe, { threshold: mount.playback.threshold });

  const applyPlayback = bindCommands({
    Select: ({ index }) => send({ Playing: { index } }),
    Pause: ({ index }) => players.get(index).video.pause(),
    Refresh: ({ index }) => players.get(index).controls.playback(),
    Play({ index, muted, fallback }) {
      const { video } = players.get(index);

      if (muted != null) video.muted = muted;
      video.play().catch((error) => {
        if (fallback == null) return;
        const { paused, muted } = video;

        const failure = {
          index,
          attempt: fallback,
          paused,
          muted,
          failed: !!video.error,
          error: error?.name ?? "",
        };

        playEvent({ Rejected: failure });
      });
    },
  });

  function playEvent(event) {
    if (signal.aborted || !players.size) return;
    const plan = board.plan("playback", JSON.stringify(playback) ?? "", JSON.stringify(event));
    playback = plan.state;

    for (const effect of plan.effects) applyPlayback(effect);
  }

  function autoplay(reason, index = -1) {
    if (!players.size) return;
    const bounds = [];

    for (const [card, { frame }] of players) {
      const { left, top, right, bottom } = frame.getBoundingClientRect();
      bounds.push({ index: card, left, top, right, bottom });
    }

    const viewport = { width: innerWidth, height: innerHeight };
    const audio = preference("audio") ?? "";
    playEvent({ Layout: { reason, index, ...viewport, players: bounds, audio } });
  }

  function shareSound(change) {
    preference("video-volume", change.level);

    for (const { controls } of players.values()) controls.setSound(change);
  }

  function attachVideo(video, index) {
    const frame = video.closest(".player");
    observer.observe(frame);
    const report = (event) => () => playEvent({ [event]: { index, paused: video.paused } });
    const controls = attachPlayer(board, video, signal, report("Toggle"), shareSound);
    players.set(index, { video, controls, frame });

    for (const binding of mount.playback.signals)
      video.addEventListener(binding.event, report(binding.report), { signal });
  }

  cards.forEach(attachCard);

  const arrows = app.querySelectorAll(mount.arrow);
  const move = stepMotion(cards, signal);
  const indexOfCard = (node) => cards.indexOf(node?.closest("article[data-post]"));

  let stream = mount.initial.state;

  function control({ index, selector }) {
    const card = cards[index];

    return card?.isConnected ? card.querySelector(selector) : null;
  }

  const apply = bindCommands({
    Count({ text }) {
      if (count) count.textContent = text;
    },
    Arrows(enabled) {
      for (const arrow of arrows) arrow.disabled = !enabled[arrow.dataset.step];
    },
    Header: ({ hidden }) => header.classList.toggle("away", hidden),
    Restore: ({ y }) => scrollTo(0, y),
    Autoplay: ({ reason, index }) => autoplay(reason, index),
    Focus: ({ index }) => focusTarget(cards[index].querySelector(mount.title)),
    Move({ index, inset, gesture }) {
      move(cards[index], header.offsetHeight + inset, gesture);
      send({ Moved: { index } });
    },
    Click: ({ selector }) => app.querySelector(selector)?.click(),
    ClickCard: (target) => control(target)?.click(),
    Disclose(target) {
      const form = control(target);

      if (!form) return;
      form.closest(target.menu)?.showPopover();
      form.open = true;
      form.querySelector(target.field)?.focus();
    },
    Discover({ menu }) {
      app.querySelector(menu)?.hidePopover();
      nextPost(board, mount.exclude, true).catch((error) => {
        if (!signal.aborted && error.name !== "AbortError")
          document.querySelector("#status").textContent = error.message;
      });
    },
    Drag: ({ index, offset, y, available }) => dragCard(cards[index], offset, y, available),
    Release: ({ index }) => releaseCard(cards[index]),
    Consume({ mode }, event) {
      if (mode === "SuppressClick") blockedClick = event.target;
      else event.preventDefault();
    },
    Search: ({ selector }) => focusTarget(app.querySelector(selector)),
    Navigate: ({ path }) => location.assign(path),
  });

  // Commit before applying effects: focus() can synchronously re-enter here.
  function send(input, event) {
    const plan = board.plan("card-event", JSON.stringify(input), JSON.stringify(stream), scrollY);

    stream = plan.state;

    for (const effect of plan.effects) apply(effect, event);

    return plan;
  }

  for (const effect of mount.initial.effects) apply(effect);

  for (const arrow of arrows)
    arrow.onclick = () => send({ Arrow: { direction: arrow.dataset.step } });

  let frame = 0;
  const dialogOpen = () => Boolean(document.querySelector("dialog[open]"));

  const point = (event) => ({
    pointer: event.pointerId,
    x: Math.round(event.clientX),
    y: Math.round(event.clientY),
  });

  function touch(event) {
    if (event.pointerType !== "touch") return;
    const index = indexOfCard(event.target);

    const input = {
      ...point(event),
      phase: event.type,
      primary: event.isPrimary,
      card: index >= 0,
      control: Boolean(event.target.closest(mount.touch_control)),
      dialog: dialogOpen(),
      busy: Boolean(document.fullscreenElement) || routeBusy() || discovering(),
    };

    send({ Touch: { input, index } }, event);
  }

  const sample = (event, keys) => Object.fromEntries(keys.map((key) => [key, event[key]]));
  const shortcuts = app.querySelector("#shortcuts");

  const unsubscribe = subscribe(
    { app, header, window, document, mobile, shortcuts, random },
    mount.bindings,
    {
      help,
      observe,
      touch,
      reset: () => send("Breakpoint"),
      editing: () => send("Editing"),
      random: (event) => send({ Random: sample(event, mount.modifiers) }, event),
      scroll() {
        send("Scroll");
        frame ||= requestAnimationFrame(() => {
          frame = 0;
          send({ Frame: { mobile: mobile.matches, engaged: header.matches(mount.engaged) } });
        });
      },
      reveal: () =>
        send({ Header: { mobile: mobile.matches, hidden: header.classList.contains("away") } }),
      focus({ target }) {
        const index = indexOfCard(target);
        const arrow = Boolean(target.closest(mount.arrow));
        send({ Focus: { index, arrow, pointer_play: target.matches(mount.pointer_play) } });
      },
      keyboard(event) {
        const { target } = event;

        // Never sample the key or hit-test controls while typing into an editor.
        if (target.closest(mount.editing) || target.isContentEditable) {
          if (stream.until) send("CancelPrefix");

          return;
        }

        const active = players.get(playback?.owner)?.video;

        const input = {
          ...sample(event, mount.keyboard),
          now: Math.floor(performance.now()),
          control: Boolean(target.closest(mount.control)),
          title: Boolean(target.closest(mount.title_link)),
          dialog: dialogOpen(),
          busy: routeBusy(),
          discovering: discovering(),
        };

        const focused = indexOfCard(document.activeElement);
        const playing = active && !active.paused ? playback.owner : null;
        send({ Key: { input, focused, playing } }, event);
      },
      press(event) {
        blockedClick = null;
        touch(event);
      },
      drag(event) {
        if (event.pointerType === "touch" && stream.press.pointer === event.pointerId)
          send({ Drag: point(event) });
      },
      suppress(event) {
        if (event.detail > 0 && blockedClick === event.target) {
          event.preventDefault();
          event.stopPropagation();
          blockedClick = null;
        }
      },
    },
  );

  // Appending never changes existing player indices. Keep the Blood owner,
  // pause lock and pending play attempt attached to the same media elements.
  function append(nodes) {
    for (const card of nodes) {
      if (!card.matches("article[data-post]")) continue;
      cards.push(card);
      attachCard(card, cards.length - 1);
    }

    send({ Append: collection() });
  }

  function release() {
    cancelStep();
    playEvent("Depart");
    unsubscribe();
    controller.abort();
    cancelAnimationFrame(frame);
    observer.disconnect();
  }

  function rememberFocus() {
    const active = document.activeElement;
    const index = indexOfCard(active);
    const selector = mount.restore.find((match) => active.matches(match)) ?? null;
    const { restore } = send({ Remember: { index, selector } });

    if (!restore) return;
    const place = cardPlace(cards[index]);

    return () => {
      if (document.activeElement === document.body)
        focusTarget(cardAt(app, place)?.querySelector(restore));
    };
  }

  return { append, release, rememberFocus };
}
