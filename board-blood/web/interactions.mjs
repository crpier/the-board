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

  const labels = JSON.parse(
    board("card-labels", title, author, time.textContent, card.dataset.kind),
  );

  time.parentElement.ariaLabel = labels.open;
  card.querySelector('[value="share"]').ariaLabel = labels.share;
  const report = card.querySelector("[data-report] summary,a[data-login-report]");

  if (report) report.ariaLabel = labels.report;
}

export function closeConfirmations() {
  for (const dialog of document.querySelectorAll("dialog[data-confirmation][open]"))
    dialog.close("no");
}

export function confirmAction(board, label, action = "local", commit, title) {
  const content = board("confirmation", action, label);

  if (content === "skip") return commit();
  const dialog = document.createElement("dialog");
  dialog.dataset.confirmation = "";
  dialog.innerHTML = content;
  dialog.setAttribute("aria-labelledby", "confirm-title");
  dialog.setAttribute("aria-describedby", "confirm-warning");

  if (title) {
    const subject = document.createElement("p");
    subject.className = "subject";
    subject.textContent = title;
    dialog.querySelector("h2").after(subject);
    dialog.setAttribute("aria-labelledby", "confirm-title confirm-subject");
    subject.id = "confirm-subject";
  }

  let busy = false;

  const decide = (event, value = "", flag = false) =>
    board("confirm-event", event, String(busy), value, String(flag));

  dialog.onkeydown = (event) => {
    const modified =
      event.repeat ||
      event.isComposing ||
      event.altKey ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey;

    if (decide("key", event.key, modified) === "block") event.preventDefault();
  };

  document.body.append(dialog);

  return new Promise((resolve, reject) => {
    dialog.oncancel = (event) => {
      if (decide("cancel") === "block") event.preventDefault();
    };

    dialog.onsubmit = async (event) => {
      const effect = decide("submit", event.submitter?.value, Boolean(commit));

      if (effect === "native") return;
      event.preventDefault();

      if (effect !== "commit" || !dialog.open) return;
      busy = true;

      dialog.setAttribute("aria-busy", "true");

      for (const button of dialog.querySelectorAll("button")) button.ariaDisabled = "true";
      const status = dialog.querySelector("[role=status]");

      if (status.textContent)
        dialog.querySelector("[value=yes]").replaceChildren(status.textContent);
      status.remove();

      try {
        await commit();
        dialog.close("yes");
      } catch (error) {
        if (!dialog.open) return;
        dialog.close("no");
        reject(error);
      }
    };

    dialog.onclose = () => {
      dialog.remove();

      if (document.activeElement === document.body)
        document.querySelector("#undo-notice [value=restore]")?.focus({ preventScroll: true });
      resolve(dialog.returnValue === "yes");
    };

    dialog.showModal();
  });
}

async function clipboardImage(media, signal) {
  await media.decode();
  signal.throwIfAborted();
  const canvas = document.createElement("canvas");
  canvas.width = media.naturalWidth;
  canvas.height = media.naturalHeight;
  canvas.getContext("2d").drawImage(media, 0, 0);

  return new Promise((resolve) => canvas.toBlob(resolve));
}

