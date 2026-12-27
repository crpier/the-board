import { runtime } from "./runtime.mjs";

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

  if (detail && !shared) animate([detail], "departure", { direction });

  // Queue links are navigation, not stale actions. Keep the actual anchors
  // mounted so Tab and a second navigation can interrupt even a slow read.
  const tabs = outgoing.querySelector(".review-tabs:focus-within");

  const queue = tabs?.querySelector('[aria-busy="true"]')?.innerText;
  const pendingHeading = tabs?.parentElement.querySelector("[data-loading-queue]");

  const plan = JSON.parse(
    runtime()("visit-plan", queue ?? "", String(Boolean(tabs)), String(Boolean(shared))),
  );

  if (pendingHeading) pendingHeading.textContent = plan.label;

  const blocked = plan.blocked ? outgoing.querySelectorAll(plan.blocked) : [outgoing];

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

    if (globalThis.navigation?.canGoBack) shell.insertAdjacentHTML("afterbegin", plan.back);
    const back = shell.querySelector(".cancel-visit");

    if (back) back.onclick = () => history.back();

    if (plan.overlay) {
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

      if (!pendingHeading) tabs.insertAdjacentHTML("afterend", plan.heading);

      if (back) outgoing.append(back);
    } else outgoing.replaceWith(shell);
    scrollTo(0, 0);
  }, plan.delay);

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

  const selectors = JSON.parse(
    runtime()("focus-order", String(Boolean(history.state?.returnToLink))),
  );

  let heading = origin;

  for (const selector of selectors) {
    if (heading) break;
    heading = app.querySelector(selector);
  }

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

function animate(elements, kind, measurements, active) {
  if (reduced.matches) return;

  const plan = JSON.parse(
    runtime()("motion-plan", kind, JSON.stringify({ viewport: innerHeight, ...measurements })),
  );

  for (const { index, frames, options } of plan) {
    const element = elements[index];

    if (options.id === "arrive") {
      for (const old of element.getAnimations()) if (old.id === options.id) old.cancel();
    }

    const animation = element.animate(frames, options);

    if (active) {
      active.add(animation);
      animation.onfinish = () => active.delete(animation);
    }
  }
}

export function arrive(app, direction, shared, previousHeight) {
  if (reduced.matches) return;

  if (shared) {
    const card = app.querySelector(`article[data-post="${CSS.escape(shared.source)}"]`);
    const media = card?.querySelector("img");

    if (media)
      return animate([card], "shared", {
        before: shared.top,
        after: media.getBoundingClientRect().top,
      });
  }

  const card = app.querySelector("article[data-post]:has(>h1)");

  if (card)
    return animate([card], "detail", {
      direction,
      before: previousHeight,
      after: card.offsetHeight,
    });
  const heading = app.querySelector("main > h1");

  if (heading) animate([heading], "heading");
}

function bounds(card) {
  const { top, bottom } = card.getBoundingClientRect();

  return { top, bottom };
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
    animate(
      cards,
      "step",
      {
        before,
        after: card.getBoundingClientRect().top,
        interrupted,
        dragged: cards.indexOf(dragged),
        x: dragX,
        y: dragY,
        cards: cards.map(bounds),
      },
      animations,
    );
  };
}

export function cardBounds(card) {
  return { ...bounds(card), place: cardPlace(card) };
}

export function reflow(app) {
  const articles = () => [...app.querySelectorAll("article[data-post]")];
  const before = innerHeight;
  const prior = articles().map(cardBounds);

  return () => {
    const cards = articles();
    animate(cards, "reflow", { before, prior, cards: cards.map(cardBounds) });
  };
}

export function dragCard(card, offset, y, canStep) {
  if (reduced.matches || !card) return;
  const board = runtime();
  const { translate, commit } = JSON.parse(board("drag-feedback", String(offset), String(canStep)));
  card.style.translate = translate;

  if (!commit) return card.removeAttribute("data-commit");
  card.dataset.commit = commit;
  card.style.setProperty(
    "--drag-y",
    board(
      "drag-marker",
      String(y),
      String(innerHeight),
      String(card.offsetHeight),
      String(card.getBoundingClientRect().top),
    ),
  );
}

export function releaseCard(card) {
  if (!card?.style.translate) return;
  const translate = card.style.translate;
  card.style.translate = "";
  card.removeAttribute("data-commit");
  card.style.removeProperty("--drag-y");

  animate([card], "release", { translate });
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
    animate([menu], "disclosure", { before: start, after: menu.offsetHeight });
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
