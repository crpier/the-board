import { cardAt, cardPlace, rememberSize } from "./motion.mjs";

const nav = globalThis.navigation;
const path = (url) => url.pathname + url.search;

function parents(url) {
  return [...url.searchParams.getAll("returnTo"), ...url.searchParams.getAll("from")];
}

function context(board, raw, level = "root") {
  if (board("return-path", raw) !== "local") return;
  const url = URL.parse(raw, location.origin);

  if (!url || url.origin !== location.origin) return;
  const rawHop = board("return-hop", url.pathname, level, ...[...url.searchParams].flat());

  if (rawHop === "invalid") return;
  const hop = JSON.parse(rawHop);

  if (hop.parent && !context(board, hop.parent, hop.level)) return;

  if (hop.clear) url.search = "";

  return { url, label: hop.label };
}

function parent(board) {
  const candidates = parents(new URL(location.href));

  if (candidates.length === 1) return context(board, candidates[0]);
}

export function attachTags(app, board) {
  for (const a of app.querySelectorAll("a[data-tag]")) {
    a.href = `/search?${new URLSearchParams({ q: board("tag-query", a.dataset.tag) })}`;
  }
}

export function attachNavigation(app, board) {
  const current = new URL(location.href);
  const origin = parent(board);
  const back = app.querySelector("#return");

  for (const link of app.querySelectorAll("[data-login-report]")) {
    const target = new URL(current);
    target.searchParams.set("report", link.dataset.loginReport);
    const destination = path(target);

    if (board("login-destination", destination) === destination) {
      link.href = `/login?${new URLSearchParams({ return: destination })}`;
    }
  }

  if (back && origin) {
    back.href = origin.url.href;
    back.textContent = origin.label;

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

  attachTags(app, board);

  const source = context(board, path(current)) ?? context(board, current.pathname);

  if (!source) return;

  for (const a of app.querySelectorAll('main a[href^="/meme/"],main a[href^="/profile/"]')) {
    if (a === back) continue;
    // Appended links can still belong to an inert template document.
    const target = new URL(a.getAttribute("href"), current);
    target.searchParams.set("returnTo", path(source.url));
    a.setAttribute("href", path(target));
  }
}

export function searchOrigin(board) {
  const origin = parent(board)?.url;

  const params = new URL(location.href).searchParams;

  return JSON.parse(
    board(
      "transcript-origin",
      origin?.pathname ?? "",
      origin?.searchParams.get("q") ?? "",
      String(params.has("from")),
      ...params.getAll("focus"),
    ),
  );
}

export async function afterDeletion(board, id, random, signal) {
  const current = new URL(location.href);
  const origin = parent(board)?.url;

  const replacement = (phase, candidate = "") =>
    board("replacement", String(random), phase, id, candidate);

  if (replacement("start") === "random") {
    try {
      const row = await discover(board, id, true, signal);
      const pathToPost = replacement("finish", row?.id);

      if (pathToPost !== "origin") {
        const destination = new URL(pathToPost, current);

        if (origin) destination.searchParams.set("returnTo", path(origin));

        return destination;
      }
    } catch {
      // The removal already committed; return to discovery on read failure.
    }
  }

  return origin || "/";
}

let pending;
let upcoming;
let movement;

export const discovering = () => Boolean(movement);

export function cancelStep() {
  pending?.abort();
  upcoming = null;
  movement?.();
}

async function discover(board, id, random, signal) {
  const origin = parent(board)?.url;

  const { endpoint, params, timeout } = JSON.parse(
    board(
      "continuation",
      origin?.pathname || "",
      String(random),
      origin?.searchParams.get("q") || "",
      origin?.searchParams.get("type") || "",
      id,
    ),
  );

  const response = await fetch(`/api/${endpoint}?${new URLSearchParams(params)}`, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]),
  });

  if (!response.ok) throw Error(String(response.status));
  const { rows } = await response.json();

  return rows[0];
}

