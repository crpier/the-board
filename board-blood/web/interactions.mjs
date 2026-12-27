import { applyControls, focusTarget } from "../platform/dom.mjs";
import { bindCommands, runEffects } from "../platform/effects.mjs";
import { modalChoice } from "../platform/modal.mjs";
import {
  cardAt,
  cardPlace,
  animateDisclosure,
  stepMotion,
  dragCard,
  releaseCard,
} from "./motion.mjs";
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

export async function copyMedia(board, card, signal) {
  const media = card.querySelector("img,video");
  const url = media.src;
  const supported = Boolean(navigator.clipboard?.write && globalThis.ClipboardItem);

  const step = (event, ok = true, mime = "") =>
    board.plan(
      "copy-step",
      event,
      ok,
      mime,
      JSON.stringify({
        kind: card.dataset.kind,
        current: !signal.aborted && media.isConnected && media.src === url && card.contains(media),
        supported,
        dialog: Boolean(document.querySelector("dialog[open]")),
        touch: matchMedia("(pointer: coarse)").matches,
        mac: /mac/i.test(navigator.platform),
      }),
    );

  const button = card.querySelector('[value="share"]');
  const receipt = button.nextElementSibling;
  receipt.textContent = "";
  delete button.dataset.copied;
  let blob;

  const handlers = {
    async fetch() {
      const response = await fetch(url, { signal });
      blob = response.ok ? await response.blob() : null;

      return Boolean(blob);
    },
    async convert() {
      await media.decode();
      signal.throwIfAborted();
      blob = await new Promise((resolve) => capture(media).toBlob(resolve));

      return Boolean(blob);
    },
    pixels: () => navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]),
    link: () => navigator.clipboard.writeText(url),
    manual(plan) {
      const dialog = createDialog(plan.dialog);
      const input = dialog.querySelector("textarea");
      input.value = url;
      input.onclick = () => input.select();
      const done = dialog.querySelector("button");
      // Tab past the last control can otherwise move focus into browser
      // chrome, where Escape no longer belongs to the manual copy dialog.
      dialog.onkeydown = (event) => {
        if (event.key !== "Tab" || event.ctrlKey || event.metaKey || event.altKey) return;

        if (event.shiftKey && event.target === input) {
          event.preventDefault();
          done.focus();
        } else if (!event.shiftKey && event.target === done) {
          event.preventDefault();
          input.focus();
          input.select();
        }
      };

      const close = () => dialog.close();
      dialog.onclose = () => {
        signal.removeEventListener("abort", close);
        dialog.remove();
      };

      signal.addEventListener("abort", close, { once: true });
      document.body.append(dialog);
      dialog.showModal();
      input.select();
    },
  };

  const plan = await runEffects(
    step("start"),
    handlers,
    ({ effect }, outcome, result) => step(effect, outcome === "ok" && result !== false, blob?.type),
    signal,
  );

  if (!plan?.label || signal.aborted) return plan?.message ?? "";
  // Announce in place unless the trigger has scrolled away or is covered.
  const rect = button.getBoundingClientRect();

  const target = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);

  if (!button.contains(target)) return plan.message;

  const stamp = String(performance.now());
  button.dataset.copied = stamp;
  receipt.textContent = plan.message;
  button.dataset.success = plan.label;
  setTimeout(() => {
    if (button.dataset.copied !== stamp) return;
    delete button.dataset.copied;
    receipt.textContent = "";
  }, plan.delay);

  return "";
}

