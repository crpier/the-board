import { focusTarget, subscribe } from "../platform/dom.mjs";
import { browser } from "./runtime.mjs";

// Presentation only. Never reuse post data or imagery across reads. Retain
// bounded geometry hints to reserve space for media already seen in this tab.
const sizes = new Map();
let presentation;
const reduced = matchMedia("(prefers-reduced-motion: reduce)");

export function rememberSize({ naturalWidth: width, naturalHeight: height, src }) {
  if (!width || !height) return;

  if (sizes.size >= presentation.capacity) sizes.delete(sizes.keys().next().value);
  sizes.set(src, { width, height });
}

export function sizeCards(root, detailAspect = "") {
  const images = [...root.querySelectorAll(presentation.images)];

  if (!images.length) return;

  const hints = images.map((image) => {
    const hint = sizes.get(image.src);

    if (image.complete) rememberSize(image);
    else image.addEventListener("load", () => rememberSize(image), { once: true });

    return hint;
  });

  const ratios = browser.plan("card-sizes", JSON.stringify(hints), detailAspect);

  for (const [index, image] of images.entries()) image.style.aspectRatio = ratios[index];
}

// Keep the outgoing screen still while fast reads run. A slow visit replaces
// content with a cancellable shell, without removing the site header.
export function pendingVisit(app, placeholder, signal, transition) {
  const outgoing = app.querySelector("main");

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
      transition,
      reduced: reduced.matches,
      detail: Boolean(placeholder),
      back: globalThis.navigation?.canGoBack,
    }),
  );

  const detail = plan.depart && outgoing.querySelector(plan.depart);

  if (detail) play([detail], plan.animations);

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

    const { Overlay, Queue, Replace } = plan.mount;

    if (Overlay) {
      nav.insertAdjacentHTML("afterend", Overlay.html);
      wait = nav.nextElementSibling;
    } else if (Queue) {
      for (const node of blocked) node.remove();
      outgoing.setAttribute("aria-busy", "true");
      tabs.insertAdjacentHTML("afterend", Queue.heading);
      outgoing.insertAdjacentHTML("beforeend", Queue.html);
    } else outgoing.outerHTML = Replace.html;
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

  return {
    source: media ? source : undefined,
    viewport: innerHeight,
    media: media ? bounds(media) : undefined,
    before: app.querySelector("article:has(>h1)")?.offsetHeight,
  };
}

function animate(elements, event, active) {
  if (reduced.matches) return;
  play(elements, browser.plan("motion-plan", innerHeight, JSON.stringify(event)), active);
}

function cancelNamed(element, id) {
  for (const old of element.getAnimations()) if (old.id === id) old.cancel();
}

function play(elements, plan, active) {
  for (const { index, frames, options, replace } of plan) {
    const element = elements[index];

    if (replace) cancelNamed(element, options.id);

    const animation = element.animate(frames, options);

    if (active) {
      active.add(animation);
      animation.onfinish = () => active.delete(animation);
    }
  }
}

export function arrive(app, transition) {
  if (reduced.matches) return;
  const { shared } = transition;
  const card = shared && app.querySelector(`article[data-post="${CSS.escape(shared.source)}"]`);
  const detail = app.querySelector("article[data-post]:has(>h1)");
  const heading = app.querySelector("main > h1");

  const sample = {
    transition,
    detail: detail?.offsetHeight,
    heading: Boolean(heading),
    media_top: card?.querySelector("img")?.getBoundingClientRect().top,
  };

  animate([card, detail, heading], { Arrive: { sample } });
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

  function control({ type: event, pointerId: pointer }) {
    if (!animations.size && !held.length) return;
    const plan = browser.plan("travel-event", JSON.stringify({ held, event, pointer }));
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

  for (const { event, capture } of presentation.travel)
    window.addEventListener(event, control, { signal, passive: true, capture });
  signal.addEventListener("abort", cancel, { once: true });

  return (card, offset, gesture) => {
    const interrupted = animations.size > 0;
    const before = card.getBoundingClientRect().top;

    const dragged =
      gesture &&
      cards.find((node) =>
        node.getAnimations().some((animation) => animation.id === presentation.release),
      );

    const translate = dragged ? getComputedStyle(dragged).translate : "";

    cancel();
    window.scrollBy({ top: card.getBoundingClientRect().top - offset, behavior: "instant" });

    if (reduced.matches) return;

    const sample = {
      before,
      after: card.getBoundingClientRect().top,
      interrupted,
      dragged: cards.indexOf(dragged),
      translate,
      cards: cards.map(bounds),
    };

    animate(cards, { Step: { sample } }, animations);
  };
}

export function cardBounds(card) {
  return { ...bounds(card), place: cardPlace(card) };
}

export function reflow(app) {
  const articles = () => [...app.querySelectorAll("article[data-post]")];
  const prior = { viewport: innerHeight, cards: articles().map(cardBounds) };

  return () => {
    if (reduced.matches) return;
    const cards = articles();
    animate(cards, { Reflow: { prior, cards: cards.map(cardBounds) } });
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

  animate([card], { Release: { translate } });
}

// Delegate to the mount, including reports on newly appended cards. Native
// summary clicks cover pointer and keyboard activation alike.
export function templateActions(app) {
  presentation = browser.plan("presentation", "");
  subscribe({ app }, presentation.events, {
    disclose(event) {
      if (reduced.matches || !event.target.matches(presentation.summary)) return;
      event.preventDefault();
      const report = event.target.parentElement;
      const menu = report.closest(":popover-open");
      const before = menu.offsetHeight;
      cancelNamed(menu, presentation.disclosure);
      report.open = !report.open;
      animate([menu], { Disclosure: { before, after: menu.offsetHeight } });
    },
    remember({ target }) {
      if (!target.matches(presentation.remember)) return;
      target.closest(presentation.menu).querySelector("[autofocus]")?.removeAttribute("autofocus");
      target.autofocus = true;
    },
  });
}
