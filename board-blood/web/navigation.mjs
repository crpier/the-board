import { bindCommands, delay, getJson, readScope } from "../platform/effects.mjs";
import { cardAt, cardPlace, readingBounds, rememberSize } from "./motion.mjs";
import { browser } from "./runtime.mjs";

const nav = globalThis.navigation;
const endpoints = { next: "/api/next", random: "/api/random", search: "/api/search" };

export function addresses() {
  const chain = [];
  let url = new URL(location.href);

  while (url?.origin === location.origin) {
    const params = [...url.searchParams];
    chain.push({ path: url.pathname, search: url.search, params });

    const parent =
      params.length && browser.plan("parent-address", JSON.stringify(params), chain.length);

    if (!parent) break;
    url = URL.parse(parent, location.origin);
  }

  return JSON.stringify(chain);
}

export function attachNavigation(app, board) {
  const anchors = [...app.querySelectorAll('main a[href^="/"]:not(#return),[data-login-report]')];

  const snapshot = anchors.map((a) => ({
    href: a.getAttribute("href"),
    report: a.dataset.loginReport,
  }));

  const links = board.plan("visit-links", addresses(), JSON.stringify(snapshot));
  const back = app.querySelector("#return");

  for (const { index, href } of links.targets) anchors[index].setAttribute("href", href);

  if (back && links.back) {
    Object.assign(back, links.back);

    const entry = nav
      ?.entries()
      .findLast((item) => item.index < nav.currentEntry.index && item.url === back.href);

    if (entry)
      back.onclick = (event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        nav.traverseTo(entry.key).finished.catch(() => location.assign(back.href));
      };
  }
}

export function searchOrigin(board) {
  return board.plan("transcript-origin", addresses());
}

const pending = readScope();
let upcoming;
let movement;

export const discovering = () => Boolean(movement);

export function cancelStep() {
  pending.abort();
  upcoming = null;
  movement?.();
}

export async function discover(request, signal) {
  const { rows } = await getJson(endpoints, request, signal);

  return rows[0] ?? {};
}

const follow = bindCommands({
  Preload({ tag, source, preload }, signal) {
    const media = document.createElement(tag);

    if (preload) media.preload = preload;
    else media.onload = () => rememberSize(media);
    signal.onabort = () => {
      media.removeAttribute("src");
      media.load?.();
    };

    media.src = source;
  },
  Reject({ message }) {
    upcoming = null;

    if (message) throw Error(message);
  },
  Assign: ({ path }) => location.assign(path),
  Navigate: ({ path, state, info }) => nav.navigate(path, { state, info }).committed,
});

function hold(lock) {
  const controls = document.querySelectorAll(lock.controls);
  const status = document.querySelector(lock.status);

  const note = document.createTextNode(lock.label);
  const timer = setTimeout(() => status.replaceChildren(note), lock.delay);

  function release() {
    if (movement !== release) return;
    movement = null;
    clearTimeout(timer);
    note.remove();

    for (const button of controls) button.disabled = false;
  }

  for (const button of controls) button.disabled = true;
  movement = release;

  return release;
}

async function step(board, id, random, intent) {
  const input = { id, random, intent, busy: discovering(), upcoming: upcoming?.ticket };
  const plan = board.plan("discovery-step", JSON.stringify(input), addresses());

  if (!plan) return;
  const { request, ticket, lock } = plan;

  let result = upcoming?.result;

  if (request) {
    cancelStep();
    result = discover(request, pending.start()).then(
      ({ id, kind, revision }) => ({ id, kind, revision }),
      () => null,
    );

    if (plan.retain) upcoming = { ticket, result };
  }

  const { signal } = pending;
  const release = lock && hold(lock);
  const href = location.href;

  try {
    const row = await result;

    if (signal.aborted) return;

    const reply = {
      ticket,
      intent,
      current: location.href === href,
      dialog: Boolean(document.querySelector("dialog[open]")),
      entry: nav?.currentEntry.key,
    };

    const command = board.plan("follow", JSON.stringify(reply), JSON.stringify(row));

    if (command) await follow(command, signal);
  } finally {
    release?.();
  }
}

export const warmNext = (board, id, random) => step(board, id, random, "Warm");
export const nextPost = (board, id, random) => step(board, id, random, "Advance");

const placesKey = "the-board:places";

function places() {
  try {
    // Don't let a corrupt cache exhaust the bridge's input budget.
    return sessionStorage.getItem(placesKey)?.slice(0, 100_000) ?? "[]";
  } catch {
    return "[]";
  }
}

// Traversals have no link click. Use the outgoing entry's existing key:
// replaceState during a navigate event would interrupt the traversal itself.
function placeKey() {
  return history.state?.place ?? nav?.currentEntry?.key;
}

export function savedPosition(board) {
  const key = placeKey();

  return key ? board.plan("saved-place", places(), key) : null;
}