// Keep one candidate in this document. The destination still makes a
// fresh authorized request, including after a viewer or visibility change.
export function warmNext(board, id, random) {
  cancelStep();
  pending = new AbortController();
  const { signal } = pending;
  const result = discover(board, id, random, signal);
  upcoming = { id, random, result };
  result
    .then((row) => {
      if (!row || signal.aborted) return;
      const plan = board("preload", id, row.id ?? "", row.kind ?? "", String(row.revision ?? ""));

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
    })
    .catch(() => {
      if (!signal.aborted) upcoming = null;
    });
}

export async function nextPost(board, id, random) {
  const start = board(
    "discovery-start",
    String(discovering()),
    id,
    String(random),
    upcoming?.id ?? "",
    String(upcoming?.random),
  );

  if (start === "ignore") return;

  const controls = [
    ...document.querySelectorAll(
      '.arrows button,.post-actions [value="continue"],.post-actions [value="back"]',
    ),
  ].filter((button) => !button.disabled);

  const status = document.querySelector("#status");
  const label = "Loading next meme…";

  const timer = setTimeout(() => {
    if (movement === release) status.textContent = label;
  }, 160);

  function release() {
    if (movement !== release) return;
    movement = null;
    clearTimeout(timer);

    for (const button of controls) button.disabled = false;

    if (status.textContent === label) status.replaceChildren();
  }

  if (start === "read") {
    cancelStep();
    pending = new AbortController();
  }

  movement = release;

  for (const button of controls) button.disabled = true;

  try {
    await follow(board, id, random, pending.signal);
  } finally {
    release();
  }
}

async function follow(board, id, random, signal) {
  const current = new URL(location.href);
  const origin = parent(board)?.url;
  const source = context(board, path(current)) ?? context(board, current.pathname);
  let row;
  let outcome = "ok";

  try {
    row = await (upcoming?.result ?? discover(board, id, random, signal));
  } catch {
    outcome = "failed";
  }

  const plan = JSON.parse(
    board(
      "follow",
      id,
      row?.id ?? "",
      String(random),
      source ? path(source.url) : "",
      origin ? path(origin) : "",
      outcome,
      String(!signal.aborted && location.href === current.href),
      String(Boolean(document.querySelector("dialog[open]"))),
    ),
  );

  if (plan.error) {
    upcoming = null;
    throw Error(plan.error);
  }

  if (!plan.path) return;
  const destination = new URL(plan.path, current);

  if (plan.origin) destination.searchParams.set("returnTo", plan.origin);

  if (!nav || !plan.step) return location.assign(destination);
  const state = { previousPost: nav.currentEntry.key };
  await nav.navigate(destination.href, { state, info: "detail-step" }).committed;
}

const placesKey = "the-board:places";

export function savedPosition(board) {
  const key = history.state?.place;

  if (!key) return null;

  try {
    return JSON.parse(board("saved-place", sessionStorage.getItem(placesKey) ?? "[]", key));
  } catch {
    return null;
  }
}

export function rememberPosition(board, app, pages, preferred) {
  const header = Math.max(0, app.querySelector("nav")?.getBoundingClientRect().bottom ?? 0);

  const visible = (card) => {
    const rect = card.getBoundingClientRect();

    return rect.bottom > header && rect.top < innerHeight && rect.height > 0;
  };

  const anchor =
    preferred && visible(preferred)
      ? preferred
      : [...app.querySelectorAll("article[data-post]")].find(visible);

  const key = history.state?.place ?? crypto.randomUUID();

  const place = {
    key,
    pages,
    y: scrollY,
    anchor: cardPlace(anchor) ?? "",
    top: anchor?.getBoundingClientRect().top ?? 0,
  };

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
    const inset = Math.max(1 - rect.height, Math.min(innerHeight - 1, position.top));
    const delta = rect.top - inset;

    if (Math.abs(delta) > 0.5) scrollBy({ top: delta, behavior: "instant" });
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