function installGif(board, button, signal) {
  const img = button.querySelector("img");
  const canvas = button.querySelector("canvas");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");

  function toggle(event) {
    const plan = board.plan(
      "gif-step",
      event,
      reduced.matches,
      !canvas.hidden,
      Boolean(img.naturalWidth),
      img.alt,
    );

    if (!plan) return;

    if (plan.capture) capture(img, canvas);
    canvas.hidden = !plan.capture;
    img.ariaHidden = String(plan.capture);
    button.title = plan.title;
    button.ariaLabel = plan.label;
  }

  button.onclick = () => toggle("click");

  reduced.addEventListener("change", () => toggle("init"), { signal });

  if (button.dataset.initialized) return;

  const init = () => {
    button.dataset.initialized = "true";
    toggle("init");
  };

  if (img.complete && img.naturalWidth) init();
  else img.addEventListener("load", init, { once: true, signal });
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

  const mount = board.plan(
    "card-mount",
    JSON.stringify({
      route,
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

    function update(event) {
      const plan = board.plan(
        "media-feedback",
        event,
        cards[0].dataset.kind,
        media.complete,
        media.naturalWidth,
        !feedback.hidden && retry.hidden,
        matchMedia("(prefers-reduced-motion: reduce)").matches,
      );

      applyControls(
        { status: feedback, label: feedback.querySelector("span"), retry },
        plan.controls,
      );

      if (plan.reload === "image") media.setAttribute("src", media.src);

      if (plan.fade) media.animate(plan.fade.frames, plan.fade.options);
    }

    const observe = () => update("observe");
    media.addEventListener("load", () => update("load"), { signal });
    media.addEventListener("error", observe, { signal });
    retry.onclick = () => update("retry");
    observe();
  }

  const videos = [...app.querySelectorAll("article[data-post] video")];
  let playback;
  let blockedClick;
  const random = app.querySelector('a[href="/random"]');

  if (random) {
    random.href = mount.random;
    random.onclick = (event) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      app.querySelector("#menu")?.hidePopover();
      nextPost(board, mount.exclude, true).catch((error) => {
        if (!signal.aborted && error.name !== "AbortError")
          document.querySelector("#status").textContent = error.message;
      });
    };
  }

  const header = app.querySelector("nav");
  const mobile = matchMedia("(max-width:639px)");
  const date = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
  let openMenu;

  function attachCard(card) {
    const gif = card.querySelector(".gif");

    if (gif) installGif(board, gif, signal);
    const time = card.querySelector("time");
    const created = new Date(Number(time.dataset.ms));
    time.dateTime = created.toISOString();
    time.title = date.format(created);
    time.textContent = board("post-age", Math.max(0, Date.now() - created.getTime()));
    labelCard(board, card);
    const menu = card.querySelector(".commands");
    const trigger = card.querySelector(".overflow");

    if (!trigger) return;

    function positionMenu() {
      const box = trigger.getBoundingClientRect();

      const right = innerWidth - box.right;
      Object.assign(menu.style, board.plan("action-menu", box.top, box.bottom, right, innerHeight));
    }

    animateDisclosure(menu);
    trigger.popoverTargetElement = menu;
    menu.onbeforetoggle = (event) => {
      if (event.newState === "open") {
        openMenu = positionMenu;
        positionMenu();
      } else if (openMenu === positionMenu) openMenu = null;
    };

    menu.onclick = (event) => {
      if (
        menu.matches(":popover-open") &&
        event.target.closest("button,a") &&
        !event.target.closest("[data-report]")
      )
        menu.hidePopover();
    };
  }

  mobile.addEventListener("change", () => header.classList.remove("away"), { signal });
  const reposition = () => openMenu?.();
  window.addEventListener("resize", reposition, { signal });
  window.addEventListener("scroll", reposition, { passive: true, signal });

  for (const card of cards) attachCard(card);

  app.querySelector("#shortcuts").onclick = () => {
    document.body.insertAdjacentHTML("beforeend", board("shortcuts", ""));
    const dialog = document.querySelector("#keys");
    dialog.onclose = () => dialog.remove();
    dialog.showModal();
  };

  function playEvent(event, video, attempt = "", measurements = []) {
    if (signal.aborted || !videos.length) return;

    const plan = board.plan(
      "playback",
      event,
      JSON.stringify(playback) ?? "",
      videos.indexOf(video),
      video?.paused,
      video?.muted,
      preference("audio") ?? "",
      attempt,
      ...measurements,
    );

    playback = plan.state;

    if (plan.select) send({ Playing: { index: indexOfCard(video) } });
    videos[plan.pause]?.pause();

    if (event !== "depart") controls[plan.pause]?.playback();
    const next = videos[playback.owner];

    if (!next || plan.action === "keep") return;

    if (plan.action !== "play") next.muted = plan.action === "muted";
    const ticket = playback.attempt;
    next.play().catch((error) => {
      // pause() may reject the promise before its queued pause event.
      if (error?.name === "AbortError") return;

      if (plan.action === "audible" && !next.error) playEvent("rejected", next, ticket);
    });
    // Native play/pause events can lag a rapid keyboard handoff by a frame.
    controls[playback.owner].playback();
  }

  function autoplay(event, target = null) {
    if (!videos.length) return;
    const measurements = [String(innerWidth), String(innerHeight)];

    for (const video of videos) {
      const { left, top, right, bottom } = video.closest(".player").getBoundingClientRect();
      measurements.push(String(left), String(top), String(right), String(bottom));
    }

    playEvent(event, target, "", measurements);
  }

  const observer = new IntersectionObserver(() => autoplay("observe"), { threshold: [0, 0.6, 1] });
  window.addEventListener("resize", () => autoplay("observe"), { signal });

  const controls = [];

  function shareSound(plan) {
    preference("video-volume", plan.level);

    for (const player of controls) player.setSound(plan);
  }

  function attachVideo(video) {
    observer.observe(video.closest(".player"));

    const player = attachPlayer(board, video, signal, () => playEvent("toggle", video), shareSound);

    controls.push(player);
    video.addEventListener("play", () => playEvent("playing", video), { signal });
    video.addEventListener("pause", () => playEvent("paused", video), { signal });
  }

  for (const video of videos) attachVideo(video);

  const arrows = app.querySelectorAll("[data-step]");
  const move = stepMotion(cards, signal);
  const indexOfCard = (node) => cards.indexOf(node?.closest("article[data-post]"));

  const title = (index) => cards[index].querySelector(":is(h2,h3) a");
  let stream = mount.initial.state;

  function action({ target }) {
    const card = cards[target.index];

    if (!card?.isConnected || card.querySelector(mount.occupied)) return;
    const control = card.querySelector(target.selector);

    if (!target.disclose) return control?.click();
    const form = control?.closest("details");

    if (!form) return;
    const commands = form.closest(".commands");

    if (commands?.popover && !commands.matches(":popover-open")) commands.showPopover();
    form.open = true;
    form.querySelector("input:not([type=hidden]),select")?.focus();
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
    Autoplay: ({ reason, index }) => autoplay(reason, cards[index]?.querySelector("video")),
    Focus: ({ index }) => focusTarget(title(index)),
    Move({ index, inset, gesture }) {
      move(cards[index], header.offsetHeight + inset, gesture);
      send({ Moved: { index } });
    },
    Click: ({ selector }) => app.querySelector(selector)?.click(),
    Action: action,
    Drag: ({ index, offset, y, available }) => dragCard(cards[index], offset, y, available),
    Release: ({ index }) => releaseCard(cards[index]),
    Consume({ gesture }, event) {
      if (gesture) blockedClick = event.target;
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
  }

  for (const effect of mount.initial.effects) apply(effect);

  for (const arrow of arrows)
    arrow.onclick = () => send({ Arrow: { direction: arrow.dataset.step } });

  let frame = 0;
  window.addEventListener(
    "scroll",
    () => {
      send("Scroll");
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        send({
          Frame: {
            mobile: mobile.matches,
            engaged:
              header.matches(":focus-within") || Boolean(header.querySelector(":popover-open")),
          },
        });
      });
    },
    { passive: true, signal },
  );
  header.addEventListener(
    "focusin",
    () => send({ Header: { mobile: mobile.matches, hidden: header.classList.contains("away") } }),
    { signal },
  );
  app.addEventListener(
    "focusin",
    ({ target }) =>
      send({
        Focus: {
          index: indexOfCard(target),
          arrow: Boolean(target.closest("[data-step]")),
          pointer_play: target.matches('[value="play"]:not(:focus-visible)'),
        },
      }),
    { signal },
  );

  document.addEventListener(
    "keydown",
    (event) => {
      const { target } = event;

      const editing = Boolean(target.closest(mount.editing) || target.isContentEditable);
      const active = videos[playback?.owner];

      const input = {
        key: editing ? "" : event.key,
        now: Math.floor(performance.now()),
        shift: event.shiftKey,
        modified: event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey,
        repeat: event.repeat,
        composing: event.isComposing,
        editing,
        control: Boolean(target.closest(mount.control)),
        title: Boolean(target.closest("article[data-post] :is(h2,h3) a")),
        dialog: Boolean(document.querySelector("dialog[open]")),
        busy: routeBusy(),
        discovering: discovering(),
      };

      send(
        {
          Key: {
            input,
            focused: indexOfCard(document.activeElement),
            playing: active && !active.paused ? indexOfCard(active) : -1,
          },
        },
        event,
      );
    },
    { signal, capture: true },
  );

  if (cards.length) {
    app.addEventListener("editing", () => send("Editing"), { signal });

    function touch(event) {
      if (event.type === "pointerdown") blockedClick = null;

      if (event.pointerType !== "touch") return;

      const point = {
        pointer: event.pointerId,
        x: Math.round(event.clientX),
        y: Math.round(event.clientY),
      };

      if (event.type === "pointermove") return send({ Drag: point });
      const index = indexOfCard(event.target);

      const input = {
        ...point,
        phase: event.type,
        primary: event.isPrimary,
        card: index >= 0,
        control: Boolean(event.target.closest(mount.touch_control)),
        dialog: Boolean(document.querySelector("dialog[open]")),
        busy: Boolean(document.fullscreenElement) || routeBusy() || discovering(),
      };

      send({ Touch: { input, index } }, event);
    }

    for (const phase of ["pointerdown", "pointermove", "pointercancel", "pointerup"])
      app.addEventListener(phase, touch, { signal });
    app.addEventListener(
      "click",
      (event) => {
        if (event.detail > 0 && blockedClick === event.target) {
          event.preventDefault();
          event.stopPropagation();
          blockedClick = null;
        }
      },
      { capture: true, signal },
    );
  }

  // Appending never changes existing player indices. Keep the Blood owner,
  // pause lock and pending play attempt attached to the same media elements.
  function append(nodes) {
    for (const card of nodes) {
      if (!card.matches("article[data-post]")) continue;
      cards.push(card);
      attachCard(card);
      const video = card.querySelector("video");

      if (video) {
        videos.push(video);
        attachVideo(video);
      }
    }

    send({ Append: collection() });
  }

  function release() {
    cancelStep();
    playEvent("depart");
    controller.abort();
    cancelAnimationFrame(frame);
    observer.disconnect();
  }

  // Only restore an explicit, still-valid target. Focus alone can outlive a
  // scroll and must never implicitly re-arm a destructive shortcut (#283).
  function rememberFocus() {
    send("Scroll");
    const card = cards[stream.selected];
    const active = document.activeElement;

    if (!card?.contains(active)) return;

    const selector = mount.restore.find((selector) => active.matches(selector));

    const action = active.matches("button[value]") && active.value;

    if (!selector && !action) return;
    const place = cardPlace(card);

    return () => {
      if (document.activeElement !== document.body) return;
      const target = cardAt(app, place);
      target
        ?.querySelector(selector ?? `button[value="${CSS.escape(action)}"]`)
        ?.focus({ preventScroll: true });
    };
  }

  return { append, release, rememberFocus };
}
