// Presentation only. Never reuse post data or imagery across reads. Retain
// bounded geometry hints to reserve space for media already seen in this tab.
const sizes = new Map();
const reduced = matchMedia("(prefers-reduced-motion: reduce)");

export function rememberSize(image) {
  if (!image.naturalWidth || !image.naturalHeight) return;

  if (sizes.size >= 80) sizes.delete(sizes.keys().next().value);
  sizes.set(image.src, `${image.naturalWidth} / ${image.naturalHeight}`);
}

export function sizeCards(root, detailAspect) {
  for (const image of root.querySelectorAll("article:is([data-kind=image],[data-kind=gif]) img")) {
    const size = sizes.get(image.src);
    image.style.aspectRatio = `auto ${size ?? detailAspect ?? "4 / 3"}`;

    if (image.complete) rememberSize(image);
    else image.addEventListener("load", () => rememberSize(image), { once: true });
  }
}

// Keep the outgoing screen still while fast reads run. A slow visit replaces
// content with a cancellable shell, without removing the site header.
export function pendingVisit(app, placeholder, signal, shared, direction) {
  const outgoing = app.querySelector("main");

  if (!outgoing) return () => {};

  const nav = app.querySelector("nav");
  nav?.classList.remove("away");

  for (const layer of app.querySelectorAll(":popover-open")) layer.hidePopover();
  // Mirror the incoming direction, but never keep old pixels on top of a
  // fresh authorized read (in particular, not across a viewer change).
  const detail = outgoing.querySelector("article:has(>h1)");

  if (detail && !shared && !reduced.matches) {
    detail.animate(
      [
        { translate: "0 0", opacity: 1 },
        { translate: `${-direction * 12}px 0`, opacity: 0.7 },
      ],
      { duration: 135, fill: "forwards", easing: "ease-out" },
    );
  }

  // Queue links are navigation, not stale actions. Keep the actual anchors
  // mounted so Tab and a second navigation can interrupt even a slow read.
  const tabs = outgoing.querySelector(".review-tabs:focus-within");

  const queue = tabs?.querySelector('[aria-busy="true"]')?.innerText;
  const pendingHeading = tabs?.parentElement.querySelector("[data-loading-queue]");
  const queueLabel = queue ? `Loading ${queue}…` : "Loading…";

  if (pendingHeading) pendingHeading.textContent = queueLabel;

  const blocked = tabs
    ? outgoing.querySelectorAll(
        ":scope > :not(.review-head), .review-head > :not(.review-tabs, [data-loading-queue])",
      )
    : [outgoing];

  if (!tabs && nav && outgoing.contains(document.activeElement)) {
    nav.tabIndex = -1;
    nav.focus({ preventScroll: true });
  }

  for (const node of blocked) node.inert = true;
  app.setAttribute("aria-busy", "true");

  let wait;

  const timer = setTimeout(() => {
    if (!outgoing.isConnected || signal.aborted) return;
    const template = document.createElement("template");
    template.innerHTML = placeholder || document.querySelector("#pending-page").innerHTML;
    const shell = template.content.querySelector("main");
    const back = document.createElement("button");
    back.type = "button";
    back.className = "cancel-visit";
    back.textContent = "Back";
    back.onclick = () => history.back();

    if (globalThis.navigation?.canGoBack) shell.prepend(back);

    if (shared) {
      shell.querySelector(".placeholder")?.remove();
      wait = document.createElement("div");
      wait.className = "opening";
      wait.append(...shell.children);
      nav.after(wait);

      return;
    }

    if (tabs) {
      for (const node of blocked) node.remove();
      outgoing.setAttribute("aria-busy", "true");

      if (!pendingHeading) {
        const heading = document.createElement("h1");
        heading.dataset.loadingQueue = "";
        heading.textContent = queueLabel;
        tabs.after(heading);
      }

      if (shell.contains(back)) outgoing.append(back);
    } else outgoing.replaceWith(shell);
    scrollTo(0, 0);
  }, 160);

  function release() {
    clearTimeout(timer);
    wait?.remove();

    for (const node of blocked) node.inert = false;
    app.removeAttribute("aria-busy");
    signal.removeEventListener("abort", release);
  }

  signal.addEventListener("abort", release, { once: true });

  return release;
}

// Comparisons may show the same post in several different pairs.
export function cardPlace(card) {
  return card?.parentElement?.dataset.place ?? card?.dataset.post;
}

export function cardAt(app, place) {
  return [...app.querySelectorAll("article[data-post]")].find((card) => cardPlace(card) === place);
}