export async function copyMedia(board, card, signal) {
  const media = card.querySelector("img,video");
  const url = media.src;
  const supported = Boolean(navigator.clipboard?.write && globalThis.ClipboardItem);

  const step = (event, value = "") =>
    board(
      "copy-step",
      event,
      String(!signal.aborted && media.isConnected && media.src === url && card.contains(media)),
      value,
      String(supported),
    );

  const button = card.querySelector('[value="share"]');
  const receipt = button.nextElementSibling;
  receipt.textContent = "";
  delete button.dataset.copied;
  let action = step("start", card.dataset.kind);
  let blob;
  let linkFallback = false;

  while (action !== "stop") {
    try {
      if (action === "fetch") {
        const response = await fetch(url, { signal });

        if (!response.ok) throw Error("Unavailable");
        blob = await response.blob();
        action = step("loaded", blob.type);
      } else if (action === "convert") {
        blob = await clipboardImage(media, signal);
        action = step(blob ? "converted" : "unavailable");
      } else if (action === "pixels") {
        await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
        action = step("pixels");
      } else if (action === "link") {
        linkFallback = card.dataset.kind === "image";
        await navigator.clipboard.writeText(url);
        action = step("link", card.dataset.kind);
      } else if (action === "manual") {
        if (document.querySelector("dialog[open]")) return step("failed");
        const dialog = document.createElement("dialog");
        dialog.className = "manual-link";
        dialog.setAttribute("aria-labelledby", "manual-link-title");

        const device = matchMedia("(pointer: coarse)").matches
          ? "touch"
          : /mac/i.test(navigator.platform)
            ? "mac"
            : "keyboard";

        dialog.innerHTML = step(linkFallback ? "manual-image" : "manual", device);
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

        return "";
      } else {
        // Announce in place unless the trigger has scrolled away or is covered.
        const rect = button.getBoundingClientRect();

        const target = document.elementFromPoint(
          rect.left + rect.width / 2,
          rect.top + rect.height / 2,
        );

        if (!button.contains(target)) return action;

        const stamp = String(performance.now());
        button.dataset.copied = stamp;
        receipt.textContent = action;
        button.dataset.success = linkFallback ? step("fallback-label") : action;
        setTimeout(() => {
          if (button.dataset.copied !== stamp) return;
          delete button.dataset.copied;
          receipt.textContent = "";
        }, 2400);

        return "";
      }
    } catch {
      if (action === "manual") return step("failed");
      action = step(action === "link" ? "denied" : "unavailable");
    }
  }

  return "";
}

