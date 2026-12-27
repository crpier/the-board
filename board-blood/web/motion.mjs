import { focusTarget } from "../platform/dom.mjs";
import { browser } from "./runtime.mjs";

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
  // Queue links are navigation, not stale actions. Keep the actual anchors
  // mounted so Tab and a second navigation can interrupt even a slow read.
  const tabs = outgoing.querySelector(".review-tabs:focus-within");

  const heading = tabs?.parentElement.querySelector("[data-loading-queue]");

  const plan = browser.plan(
    "visit-plan",
    JSON.stringify({
      queue: tabs?.querySelector('[aria-busy="true"]')?.innerText,
      tabs: Boolean(tabs),
      heading: Boolean(heading),
      focused: outgoing.contains(document.activeElement),
      shared: Boolean(shared),
      detail: Boolean(placeholder),
      back: globalThis.navigation?.canGoBack,
    }),
  );

  const detail = plan.depart && outgoing.querySelector(plan.depart);

  if (detail) animate([detail], "departure", { direction });

  if (heading) heading.textContent = plan.label;

  const blocked = plan.blocked ? outgoing.querySelectorAll(plan.blocked) : [outgoing];

  if (plan.focus && nav) {
    nav.tabIndex = -1;
    nav.focus({ preventScroll: true });
  }

  for (const node of blocked) node.inert = true;
  app.setAttribute("aria-busy", "true");

  let wait;

  const timer = setTimeout(() => {
    if (!outgoing.isConnected || signal.aborted) return;

    if (plan.mount === "overlay") {
      nav.insertAdjacentHTML("afterend", plan.shell);
      wait = nav.nextElementSibling;
    } else if (plan.mount === "queue") {
      for (const node of blocked) node.remove();
      outgoing.setAttribute("aria-busy", "true");
      tabs.insertAdjacentHTML("afterend", plan.heading);
      outgoing.insertAdjacentHTML("beforeend", plan.shell);
    } else outgoing.outerHTML = plan.shell;
    const back = app.querySelector(".cancel-visit");

    if (back) back.onclick = () => history.back();

    if (plan.scroll) scrollTo(0, 0);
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
  if (document.activeElement !== document.body) return;
  const opener = history.state?.opener;
  const order = browser.plan("focus-order", Boolean(history.state?.returnToLink));

  for (const { card, selector, tab, block } of order) {
    const root = card ? cardAt(app, opener) : app;
    const node = root?.querySelector(selector);

    if (!node) continue;

    if (tab && !node.matches("a,button,input")) node.tabIndex = -1;

    return focusTarget(node, block);
  }
}

export function sharedMedia(app, page) {
  const source = page.shared ?? history.state?.opener;
  const media = source && cardAt(app, source)?.querySelector("img");

  if (!media) return;
  const { top, bottom } = media.getBoundingClientRect();

  return browser.plan("shared-media", source, top, bottom, innerHeight);
}

function animate(elements, kind, measurements, active) {
  if (reduced.matches) return;

  const plan = browser.plan(
    "motion-plan",
    kind,
    JSON.stringify({ viewport: innerHeight, ...measurements }),
  );

  for (const { index, frames, options, replace } of plan) {
    const element = elements[index];

    if (replace) {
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

  const card = shared && app.querySelector(`article[data-post="${CSS.escape(shared.source)}"]`);
  const media = card?.querySelector("img");
  const detail = app.querySelector("article[data-post]:has(>h1)");
  const heading = app.querySelector("main > h1");
  animate([card, detail, heading], "arrive", {
    direction,
    shared,
    detail: Boolean(detail),
    heading: Boolean(heading),
    media_top: media?.getBoundingClientRect().top,
    before: previousHeight,
    after: detail?.offsetHeight,
  });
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

  let held = [];

  function control({ type, pointerId }) {
    if (!animations.size && !held.length) return;
    const plan = browser.plan("travel-event", JSON.stringify(held), type, pointerId);
    held = plan.held;

    if (plan.action === "cancel") return cancel();

    for (const animation of animations) {
      if (plan.action === "play") animation.play();

      if (plan.action === "pause") {
        const time = animation.currentTime;
        animation.pause();
        animation.currentTime = time;
      }
    }
  }

  for (const type of ["pointerdown", "pointerup", "pointercancel", "blur", "wheel", "resize"])
    window.addEventListener(type, control, {
      signal,
      passive: true,
      capture: type.startsWith("pointer"),
    });
  signal.addEventListener("abort", cancel, { once: true });

  return (card, offset, gesture) => {
    const interrupted = animations.size > 0;
    const before = card.getBoundingClientRect().top;

    const dragged =
      gesture &&
      cards.find((node) =>
        node.getAnimations().some((animation) => animation.id === "return-drag"),
      );

    const translate = dragged ? getComputedStyle(dragged).translate : "";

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
        translate,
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
  const { translate, commit } = browser.plan("drag-feedback", offset, canStep);
  card.style.translate = translate;

  if (!commit) return card.removeAttribute("data-commit");
  card.dataset.commit = commit;
  card.style.setProperty(
    "--drag-y",
    browser("drag-marker", y, innerHeight, card.offsetHeight, card.getBoundingClientRect().top),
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