export function focusDestination(app) {
  const source = history.state?.opener;

  const origin = source && cardAt(app, source)?.querySelector(":is(h2,h3) a");

  const heading =
    origin ||
    (history.state?.returnToLink && app.querySelector("[data-opener]")) ||
    app.querySelector("[data-visit-focus]") ||
    app.querySelector("main h1") ||
    app.querySelector("main h2") ||
    app.querySelector("main");

  if (!heading || document.activeElement !== document.body) return;

  if (!origin && !heading.matches("a,button,input")) heading.tabIndex = -1;
  heading.focus({ preventScroll: true });

  if (heading.hasAttribute("data-opener")) heading.scrollIntoView({ block: "nearest" });
}

// Keep the same picture visually connected across changes in chrome. Limit
// travel for deep scroll positions; never animate an entire page of cards.
export function sharedMedia(app, page) {
  const source = page.route === "meme" ? page.id : history.state?.opener;

  if (!source) return;
  const media = cardAt(app, source)?.querySelector("img");

  if (!media) return;
  const { top, bottom } = media.getBoundingClientRect();

  if (top >= innerHeight || bottom <= 0) return;

  return { source, top };
}

function shift(element, x, y, opacity = 0.9, reveal = 0) {
  if (!element || reduced.matches) return;

  for (const old of element.getAnimations()) if (old.id === "arrive") old.cancel();

  const frames = [
    { translate: `${x}px ${y}px`, opacity },
    { translate: "0 0", opacity: 1 },
  ];

  if (reveal) {
    frames[0].clipPath = `inset(0 0 ${reveal}px)`;
    frames[1].clipPath = "inset(0)";
  }

  element.animate(frames, { id: "arrive", duration: 180, easing: "cubic-bezier(.17,.8,.25,1)" });
}

export function arrive(app, direction, shared, previousHeight) {
  if (reduced.matches) return;

  if (shared) {
    const card = app.querySelector(`article[data-post="${CSS.escape(shared.source)}"]`);
    const media = card?.querySelector("img");

    if (media) {
      const dy = shared.top - media.getBoundingClientRect().top;
      shift(card, 0, Math.min(48, Math.max(-48, dy)), 1);

      return;
    }
  }

  const card = app.querySelector("article[data-post]:has(>h1)");

  if (card) {
    shift(card, direction * 14, 0, 0.8);

    // Interpolate the frame only, never stretch a picture or retain the old
    // media. Limit the effect to neighboring details of comparable height.
    if (previousHeight && Math.abs(previousHeight - card.offsetHeight) < innerHeight * 0.65) {
      card.animate(
        [
          { height: `${previousHeight}px`, overflow: "clip" },
          { height: `${card.offsetHeight}px`, overflow: "clip" },
        ],
        { duration: 185, easing: "cubic-bezier(.22,.68,.25,1)" },
      );
    }
  } else shift(app.querySelector("main > h1"), 0, 4);
}

// Scroll and focus are committed together, so a second key always acts on
// the new card. Only the visible cards bridge the intervening distance.
export function stepMotion(cards, signal) {
  const animations = new Set();

  function cancel() {
    for (const animation of animations) animation.cancel();
    animations.clear();
  }

  // Do not move a hit target between pointerdown and pointerup. Cancelling
  // the travel here can put a different card under the same fingertip.
  const held = new Set();
  const capture = { signal, capture: true, passive: true };
  window.addEventListener(
    "pointerdown",
    (event) => {
      if (!animations.size) return;
      held.add(event.pointerId);

      for (const animation of animations) {
        const time = animation.currentTime;
        animation.pause();
        animation.currentTime = time;
      }
    },
    capture,
  );

  function resume(event) {
    if (event.type === "blur") held.clear();
    else if (!held.delete(event.pointerId)) return;

    if (!held.size) for (const animation of animations) animation.play();
  }

  for (const type of ["pointerup", "pointercancel", "blur"])
    window.addEventListener(type, resume, { signal, passive: true, capture: type !== "blur" });

  for (const type of ["wheel", "resize"])
    window.addEventListener(type, cancel, { signal, passive: true });
  signal.addEventListener("abort", cancel, { once: true });

  return (card, offset, gesture) => {
    const interrupted = animations.size > 0;
    const before = card.getBoundingClientRect().top;

    const dragged =
      gesture &&
      cards.find((node) =>
        node.getAnimations().some((animation) => animation.id === "return-drag"),
      );

    const [dragX = 0, dragY = 0] = dragged
      ? getComputedStyle(dragged)
          .translate.split(" ")
          .map((value) => parseFloat(value) || 0)
      : [];

    cancel();
    window.scrollBy({ top: card.getBoundingClientRect().top - offset, behavior: "instant" });

    if (reduced.matches) return;
    const delta = before - card.getBoundingClientRect().top;

    if (Math.abs(delta) < 2) return;
    const travel = Math.sign(delta) * Math.min(Math.abs(delta), innerHeight);

    for (const node of cards) {
      const { top, bottom } = node.getBoundingClientRect();

      if (Math.min(top, top + travel) >= innerHeight || Math.max(bottom, bottom + travel) <= 0)
        continue;
      const x = node === dragged ? dragX : 0;
      const y = node === dragged ? travel + dragY : travel;

      const animation = node.animate([{ translate: `${x}px ${y}px` }, { translate: "0 0" }], {
        duration: 195,
        easing: interrupted ? "cubic-bezier(.25,.3,.28,1)" : "cubic-bezier(.22,.68,.25,1)",
      });

      animations.add(animation);
      animation.onfinish = () => animations.delete(animation);
    }
  };
}