function installGif(board, button, signal) {
  const img = button.querySelector("img");
  const canvas = button.querySelector("canvas");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");

  function toggle(event) {
    const label = board(
      "gif-step",
      event,
      String(reduced.matches),
      String(!canvas.hidden),
      String(Boolean(img.naturalWidth)),
    );

    if (label === "keep") return;

    if (label === "Play") {
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      canvas.getContext("2d").drawImage(img, 0, 0);
    }

    canvas.hidden = label !== "Play";
    img.ariaHidden = String(!canvas.hidden);
    button.title = `${label} GIF`;
    button.setAttribute("aria-label", `${button.title}: ${img.alt}`);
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
  const detail = route === "meme";
  const cards = [...app.querySelectorAll("article[data-post]")];
  const count = app.querySelector("#post-count");

  function updateCount() {
    if (count)
      count.textContent = `${cards.length}${app.querySelector('[value="next"]') ? "+" : ""}`;
  }

  updateCount();
  const joined = app.querySelector("time[data-joined]");

  if (joined)
    joined.textContent = `Joined ${new Intl.DateTimeFormat(undefined, { year: "numeric", month: "long" }).format(Number(joined.dataset.joined))}`;

  for (const image of app.querySelectorAll(".avatar img")) {
    image.onerror = () => image.remove();

    if (image.complete && !image.naturalWidth) image.remove();
  }

  const expanded = app.querySelector("[data-index]");

  if (expanded) {
    expanded.open = preference("indexed-context-expanded") === "true";
    expanded.ontoggle = () => preference("indexed-context-expanded", expanded.open);
  }

  if (detail && cards.length && !cards[0].querySelector("video")) {
    const media = cards[0].querySelector("img");
    const feedback = cards[0].querySelector(".media-status");
    const retry = feedback.querySelector("button");

    function update(event) {
      const plan = JSON.parse(
        board(
          "media-feedback",
          event,
          cards[0].dataset.kind,
          String(media.complete),
          String(media.naturalWidth),
        ),
      );

      feedback.hidden = !plan.message;
      feedback.querySelector("span").textContent = plan.message;
      retry.hidden = !plan.retry;

      if (plan.reload === "image") media.setAttribute("src", media.src);
    }

    const observe = () => update("observe");
    media.addEventListener(
      "load",
      () => {
        const loading = !feedback.hidden && retry.hidden;
        observe();

        if (
          loading &&
          cards[0].dataset.kind === "image" &&
          !matchMedia("(prefers-reduced-motion: reduce)").matches
        )
          media.animate([{ opacity: 0.42 }, { opacity: 1 }], { duration: 125, easing: "ease-out" });
      },
      { signal },
    );
    media.addEventListener("error", observe, { signal });
    retry.onclick = () => update("retry");
    observe();
  }

  const videos = [...app.querySelectorAll("article[data-post] video")];
  let selected;
  let selectedY;

  function selectCard(card) {
    selected = card;
    selectedY = scrollY;
    updateArrows();
  }

  function currentCard() {
    // A keyboard event can arrive before the next scroll animation frame.
    if (selected && selectedY !== scrollY) {
      selected = null;
      updateArrows();
    }

    return selected;
  }

  let playback;
  let prefixUntil = 0;
  let swipe;
  let blockedClick;
  const previous = app.querySelector('.post-actions [value="back"]');

  const nav = globalThis.navigation;

  if (previous) {
    const entry = nav?.currentEntry;
    const prior = entry && nav.entries()[entry.index - 1];
    const path = prior?.url ? new URL(prior.url) : null;

    previous.disabled =
      board(
        "previous-post",
        entry?.getState()?.previousPost ?? "",
        prior?.key ?? "",
        path?.origin === location.origin ? path.pathname : "",
        previous.dataset.id,
      ) !== "back";
  }

  const random = app.querySelector('a[href="/random"]');

  if (detail && random && cards.length) random.href = `/random?exclude=${cards[0].dataset.post}`;

  if (random)
    random.onclick = (event) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      app.querySelector("#menu")?.hidePopover();
      nextPost(board, detail ? cards[0]?.dataset.post || "" : "", true).catch((error) => {
        if (!signal.aborted && error.name !== "AbortError")
          document.querySelector("#status").textContent = error.message;
      });
    };

  app.addEventListener(
    "editing",
    () => {
      releaseCard(swipe?.card);
      swipe = null;
    },
    { signal },
  );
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
    time.textContent = board("post-age", String(Math.max(0, Date.now() - created.getTime())));
    labelCard(board, card);
    const menu = card.querySelector(".commands");
    const trigger = card.querySelector(".overflow");

    if (!trigger) return;

    function positionMenu() {
      const box = trigger.getBoundingClientRect();

      const plan = JSON.parse(
        board(
          "action-menu",
          String(box.top),
          String(box.bottom),
          String(innerWidth - box.right),
          String(innerHeight),
        ),
      );

      menu.style.maxHeight = `${plan.height}px`;
      menu.style.right = `${plan.right}px`;
      menu.style.top = plan.above ? "auto" : `${plan.offset}px`;
      menu.style.bottom = plan.above ? `${plan.offset}px` : "auto";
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
  header.addEventListener(
    "focusin",
    () => {
      if (!header.classList.contains("away")) return;
      header.classList.remove("away");

      // Chromium can scroll a transformed sticky header to the start of the
      // document before dispatching focusin. Preserve the last reading frame.
      if (mobile.matches && scrollY === 0 && lastY > 0) scrollTo(0, lastY);
    },
    { signal },
  );

  for (const card of cards) attachCard(card);

  const help = () => {
    document.body.insertAdjacentHTML("beforeend", board("shortcuts", ""));
    const dialog = document.querySelector("#keys");
    dialog.onclose = () => dialog.remove();
    dialog.showModal();
  };

  app.querySelector("#shortcuts").onclick = help;

  function playEvent(event, video, attempt = "", measurements = []) {
    if (signal.aborted || !videos.length) return;

    const plan = JSON.parse(
      board(
        "playback",
        event,
        JSON.stringify(playback) ?? "",
        String(videos.indexOf(video)),
        String(video?.paused),
        String(video?.muted),
        preference("audio") ?? "",
        String(attempt),
        ...measurements,
      ),
    );

    playback = plan.state;

    if (plan.select) selectCard(video.closest("article[data-post]"));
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

  function shareSound(level, muted) {
    preference("video-volume", level);

    for (const player of controls) player.setSound(level, muted);
  }

  function attachVideo(video) {
    observer.observe(video.closest(".player"));

    const player = attachPlayer(board, video, signal, () => playEvent("toggle", video), shareSound);

    controls.push(player);
    video.addEventListener("play", () => playEvent("playing", video), { signal });
    video.addEventListener("pause", () => playEvent("paused", video), { signal });
  }

  for (const video of videos) attachVideo(video);

  let frame = 0;
  let lastY = scrollY;
  let headerY = scrollY;
  window.addEventListener(
    "scroll",
    () => {
      // A second scroll may return to selectedY before the next animation frame.
      currentCard();

      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;

        if (scrollY === lastY) return;

        const motion = board(
          "header-motion",
          String(headerY),
          String(scrollY),
          String(mobile.matches),
          String(header.matches(":focus-within") || Boolean(header.querySelector(":popover-open"))),
        );

        if (motion !== "keep") {
          headerY = scrollY;
          header.classList.toggle("away", motion === "hide");
        }

        lastY = scrollY;
        autoplay("scroll");
      });
    },
    { passive: true, signal },
  );
  app.addEventListener(
    "focusin",
    (event) => {
      if (event.target.closest("[data-step]")) return;
      const card = event.target.closest("article[data-post]");
      selectCard(card);

      // Pointer focus precedes click. Let Play issue its sole request inside
      // that gesture rather than autoplaying and immediately pausing it.
      if (detail || !card || event.target.matches('[value="play"]:not(:focus-visible)')) return;
      autoplay("step", card.querySelector("video"));
    },
    { signal },
  );

  const arrows = app.querySelectorAll("[data-step]");

  function updateArrows() {
    const directions = board(
      "arrows",
      route,
      String(cards.length),
      String(cards.indexOf(selected)),
      String(Boolean(previous?.disabled)),
    );

    for (const arrow of arrows)
      arrow.disabled = directions !== "both" && directions !== arrow.dataset.step;
  }

  updateArrows();

  for (const arrow of arrows)
    arrow.onclick = () => {
      if (!detail && !currentCard()) selectCard(cards[0]);
      step(arrow.dataset.step === "next");
    };

  const move = stepMotion(cards, signal);

  function step(next, gesture = false) {
    if (detail) {
      app.querySelector(next ? '[value="continue"]' : '[value="back"]')?.click();

      return;
    }

    const focused = document.activeElement?.closest("article[data-post]");

    const index = board(
      "card-step",
      next ? "next" : "previous",
      String(cards.indexOf(currentCard())),
      String(cards.indexOf(focused)),
      String(cards.length),
    );

    const card = cards[index];

    if (!card) return;
    header.classList.remove("away");
    card.querySelector(":is(h2,h3) a")?.focus({ preventScroll: true });
    const offset = app.querySelector("nav").offsetHeight + 12;
    move(card, offset, gesture);
    lastY = headerY = scrollY;
    selectCard(card);
    autoplay("step", card.querySelector("video"));
  }

  document.addEventListener(
    "keydown",
    (event) => {
      const editing =
        Boolean(
          event.target.closest(
            "input:not([type=range],[type=checkbox],[type=radio],[type=button],[type=submit],[type=reset]),textarea,select,[role=textbox],[role=dialog],[role=alertdialog]",
          ),
        ) || event.target.isContentEditable;

      const { command, until } = JSON.parse(
        board(
          "keys",
          JSON.stringify({
            key: editing ? "" : event.key,
            now: Math.floor(performance.now()),
            until: prefixUntil,
            shift: event.shiftKey,
            modified: event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey,
            repeat: event.repeat,
            composing: event.isComposing,
            editing,
            control: Boolean(event.target.closest("button,a,input,video,audio")),
            title: Boolean(event.target.closest("article[data-post] :is(h2,h3) a")),
            dialog: Boolean(document.querySelector("dialog[open]")),
            busy: routeBusy(),
            discovering: discovering(),
          }),
        ),
      );

      prefixUntil = until;

      if (command === "ignore") return;
      event.preventDefault();

      if (command === "prefix") return;

      if (command === "help") return help();

      if (command === "search")
        return app.querySelector("nav input").focus({ preventScroll: true });

      if (command === "random") return random.click();

      if (command === "home") return location.assign("/");

      if (command === "previous" || command === "next") return step(command === "next");
      const active = videos[playback?.owner];
      const playing = active && !active.paused ? active.closest("article[data-post]") : null;

      const target =
        cards[
          board(
            "action-target",
            command,
            String(detail),
            String(cards.indexOf(currentCard())),
            String(cards.indexOf(playing)),
            String(routeBusy()),
          )
        ];

      if (
        !target?.isConnected ||
        target.querySelector(
          "details[open] form,details[data-report][open],details[data-editor][open]",
        )
      )
        return;

      if (command === "mute") {
        const video = target.querySelector("video");

        video?.closest(".player")?.querySelector('[value="sound"]').click();
      } else if (command === "report") {
        const form = target?.querySelector(`[value="${command}"]`)?.closest("details");

        if (form) {
          const commands = form.closest(".commands");

          if (commands?.popover && !commands.matches(":popover-open")) commands.showPopover();
          form.open = true;
          form.querySelector("input:not([type=hidden]),select")?.focus();
        }
      } else target?.querySelector(`button[value="${command}"]`)?.click();
    },
    { signal, capture: true },
  );

  if (cards.length) {
    function touch(event) {
      if (event.type === "pointerdown") blockedClick = null;

      if (event.pointerType !== "touch") return;
      const card = event.target.closest("article[data-post]");

      const x = Math.round(event.clientX),
        y = Math.round(event.clientY);

      if (event.type === "pointermove") {
        if (event.pointerId === swipe?.id)
          dragCard(
            swipe.card,
            Number(board("drag-hint", String(x - swipe.x), String(y - swipe.y))),
            y,
            !detail && (x < swipe.x ? swipe.card !== cards.at(-1) : swipe.card !== cards[0]),
          );

        return;
      }

      releaseCard(swipe?.card);

      const direction = board(
        "swipe",
        JSON.stringify({
          phase: event.type,
          pointer: event.pointerId,
          primary: event.isPrimary,
          card: Boolean(card),
          control: Boolean(
            event.target.closest("button:not(.gif),input,textarea,select,summary,a:not(:has(img))"),
          ),
          dialog: Boolean(document.querySelector("dialog[open]")),
          busy: Boolean(document.fullscreenElement) || routeBusy() || discovering(),
          x,
          y,
          active: swipe?.id ?? -1,
          start_x: swipe?.x ?? 0,
          start_y: swipe?.y ?? 0,
        }),
      );

      swipe = direction === "start" ? { id: event.pointerId, x, y, card } : null;

      if (direction !== "next" && direction !== "previous") return;
      blockedClick = event.target;

      if (!detail) {
        selectCard(card);
        card?.querySelector(":is(h2,h3) a")?.focus({ preventScroll: true });
      }

      step(direction === "next", true);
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

    updateCount();
    updateArrows();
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
    const card = currentCard();
    const active = document.activeElement;

    if (!card?.contains(active)) return;

    const selector = ["h2 a", "h3 a", ".overflow", ".gif", ".timestamp", "a:has(> img)"].find(
      (selector) => active.matches(selector),
    );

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
