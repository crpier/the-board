import { getJson, readScope } from "../platform/effects.mjs";
import { cardAt, cardBounds, rememberSize } from "./motion.mjs";
import { browser } from "./runtime.mjs";

const nav = globalThis.navigation;
const endpoints = { next: "/api/next", random: "/api/random", search: "/api/search" };

// Snapshot the current address and at most profile → post → discovery.
// Blood checks every raw reference, including ambiguous aliases, before use.
function addresses() {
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
  const reports = [...app.querySelectorAll("[data-login-report]")];
  const ids = reports.map((link) => link.dataset.loginReport);
  const links = board.plan("visit-links", addresses(), ...ids);
  const back = app.querySelector("#return");

  for (const [i, href] of links.reports.entries()) if (href) reports[i].href = href;

  if (back && links.back.href) {
    back.href = links.back.href;
    back.textContent = links.back.label;

    const entry = nav
      ?.entries()
      .slice(0, nav.currentEntry.index)
      .findLast((item) => item.url === back.href);

    if (entry)
      back.onclick = (event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        nav.traverseTo(entry.key).finished.catch(() => location.assign(back.href));
      };
  }

  if (!links.source) return;

  for (const a of app.querySelectorAll('main a[href^="/meme/"],main a[href^="/profile/"]')) {
    if (a === back) continue;
    // Appended links can still belong to an inert template document.
    const target = new URL(a.getAttribute("href"), location.href);
    target.searchParams.set("returnTo", links.source);
    a.setAttribute("href", target.pathname + target.search);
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

function planStep(board, input) {
  return board.plan("discovery-step", JSON.stringify(input), addresses());
}

async function discover(request, signal) {
  const { rows } = await getJson(endpoints, request, signal);

  return rows[0] ?? {};
}

function follow(board, ticket, row, current) {
  const dialog = Boolean(document.querySelector("dialog[open]"));

  return board.plan("follow", JSON.stringify(ticket), row?.id ?? "", !row, current, dialog);
}

export async function afterDeletion(board, id, random, signal) {
  const { request, ticket } = planStep(board, { id, random, removed: true });
  const row = request && (await discover(request, signal).catch(() => null));

  return follow(board, ticket, row, !signal.aborted).path;
}

// Keep one candidate in this document. The destination still makes a
// fresh authorized request, including after a viewer or visibility change.
export async function warmNext(board, id, random) {
  cancelStep();
  const signal = pending.start();
  const { ticket, request } = planStep(board, { id, random });
  const result = discover(request, signal);
  upcoming = { ticket, result };

  try {
    const row = await result;

    if (signal.aborted) return;
    const plan = board("preload", id, row.id ?? "", row.kind ?? "", row.revision ?? "");

    if (plan === "skip") return;
    const { video, source } = JSON.parse(plan);
    const media = video ? document.createElement("video") : new Image();

    if (video) media.preload = "metadata";
    else media.onload = () => rememberSize(media);
    signal.addEventListener(
      "abort",
      () => {
        media.removeAttribute("src");

        if (video) media.load();
      },
      { once: true },
    );
    media.src = source;
  } catch {
    if (!signal.aborted) upcoming = null;
  }
}

export async function nextPost(board, id, random) {
  const step = planStep(board, { id, random, busy: discovering(), upcoming: upcoming?.ticket });

  if (!step) return;
  const { ticket, request, controls: selector, label, delay } = step;
  const controls = [...document.querySelectorAll(selector)].filter((button) => !button.disabled);
  const status = document.querySelector("#status");

  const timer = setTimeout(() => {
    status.textContent = label;
  }, delay);

  function release() {
    if (movement !== release) return;
    movement = null;
    clearTimeout(timer);

    for (const button of controls) button.disabled = false;

    if (status.textContent === label) status.replaceChildren();
  }

  if (request) cancelStep();
  movement = release;

  for (const button of controls) button.disabled = true;

  try {
    const href = location.href;
    const signal = request ? pending.start() : pending.signal;
    const result = request ? discover(request, signal) : upcoming.result;
    const row = await result.catch(() => null);
    const plan = follow(board, ticket, row, !signal.aborted && location.href === href);

    if (plan.error) {
      upcoming = null;
      throw Error(plan.error);
    }

    if (!plan.path) return;

    if (!nav || !plan.step) return location.assign(plan.path);
    const state = { previousPost: nav.currentEntry.key };
    await nav.navigate(plan.path, { state, info: "detail-step" }).committed;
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
  const positions = JSON.stringify(cards.map(cardBounds));

  const place = board.plan("reading-anchor", header, innerHeight, positions, key, pages, scrollY);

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

    const delta = browser.plan("reading-delta", rect.height, innerHeight, position.top, rect.top);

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