export function reflow(app) {
  const visible = new Map();

  for (const card of app.querySelectorAll("article[data-post]")) {
    const { top, bottom } = card.getBoundingClientRect();

    if (bottom > 0 && top < innerHeight) visible.set(cardPlace(card), top);
  }

  return () => {
    for (const card of app.querySelectorAll("article[data-post]")) {
      const { top, bottom } = card.getBoundingClientRect();

      if (top >= innerHeight || bottom <= 0) continue;
      const prior = visible.get(cardPlace(card));

      // Reveal a newly inserted card in place, never over the heading. Its
      // lower edge opens at the same rate as the following card moves down.
      const travel = 48;

      if (prior == null) {
        shift(card, 0, 0, 0.55, travel);
        continue;
      }

      const delta = Math.max(-travel, Math.min(120, prior - top));

      if (delta) shift(card, 0, delta, 0.88);
    }
  };
}

export function dragCard(card, offset, y, canStep) {
  if (reduced.matches || !card) return;
  const committed = canStep && Math.abs(offset) >= 18;
  const lift = committed ? Math.sign(offset) * (Math.abs(offset) - 18) * 2 : 0;
  card.style.translate = `${offset}px ${lift}px`;

  if (!canStep || Math.abs(offset) < 18) card.removeAttribute("data-commit");
  else {
    card.dataset.commit = offset < 0 ? "next" : "previous";
    card.style.setProperty(
      "--drag-y",
      `${Math.max(28, Math.min(card.offsetHeight - 28, Math.min(innerHeight - 36, Math.max(100, y)) - card.getBoundingClientRect().top))}px`,
    );
  }
}

export function releaseCard(card) {
  if (!card?.style.translate) return;
  const translate = card.style.translate;
  card.style.translate = "";
  card.removeAttribute("data-commit");
  card.style.removeProperty("--drag-y");

  if (!reduced.matches)
    card.animate([{ translate }, { translate: "0 0" }], {
      id: "return-drag",
      duration: 145,
      easing: "ease-out",
    });
}

// <details> changes height synchronously. Keep the viewport-facing edge of
// its native popover anchored, including when it opens above the trigger.
export function animateDisclosure(menu) {
  const report = menu.querySelector("[data-report]");

  if (!report) return;
  report.querySelector("summary").onclick = (event) => {
    if (reduced.matches || !menu.matches(":popover-open")) return;
    event.preventDefault();
    const start = menu.offsetHeight;

    for (const animation of menu.getAnimations())
      if (animation.id === "expand-report") animation.cancel();
    report.open = !report.open;
    const end = menu.offsetHeight;
    menu.animate(
      [
        { height: `${start}px`, overflow: "clip" },
        { height: `${end}px`, overflow: "clip" },
      ],
      { id: "expand-report", duration: 165, easing: "cubic-bezier(.2,.7,.25,1)" },
    );
  };
}

// Popovers keep their draft while closed. Let native focus restoration and
// Escape work normally, but direct the next open to the last form control.
export function templateActions(app) {
  app.addEventListener(
    "beforetoggle",
    (event) => {
      const menu = event.target;

      if (event.newState !== "open" || !menu.matches(".template-menu")) return;
      animateDisclosure(menu);
    },
    true,
  );
  app.addEventListener("focusin", ({ target }) => {
    const menu = target.closest(".template-menu");

    if (!menu || !target.matches("input,select,summary")) return;
    menu.querySelector("[autofocus]")?.removeAttribute("autofocus");
    target.autofocus = true;
  });
}
