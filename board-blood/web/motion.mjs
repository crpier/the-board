import { applyControls, focusTarget, listen, subscribe } from "../platform/dom.mjs";
import { bindCommands } from "../platform/effects.mjs";
import { browser } from "./runtime.mjs";

// Presentation only. Never reuse post data or imagery across reads. Retain
// bounded geometry hints to reserve space for media already seen in this tab.
const sizes = new Map();
let bindings;
const reduced = matchMedia("(prefers-reduced-motion: reduce)");

export function rememberSize({ naturalWidth: width, naturalHeight: height, src }) {
  if (!width || !height) return;

  if (sizes.size >= bindings.capacity) sizes.delete(sizes.keys().next().value);
  sizes.set(src, { width, height });
}

export function sizeCards(root, detailAspect = "") {
  const images = [...root.querySelectorAll(bindings.images)];

  if (!images.length) return;

  const hints = [];

  for (const image of images) {
    hints.push(sizes.get(image.src));

    if (image.complete) rememberSize(image);
    else image.addEventListener("load", () => rememberSize(image), { once: true });
  }

  const ratios = browser.plan("card-sizes", JSON.stringify(hints), detailAspect);

  for (const [index, image] of images.entries()) image.style.aspectRatio = ratios[index];
}

export function pendingVisit(app, page, signal, transition, position) {
  const { visit } = bindings;
  const outgoing = app.querySelector(visit.outgoing);
  const nav = app.querySelector(visit.nav);
  nav?.classList.remove("away");

  for (const layer of app.querySelectorAll(visit.layers)) layer.hidePopover();
  const tabs = outgoing.querySelector(visit.tabs);
  const heading = tabs?.parentElement.querySelector(visit.heading);

  const snapshot = {
    queue: tabs?.querySelector(visit.queue)?.innerText,
    tabs: Boolean(tabs),
    heading: Boolean(heading),
    focused: Boolean(nav && outgoing.contains(document.activeElement)),
    transition,
    reduced: reduced.matches,
    detail: Boolean(page.loading),
    position,
    post: outgoing.querySelector(bindings.detail)?.dataset.post,
    viewport: innerHeight,
    back: globalThis.navigation?.canGoBack,
  };

  const plan = browser.plan("visit-plan", JSON.stringify(snapshot));
  const blocked = plan.blocked ? outgoing.querySelectorAll(plan.blocked) : [outgoing];
  let wait;

  const apply = bindCommands({
    Align({ top }) {
      // Back can interrupt the detail entrance before its translation settles.
      const card = outgoing.querySelector(bindings.detail);

      for (const animation of card.getAnimations()) animation.cancel();

      outgoing.style.setProperty("--return-top", `${top}px`);
      outgoing.classList.add("returning");
      scrollBy({ top: card.getBoundingClientRect().top - top, behavior: "instant" });
      const search = nav?.querySelector('[data-search="input"]');

      if (search) search.value = page.q;
    },
    Depart: ({ selector, animations }) => play([outgoing.querySelector(selector)], animations),
    Controls: ({ changes }) => applyControls({ heading, nav, outgoing }, changes),
    Inert({ value }) {
      for (const node of blocked) node.inert = value;
    },
    Busy: ({ value }) => (app.ariaBusy = value),
    Overlay({ html }) {
      nav.insertAdjacentHTML("afterend", html);
      wait = nav.nextElementSibling;
    },
    Dismiss: () => wait?.remove(),
    RemoveBlocked: () => blocked.forEach((node) => node.remove()),
    Queue({ heading, html }) {
      tabs.insertAdjacentHTML("afterend", heading);
      outgoing.insertAdjacentHTML("beforeend", html);
    },
    Replace: ({ html }) => (outgoing.outerHTML = html),
    Back: ({ selector }) => (app.querySelector(selector).onclick = () => history.back()),
    Scroll: ({ top }) => scrollTo(0, top),
  });

  plan.begin.forEach(apply);

  let timer = setTimeout(() => {
    if (outgoing.isConnected && !signal.aborted) plan.slow.forEach(apply);
  }, plan.delay);

  function release() {
    if (!timer) return;
    clearTimeout(timer);
    timer = null;
    outgoing.classList.remove("returning");
    outgoing.style.removeProperty("--return-top");
    plan.release.forEach(apply);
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
  return [...app.querySelectorAll(bindings.cards)].find((card) => cardPlace(card) === place);
}

export function focusDestination(app) {
  if (document.activeElement !== document.body) return;
  const opener = history.state?.opener;
  const order = history.state?.returnToLink ? bindings.returning : bindings.focus;

  for (const { card, selector, native, block } of order) {
    const root = card ? cardAt(app, opener) : app;
    const node = root?.querySelector(selector);

    if (!node) continue;

    if (native && !node.matches(native)) node.tabIndex = -1;

    return focusTarget(node, block);
  }
}

export function sharedMedia(app, page) {
  const source = page.shared ?? history.state?.opener;
  const media = source && cardAt(app, source)?.querySelector(bindings.media);

  return {
    source: media ? source : undefined,
    viewport: innerHeight,
    media: media ? bounds(media) : undefined,
    before: app.querySelector(bindings.outgoing_detail)?.offsetHeight,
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

    if (!element) continue;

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
  const detail = app.querySelector(bindings.detail);
  const heading = app.querySelector(bindings.heading);

  const sample = {
    transition,
    detail: detail?.offsetHeight,
    heading: Boolean(heading),
    media_top: card?.querySelector(bindings.media)?.getBoundingClientRect().top,
  };

  animate([card, detail, heading], { Arrive: { sample } });
}

function bounds(card) {
  const { top, bottom } = card.getBoundingClientRect();

  return { top, bottom };
}

export function stepMotion(cards, signal) {
  const active = new Set();

  function cancel() {
    for (const animation of active) animation.cancel();
    active.clear();
  }

  const apply = bindCommands({
    Cancel: cancel,
    Freeze() {
      for (const animation of active) {
        const time = animation.currentTime;
        animation.pause();
        animation.currentTime = time;
      }
    },
    Resume: () => active.forEach((animation) => animation.play()),
    Capture(_, { card, sample }) {
      sample.before = card.getBoundingClientRect().top;
      sample.interrupted = active.size > 0;
    },
    Residual({ id }, { sample }) {
      sample.dragged = cards.findIndex((node) => node.getAnimations().some((a) => a.id === id));

      if (sample.dragged >= 0) sample.translate = getComputedStyle(cards[sample.dragged]).translate;
    },
    Scroll(_, { card, offset }) {
      window.scrollBy({ top: card.getBoundingClientRect().top - offset, behavior: "instant" });
    },
    Bridge(_, { card, sample }) {
      sample.after = card.getBoundingClientRect().top;
      sample.cards = cards.map(bounds);
      animate(cards, { Step: { sample } }, active);
    },
  });

  let held = [];

  function control(event, { pointerId: pointer }) {
    if (!active.size && !held.length) return;
    const plan = browser.plan("travel-event", JSON.stringify({ held, event, pointer }));
    held = plan.held;
    plan.commands.forEach(apply);
  }

  listen({ window }, bindings.travel, control, signal);
  signal.addEventListener("abort", cancel, { once: true });

  return (card, offset, gesture) => {
    const step = { card, offset, sample: {} };
    const { instant, drag, key } = bindings;
    const commands = reduced.matches ? instant : gesture ? drag : key;

    for (const command of commands) apply(command, step);
  };
}

function cardBounds(card) {
  return { ...bounds(card), place: cardPlace(card) };
}

// Step and reflow animate CSS translate in pixels. History needs the layout
// position, not the frame visible when the reader leaves or returns.
export function readingBounds(card) {
  const { top, bottom, place } = cardBounds(card);
  const [, vertical] = getComputedStyle(card).translate.split(" ");
  const offset = vertical?.endsWith("px") ? Number.parseFloat(vertical) : 0;

  return { top: top - offset, bottom: bottom - offset, place };
}

export function reflow(app) {
  const articles = () => [...app.querySelectorAll(bindings.cards)];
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
  bindings = browser.plan("presentation", "");
  subscribe({ app }, bindings.events, {
    disclose(event) {
      if (reduced.matches || !event.target.matches(bindings.summary)) return;
      event.preventDefault();
      const report = event.target.parentElement;
      const menu = report.closest(":popover-open");
      const before = menu.offsetHeight;
      cancelNamed(menu, bindings.disclosure);
      report.open = !report.open;
      animate([menu], { Disclosure: { before, after: menu.offsetHeight } });
    },
    remember({ target }) {
      if (!target.matches(bindings.remember)) return;
      target.closest(bindings.menu).querySelector("[autofocus]")?.removeAttribute("autofocus");
      target.autofocus = true;
    },
  });
}