const articles = (app) => [...app.querySelectorAll("article[data-post]")];

export function rememberPosition(board, app, pages, preferred) {
  const key = placeKey();

  const sample = {
    header: app.querySelector("nav")?.getBoundingClientRect().bottom ?? 0,
    viewport: innerHeight,
    cards: articles(app).map(readingBounds),
    preferred: preferred && readingBounds(preferred),
    reasons: app.querySelector("#match-reasons")?.checked,
    key: key || crypto.randomUUID(),
    known: Boolean(key),
    pages,
    y: scrollY,
  };

  const { state, stored, place } = board.plan("bookmark", JSON.stringify(sample), places());

  try {
    sessionStorage.setItem(placesKey, stored);

    if (state) history.replaceState({ ...history.state, ...state }, "");
  } catch {
    // Blocked storage still allows position preservation during refresh.
  }

  return place;
}

// A restoration spans two views. A reader interruption stops alignment but
// still activates the new page. Supersession retires the whole replay.
export function readingRestoration(app, announce) {
  let current;

  function cancel() {
    const previous = current;
    current = undefined;
    delete app.dataset.restoring;
    previous?.controller.abort();
  }

  function start(place, { interrupt, message, delay: wait, deadline }) {
    cancel();

    if (!place) return;
    const controller = new AbortController();
    const { signal } = controller;
    current = { controller, place };
    const abort = () => controller.abort();

    // Scrolling the stand-in moves the anchor itself until the first read.
    const interruptReplay = () => {
      if (!app.querySelector("main.returning")) abort();
    };

    for (const type of interrupt)
      window.addEventListener(type, interruptReplay, { signal, passive: true });
    void delay(deadline, signal).then(abort);
    void delay(wait, signal).then(() => {
      if (!signal.aborted && current?.place) announce(message);
    });
  }

  function captureReturn() {
    const card = app.querySelector("main.returning > article");

    if (card && current?.place) current.place.top = card.getBoundingClientRect().top;
  }

  // Only an obsolete read returns no result. Interrupted replay still binds
  // controls, but has no alignment to run after card handlers are installed.
  async function replay({ signal, stale, pages, append }) {
    const owner = current;
    const { controller, place } = owner;
    const { anchor, pages: saved } = place;
    const combined = AbortSignal.any([signal, controller.signal]);
    const reasons = app.querySelector("#match-reasons");

    if (reasons && place.reasons) reasons.checked = true;
    app.dataset.restoring = "";
    let placement, failure;

    try {
      for (;;) {
        const more = app.querySelector('[value="next"]');

        const sample = {
          saved,
          loaded: pages(),
          anchor,
          found: Boolean(cardAt(app, anchor)),
          cursor: more?.dataset.id ?? null,
          failed: Boolean(failure),
          obsolete: current !== owner || stale(),
          interrupted: controller.signal.aborted,
        };

        const step = browser.plan("mount-replay", JSON.stringify(sample));

        if (!step) return;

        if (!step.Append) {
          placement = step.Place;
          break;
        }

        try {
          if (!(await append(step.Append.cursor, combined))) return;
        } catch (error) {
          failure = { error, button: more };
        }
      }
    } finally {
      if (current === owner) {
        delete app.dataset.restoring;
        owner.place = null;

        if (!placement) controller.abort();
      }
    }

    if (!placement) return {};

    if (placement.retry) failure.button.textContent = placement.retry;

    return {
      error: placement.retry ? failure.error : undefined,
      align(refocus) {
        if (controller.signal.aborted) return;
        restorePosition(app, place, controller.signal);
        refocus?.();
        void delay(placement.correction, controller.signal).then(() => controller.abort());
      },
    };
  }

  return {
    start,
    cancel,
    captureReturn,
    replay,
    get pending() {
      return Boolean(current?.place);
    },
  };
}

function restorePosition(app, position, signal) {
  if (!position || signal.aborted) return;
  const cards = articles(app);

  const { Absolute, Track } = browser.plan(
    "reading-target",
    JSON.stringify(position),
    JSON.stringify(cards.map(cardPlace)),
  );

  if (Absolute) return scrollTo(Absolute);
  const anchor = cards[Track.index];

  function align() {
    if (!anchor.isConnected || signal.aborted) return;
    const { top, bottom } = readingBounds(anchor);
    const height = bottom - top;
    const sample = { top, height, viewport: innerHeight, saved: Track.saved };
    const offset = browser.plan("reading-delta", JSON.stringify(sample));

    if (offset) scrollBy(offset);
  }

  align();
  const observer = new ResizeObserver(align);
  observer.observe(app.querySelector("main"));

  for (const card of cards.slice(0, Track.index + 1)) observer.observe(card);
  signal.addEventListener("abort", () => observer.disconnect(), { once: true });
}
