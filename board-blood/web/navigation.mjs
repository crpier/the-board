import { bindCommands, getJson, readScope } from "../platform/effects.mjs";
import { cardAt, cardBounds, rememberSize } from "./motion.mjs";
import { browser } from "./runtime.mjs";

const nav = globalThis.navigation;
const endpoints = { next: "/api/next", random: "/api/random", search: "/api/search" };

// Snapshot the current address and at most profile → post → discovery.
// Blood checks every raw reference, including ambiguous aliases, before use.
export function addresses() {
  const chain = [];
  let url = new URL(location.href);

  while (url?.origin === location.origin && chain.length < 4) {
    const { pathname: path, search, searchParams } = url;
    chain.push({ path, search, params: [...searchParams] });
    const parent = searchParams.get("returnTo") ?? searchParams.get("from");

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

  for (const [i, href] of links.targets.entries()) if (href) anchors[i].setAttribute("href", href);

  if (back && links.back) {
    back.href = links.back.href;
    back.textContent = links.back.label;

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

// A warm read can be shared with a click while still in flight. Never
// reuse the row for rendering; the destination authorizes its own read.
function readStep(board, id, random, intent) {
  const step = board.plan("discovery-step", JSON.stringify({ id, random, intent }), addresses());

  if (!step) return;

  if (!step.request) return { ...upcoming, ...step };
  cancelStep();
  const signal = pending.start();

  const result = discover(step.request, signal).then(
    ({ id = "", kind, revision }) => ({ id, kind, revision }),
    () => null,
  );

  return { ...step, signal, result };
}

export async function warmNext(board, id, random) {
  upcoming = readStep(board, id, random, "Warm");
  const { signal, result } = upcoming;
  const row = await result;

  if (signal.aborted) return;

  if (!row) upcoming = null;
  const preview = board.plan("step-preview", id, JSON.stringify(row));

  if (!preview) return;
  const media = preview.video ? document.createElement("video") : new Image();

  if (preview.video) media.preload = "metadata";
  else media.onload = () => rememberSize(media);
  signal.onabort = () => {
    media.removeAttribute("src");
    media.load?.();
  };

  media.src = preview.source;
}

const follow = bindCommands({
  Reject({ message }) {
    upcoming = null;
    throw Error(message);
  },
  Assign: ({ path }) => location.assign(path),
  Navigate: ({ path, state, info }) => nav.navigate(path, { state, info }).committed,
});

export async function nextPost(board, id, random) {
  const Advance = { busy: discovering(), upcoming: upcoming?.ticket ?? null };
  const step = readStep(board, id, random, { Advance });

  if (!step) return;
  const { ticket, signal, result, lock } = step;
  const controls = document.querySelectorAll(lock.controls);
  const status = document.querySelector("#status");

  const timer = setTimeout(() => {
    status.textContent = lock.label;
  }, lock.delay);

  function release() {
    if (movement !== release) return;
    movement = null;
    clearTimeout(timer);

    for (const button of controls) button.disabled = false;

    if (status.textContent === lock.label) status.replaceChildren();
  }

  movement = release;

  for (const button of controls) button.disabled = true;

  try {
    const href = location.href;
    const row = await result;

    const reply = {
      ticket,
      candidate: row?.id ?? null,
      current: !signal.aborted && location.href === href,
      dialog: Boolean(document.querySelector("dialog[open]")),
      entry: nav?.currentEntry.key,
    };

    const command = board.plan("follow", JSON.stringify(reply));

    if (command) await follow(command);
  } finally {
    release();
  }
}

const placesKey = "the-board:places";

export function savedPosition(board) {
  const key = history.state?.place;

  if (!key) return null;

  try {
    return board.plan("saved-place", sessionStorage.getItem(placesKey) ?? "[]", key);
  } catch {
    return null;
  }
}

export function rememberPosition(board, app, pages, preferred) {
  const header = app.querySelector("nav")?.getBoundingClientRect().bottom ?? 0;
  const cards = [...app.querySelectorAll("article[data-post]")];

  if (preferred) cards.unshift(preferred);
  const key = history.state?.place ?? crypto.randomUUID();

  const place = board.plan(
    "reading-anchor",
    JSON.stringify({
      header,
      viewport: innerHeight,
      cards: cards.map(cardBounds),
      key,
      pages,
      y: scrollY,
    }),
  );

  try {
    sessionStorage.setItem(
      placesKey,
      board("places", sessionStorage.getItem(placesKey) ?? "[]", JSON.stringify(place)),
    );

    if (!history.state?.place) history.replaceState({ ...history.state, place: key }, "");
  } catch {
    // Blocked storage still allows position preservation during refresh.
  }

  return place;
}

// The list already reserves media space. Don't fetch and decode every image
// above the reader: one unrelated stalled response must not block Back.
export function restorePosition(app, position, signal) {
  if (!position || signal.aborted) return;

  const anchor = cardAt(app, position.anchor);

  if (!anchor) {
    scrollTo({ top: position.y, behavior: "instant" });

    return;
  }

  function align() {
    if (!anchor.isConnected || signal.aborted) return;
    const rect = anchor.getBoundingClientRect();

    const delta = browser.plan(
      "reading-delta",
      JSON.stringify({
        height: rect.height,
        viewport: innerHeight,
        saved: position.top,
        top: rect.top,
      }),
    );

    if (delta) scrollBy({ top: delta, behavior: "instant" });
  }

  align();
  // Correct late metadata, font or image sizing before paint. Observe cards
  // as well as main: opposite changes can leave the total height unchanged.
  const observer = new ResizeObserver(align);
  observer.observe(app.querySelector("main"));

  for (const card of app.querySelectorAll("article[data-post]")) {
    observer.observe(card);

    if (card === anchor) break;
  }

  signal.addEventListener("abort", () => observer.disconnect(), { once: true });
}
