import { postForm, readScope, runEffects } from "../platform/effects.mjs";
import { beginAccountWrite, prepareSettings, reviewLanding, showSettings } from "./account.mjs";
import { bridge } from "./bridge.mjs";
import { confirmed } from "./editor-session.mjs";
import { browse, copyMedia, confirmAction, closeConfirmations } from "./interactions.mjs";
import {
  reflow,
  sharedMedia,
  arrive,
  focusDestination,
  cardAt,
  cardPlace,
  pendingVisit,
  templateActions,
  sizeCards,
  rememberSize,
} from "./motion.mjs";
import {
  afterDeletion,
  cancelStep,
  discovering,
  attachNavigation,
  nextPost,
  warmNext,
  rememberPosition,
  savedPosition,
  restorePosition,
  searchOrigin,
} from "./navigation.mjs";
import { initializeRuntime } from "./runtime.mjs";
import { attachSuggestions } from "./suggestions.mjs";

const app = document.querySelector("#app");
const status = document.querySelector("#status");

function loading(placeholder) {
  if (placeholder) {
    status.replaceChildren();
    app.innerHTML = placeholder;

    return;
  }

  app.replaceChildren();
  status.textContent = "Loading The Board…";

  if (location.pathname !== "/") return;
  app.append(document.querySelector("#feed-loading").content.cloneNode(true));
  status.textContent = "Loading latest memes…";
}

function retryPage(retryLoad = () => location.reload()) {
  app.replaceChildren();
  const retry = document.createElement("button");
  retry.textContent = "Retry loading page";
  retry.onclick = () => {
    if (retry.ariaBusy === "true") return;
    retry.ariaBusy = "true";
    retry.textContent = "Retrying…";
    retryLoad();
  };

  const recovery = document.querySelector("#load-error").content.cloneNode(true);
  recovery.querySelector("a").before(retry);

  if (location.pathname === "/") recovery.querySelector("a").remove();
  status.replaceChildren(recovery);
  retry.focus({ preventScroll: true });
}

loading();

const board = await WebAssembly.compileStreaming(fetch("/board.wasm"))
  .then(bridge)
  .catch((error) => {
    retryPage();
    throw error;
  });

initializeRuntime(board);

function describe(url) {
  return board.plan(
    "page",
    url.pathname,
    ...["tab", "q", "type", "exclude"].map((key) => url.searchParams.get(key) || ""),
    ...["mode", "random"].flatMap((key) =>
      url.searchParams.getAll(key).flatMap((value) => [key, value]),
    ),
  );
}

function currentPage() {
  const current = new URL(location.href);
  const page = describe(current);

  if (page.clear.some((key) => current.searchParams.has(key))) {
    for (const key of page.clear) current.searchParams.delete(key);
    history.replaceState(history.state, "", current);
  }

  return { url: current, page };
}

let { url, page } = currentPage();

if (page.loading) loading(page.loading);

let route = page.route;
let { id, q, stream: discovery } = page;

// Only Blood constructs application snapshots. Browser resources stay here
// so that events never serialize DOM nodes, files, or response bodies.
let state;

function dispatch(event, value = "", extra = "", visit = state?.visit ?? 0) {
  const next = board.plan("app", event, JSON.stringify(state) ?? "", visit, value, extra);

  state = next.state;

  return next.effect;
}

dispatch("init");

templateActions(app);

function reconcile(viewer, admin, source = "secondary") {
  const effect = board("session", state.account, state.role, viewer, admin, source);

  if (effect === "reset") clearEditors();

  if (effect === "keep" || effect === "ignore" || source === "mount") return effect;
  document.querySelector("#crop")?.close();
  void navigate().catch(showError);

  return effect;
}

let creator;
let creatorModule;
let uploadEngine;

let cursor = url.searchParams.get("cursor") || "";
const queues = new Map();
let activeQueue;
let composition;
let browsing;
let closeSuggestions;
const reading = readScope();
let clipboard = new AbortController();
let tails = [];

let position =
  discovery && performance.getEntriesByType("navigation")[0]?.type === "back_forward"
    ? savedPosition(board)
    : null;

let restore = new AbortController();
let snapshot;
let journey = new AbortController();
const routeBusy = () => state.busy;

{
  history.scrollRestoration = "manual";
  window.addEventListener("pagehide", () => {
    dismissUndo();
    closeConfirmations();
    creator?.suspend();
    journey.abort();
    restore.abort();
    browsing?.release();
    browsing = null;
    cancelStep();
    clipboard.abort();
    closeSuggestions?.();
    reading.abort();

    if (discovery && state.loaded && !position) rememberPosition(board, app, state.pages);
  });
  window.addEventListener("pageshow", (event) => {
    if (!event.persisted) return;
    journey = new AbortController();

    if (!discovery) return location.reload();
    position = savedPosition(board);

    if (position) beginRestore();
    load().catch(showError);
  });
}

function clearEditors() {
  dismissUndo();
  creator?.dispose();
  creator = null;
  composition = null;

  for (const queue of queues.values()) queue.dispose();
  queues.clear();
  uploadEngine = null;
  activeQueue = null;
}

async function navigate(initial = [], direction = 0, published) {
  closeConfirmations();
  creator?.suspend();
  journey.abort();
  journey = new AbortController();
  clipboard.abort();
  reading.abort();
  dispatch("navigate");
  const { visit } = state;
  let finish;

  try {
    browsing?.release();
    closeSuggestions?.();
    browsing = null;
    restore.abort();
    delete app.dataset.restoring;
    snapshot = null;
    activeQueue = null;
    ({ url, page } = currentPage());

    const previousHeight = app.querySelector("article:has(>h1)")?.offsetHeight;
    const shared = sharedMedia(app, page);

    if (app.querySelector("main") && direction) {
      status.replaceChildren();
      finish = pendingVisit(app, page.loading, journey.signal, shared, page.random ? 0 : direction);
    } else if (!status.querySelector("button[aria-busy=true]")) loading(page.loading);
    route = page.route;
    ({ id, q, stream: discovery } = page);
    cursor = url.searchParams.get("cursor") || "";
    position = discovery ? savedPosition(board) : null;

    const returning = Boolean(position);

    if (returning) beginRestore();
    else if (!finish) scrollTo(0, 0);
    await load(initial, false, published);

    if (visit === state.visit && state.loaded) {
      focusDestination(app);

      if (!returning) arrive(app, page.random ? 0 : direction, shared, previousHeight);
    }
  } finally {
    finish?.();
    dispatch("mounted", "", "", visit);
  }
}

// Keep File and ImageBitmap references inside this document only. Each
// destination gets a fresh authorized read before reattaching an editor.
globalThis.navigation?.addEventListener("navigate", (event) => {
  if (event.defaultPrevented || event.downloadRequest != null) return;
  const target = new URL(event.destination.url);
  const local = target.origin === location.origin;

  const mode = board(
    "navigation",
    JSON.stringify({
      same_document: event.destination.sameDocument,
      kind: event.navigationType,
      interceptable: event.canIntercept,
      hash: event.hashChange,
      download: event.downloadRequest != null,
      local,
      known: local && describe(target).route !== "missing",
      busy: Boolean(state.writes || activeQueue?.busy()),
      cancelable: event.cancelable,
    }),
  );

  if (mode === "cancel") event.preventDefault();

  if (mode === "intercept") {
    const back =
      event.destination.index >= 0 && event.destination.index < navigation.currentEntry.index;

    event.intercept({
      scroll: "manual",
      focusReset: "manual",
      handler: () => navigate([], back ? -1 : 1).catch(showError),
    });
  }
});

app.addEventListener(
  "click",
  (event) => {
    const link = event.target.closest("a[href]");

    if (link?.hasAttribute("data-opener"))
      history.replaceState({ ...history.state, returnToLink: true }, "");

    if (discovery && link && !position && state.loaded) {
      const card = link.closest("article[data-post]");
      rememberPosition(board, app, state.pages, card);
      const opener = cardPlace(card);
      history.replaceState({ ...history.state, opener }, "");
    }
  },
  { capture: true },
);

function beginRestore() {
  restore.abort();
  restore = new AbortController();
  const control = restore;

  const delayed = setTimeout(() => {
    if (position && !control.signal.aborted && !status.querySelector("button"))
      status.textContent = "Restoring your place…";
  }, 180);

  control.signal.addEventListener("abort", () => clearTimeout(delayed), { once: true });

  for (const type of ["wheel", "touchstart", "keydown", "pointerdown"])
    window.addEventListener(type, () => control.abort(), { signal: control.signal, passive: true });
  setTimeout(() => control.abort(), page.restore_ms);
}

if (position) beginRestore();

function readSignal(signal) {
  return AbortSignal.any([signal, AbortSignal.timeout(page.read_ms)]);
}

async function fetchPage(after, signal) {
  const params = new URLSearchParams({ q, id, cursor: after });
  const response = await fetch(`/api/${route}?${params}`, { signal: readSignal(signal) });

  if (!response.ok) throw Error("Couldn’t load more posts.");
  const { viewer, admin, rows } = await response.json();
  signal.throwIfAborted();

  if (reconcile(viewer, admin) !== "keep") throw Error("Viewer changed.");

  return rows;
}

function appendRows(rows, mounted) {
  const container = document.createElement("template");
  container.innerHTML = board(
    "view",
    route,
    state.account,
    state.role,
    JSON.stringify(rows),
    q,
    "[]",
  );
  const more = app.querySelector('[value="next"]').form;
  const cards = container.content.querySelectorAll("main article");

  const entries = container.content.querySelectorAll(
    "main > :is(article,.comparison,[data-page-action])",
  );

  const next = container.content.querySelector('[value="next"]')?.form;

  if (mounted) attachNavigation(container.content, board);
  sizeCards(container.content);
  more.replaceWith(...entries, ...(next ? [next] : []));
  mounted?.append(cards);
  dispatch("append");
  tails.push(rows);
}

async function appendPage(after, signal, mounted) {
  const version = state.generation;
  const rows = await fetchPage(after, signal);

  if (version !== state.generation) return false;
  appendRows(rows, mounted);

  return true;
}

function activity() {
  return JSON.stringify({
    visible: !document.hidden,
    refresh: page.refresh || Boolean(app.querySelector("[data-poll-ms]")),
    retained: Boolean(creator || queues.size),
    transferring: Boolean(activeQueue?.busy()),
    navigating: discovering() || app.hasAttribute("data-restoring"),
    interacting: Boolean(
      document.querySelector(
        "dialog[open],details[open],:popover-open,input:focus,textarea:focus,select:focus",
      ),
    ),
    playing: [...app.querySelectorAll("video")].some((video) => !video.paused),
    typing: app.querySelector("nav input")?.value !== q,
  });
}

async function load(initial = [], background = false, published) {
  const signal = reading.start();
  const effect = dispatch("read");
  const { visit, generation, pages } = state;
  const ticket = `${visit}:${generation}:${pages}`;
  const search = new URLSearchParams({ id, q, cursor });

  const assets =
    page.adapter && !(page.adapter === "creator" && composition)
      ? editorAssets(page.adapter, signal)
      : null;

  // Redirects, cancellation and errors can skip the editor await entirely.
  assets?.catch(() => {});
  let response, payload, session;
  const refreshed = [];

  const handlers = {
    request: () => fetch(`/api/${route}?${search}`, { signal: readSignal(signal) }),
    render: () => response.json(),
    more: (step) => fetchPage(step.cursor, signal),
    mount: () =>
      mountPage({
        initial,
        background,
        signal,
        version: generation,
        published,
        payload,
        refreshed,
        assets,
      }),
    missing: recoveryPage,
    signin: recoveryPage,
    "invalid-search": () => response.json(),
    correction: ({ reason }) => recoveryPage({ effect: "invalid-search", reason }),
    error() {
      throw Error("Page unavailable.");
    },
  };

  function advance(step, outcome, result) {
    if (outcome === "error") throw result;

    switch (step.effect) {
      case "request": {
        response = result;

        const next = background
          ? dispatch("background-response", response.status, activity(), visit)
          : dispatch("response", response.status, route, visit);

        return { effect: next === "ignore" ? "" : next };
      }

      case "invalid-search":
        reconcile(result.viewer, result.admin, "mount");
        dispatch("viewer", result.viewer, result.admin, visit);

        return { effect: "correction", reason: result.error };
      case "render":
        payload = result;
        session = reconcile(payload.viewer, payload.admin, background ? "secondary" : "mount");

        if (session === "reset") initial = [];

        if (!background) return { effect: "mount" };
        break;
      case "more":
        refreshed.push(result);
        break;
      default:
        return { effect: "" };
    }

    const rows = refreshed.at(-1) ?? payload.rows;

    return board.plan(
      "page-series",
      JSON.stringify(state),
      ticket,
      session,
      refreshed.length + 1,
      activity(),
      ...rows.map((row) => row.id),
    );
  }

  try {
    await runEffects({ effect }, handlers, advance, signal);
  } catch (error) {
    if (signal.aborted) return;
    const effect = dispatch("read-error", generation, background, visit);

    if (effect === "retry") return retryPage(() => void navigate(initial).catch(showError));

    if (effect === "report") throw error;
  }
}

// Start static editor downloads alongside the page read. Never mount an editor
// before the response confirms the viewer and the visit is still current.
async function editorAssets(adapter, signal) {
  const [host, module] = await Promise.all([
    adapter === "uploads" ? import("./uploads.mjs") : import("./creator.mjs"),
    creatorModule ??
      WebAssembly.compileStreaming(fetch("/creator.wasm", { signal: readSignal(signal) })),
  ]);

  return { host, module };
}

function recoveryPage({ effect, reason = "" }) {
  const recovery = board.plan(
    "recovery-page",
    effect,
    route,
    location.pathname + location.search,
    state.account,
    state.role,
    q,
    reason,
  );

  browsing?.release();
  closeSuggestions?.();
  clipboard.abort();
  restore.abort();
  delete app.dataset.restoring;
  snapshot = null;

  if (recovery.reset) clearEditors();

  if (!recovery.browse) document.querySelector("#crop")?.close();
  app.innerHTML = recovery.html;

  if (recovery.login) {
    for (const login of app.querySelectorAll('a[href="/login"]'))
      login.search = new URLSearchParams({ return: recovery.login });
  }

  if (recovery.browse) {
    browsing = browse(app, board, route, routeBusy);
    closeSuggestions = attachSuggestions(app, board);
  }

  status.replaceChildren();

  if (recovery.focus) app.querySelector(recovery.focus).focus({ preventScroll: !recovery.browse });
  document.title = recovery.title || app.querySelector("h1").textContent;
}

async function mountPage({
  initial,
  background,
  signal,
  version,
  published,
  payload,
  refreshed,
  assets,
}) {
  const { viewer, admin, rows, people = [] } = payload;
  const value = JSON.stringify(payload);
  let refocus;

  if (background) {
    if (snapshot === value && JSON.stringify(tails) === JSON.stringify(refreshed)) return;
    refocus = browsing?.rememberFocus();
    position = rememberPosition(
      board,
      app,
      state.pages,
      document.activeElement.closest("article[data-post]"),
    );
    beginRestore();
  }

  // Resolve both assets before marking this visit loaded. A failed
  // download then uses the same retry path as a failed page read.
  let host;

  if (assets) {
    const { host: adapter, module } = await assets;

    if (signal.aborted || version !== state.generation) return;
    creatorModule = module;
    await adapter.prepareFont?.(readSignal(signal));

    if (signal.aborted || version !== state.generation) return;
    host = adapter;
  }

  const settings =
    route === "settings" ? await prepareSettings(rows[0]?.name ?? "", readSignal(signal)) : null;

  if (signal.aborted || version !== state.generation) {
    settings?.close();

    return;
  }

  snapshot = value;
  clipboard.abort();
  clipboard = new AbortController();
  tails = [];
  dispatch("render", viewer, admin);

  if (route === "random" && rows.length) {
    location.replace(board("random-destination", rows[0].id));

    return;
  }

  browsing?.release();
  closeSuggestions?.();
  const retrying = status.querySelector("button[aria-busy=true]");
  const followingReceipt = document.activeElement?.closest(".upload-stage");

  const markup = board(
    "view",
    route,
    viewer,
    admin,
    JSON.stringify(rows),
    q,
    route === "meme" ? searchOrigin(board) : JSON.stringify(people),
  );

  if (retrying) {
    const template = document.createElement("template");
    template.innerHTML = markup;
    const first = template.content.querySelector("article[data-kind=image] img");

    if (first) {
      const image = new Image();
      image.src = first.src;
      await Promise.race([
        image.decode().catch(() => {}),
        new Promise((resolve) => setTimeout(resolve, 85)),
      ]);

      if (signal.aborted || version !== state.generation) return;
      rememberSize(image);
    }
  }

  app.innerHTML = markup;

  if (settings) showSettings(settings);

  if (followingReceipt)
    app.querySelector(".upload-stage :is(a,button)")?.focus({ preventScroll: true });

  // Only the initiating creator visit can supply this hint. The authorized
  // response still supplies the media; no preview pixels cross the handoff.
  const aspect =
    published && published.owner === viewer && published.id === id && route === "meme"
      ? published.aspect
      : undefined;

  sizeCards(app, aspect);

  if (app.hasAttribute("aria-busy") && !position) scrollTo(0, 0);
  const restoring = restore;
  let restoreError;
  let placeReader;

  for (const rows of refreshed) appendRows(rows);

  if (position) {
    app.dataset.restoring = "";

    try {
      while (!restoring.signal.aborted) {
        const more = app.querySelector('[value="next"]');

        if (!more) break;

        const found = Boolean(cardAt(app, position.anchor));

        if (board("restore-step", position.pages, state.pages, position.anchor, found) !== "append")
          break;

        try {
          if (!(await appendPage(more.dataset.id, AbortSignal.any([signal, restoring.signal]))))
            return;
        } catch (error) {
          if (signal.aborted) return;

          if (!restoring.signal.aborted) {
            more.textContent = "Retry loading posts";
            restoreError = error;
          }

          break;
        }
      }

      placeReader = position;

      if (signal.aborted) return;
    } finally {
      if (restoring === restore) {
        delete app.dataset.restoring;
        position = null;

        if (!placeReader) restoring.abort();
      }
    }
  }

  if (restoreError) showError(restoreError);
  else status.replaceChildren();
  const intents = url.searchParams.getAll("report");
  let intent = "ignore";

  if (intents.length) {
    intent = board(
      "report-intent",
      route,
      id,
      viewer,
      JSON.stringify(intents),
      discovery && Boolean(app.querySelector('[value="next"]')),
    );
    url.searchParams.delete("report");
    history.replaceState(history.state, "", url);
  }

  attachNavigation(app, board);
  browsing = browse(app, board, route, routeBusy);

  if (placeReader) {
    restorePosition(app, placeReader, restoring.signal);

    if (!restoring.signal.aborted) refocus?.();
    setTimeout(() => restoring.abort(), page.correction_ms);
  }

  if (intent !== "ignore") {
    const { target, fallback } = JSON.parse(intent);

    const card = [...app.querySelectorAll("article[data-post]")].find(
      (node) => node.dataset.post === target,
    );

    const report = card?.querySelector("[data-report]");

    if (report) {
      card.scrollIntoView({ block: "center" });
      const commands = report.closest(".commands");

      if (commands?.popover) commands.showPopover();
      report.open = true;
      report.querySelector("select").focus();
    } else if (!card && fallback) {
      const link = document.createElement("a");
      link.href = fallback;
      link.textContent = "Open post to report";
      status.replaceChildren(link);
    }
  }

  closeSuggestions = attachSuggestions(app, board);

  if (route === "meme" && rows.length) {
    if (page.random) app.querySelector("#return").after(" · Random");
    warmNext(board, id, page.random);
  }

  const poll = app.querySelector("[data-poll-ms]");

  if (poll) {
    const timer = setInterval(() => {
      if (poll.isConnected) void refresh();
      else clearInterval(timer);
    }, Number(poll.dataset.pollMs));

    journey.signal.addEventListener("abort", () => clearInterval(timer), { once: true });
  }

  document.title = app.querySelector("h1")?.textContent || "The Board";

  if (route === "create") {
    if (composition) {
      app.querySelector("#creator").replaceWith(composition);
      void creator.loadTemplate();

      return;
    }

    if (version !== state.generation) return;
    creator = host.setupCanvas(creatorModule, board);
    composition = app.querySelector("#creator");
  }

  if (route === "upload") {
    if (version !== state.generation) return;

    const selection = uploadSelection();
    const { key } = selection;

    activeQueue = queues.get(key);

    if (activeQueue) {
      app.querySelector("main").replaceWith(activeQueue.main);
      void activeQueue.resume(initial);

      return;
    }

    uploadEngine ??= bridge(creatorModule);

    activeQueue = host.uploads(
      uploadEngine,
      viewer,
      selection,
      (fields, progress) => write("publish", "", fields, { progress, owner: viewer }),
      initial,
      payload.draftScope,
    );

    queues.set(key, activeQueue);
  }
}

// Only these application operations can receive a multipart body.
const mutations = Object.fromEntries(
  [
    "publish",
    "template",
    "resume-meme",
    "resume-template",
    "crop-upload",
    "crop",
    "edit",
    "correct",
    "promote",
    "demote",
    "remove",
    "dismiss",
    "report-hide",
    "report-remove",
    "report-discard",
    "reindex",
    "discard",
    "restore",
    "flag",
    "hide",
    "delete",
    "undo",
    "rename",
    "report",
    "retry-optimization",
    "logout",
  ].map((action) => [action, `/api/${action}`]),
);

async function write(action, id, fields, { progress, signal, owner = state.account } = {}) {
  const plan = board.plan("mutation", action, id, owner, Boolean(progress));

  const { response, value } = await postForm(mutations, plan, fields, { signal, progress }).catch(
    (error) => {
      if (!progress || signal?.aborted) throw error;
      throw Error(board("transfer-error", ""), { cause: error });
    },
  );

  if (!response.ok) {
    const error = board(
      "write-error",
      action,
      response.status,
      Boolean(response.headers.get("content-type")?.includes("json")),
    );

    throw Object.assign(Error(error === "message" ? (await response.json()).error : error), {
      status: response.status,
      upload: response.headers.get("X-Board-Upload"),
    });
  }

  return value;
}

// One account-scoped slot survives internal navigation and status updates.
let undoTimer;

function dismissUndo() {
  clearTimeout(undoTimer);
  document.querySelector("#undo-notice")?.remove();
}

function offerUndo({ notice, duration, undo }, id) {
  dismissUndo();
  const owner = state.account;
  const toast = document.createElement("div");
  toast.id = "undo-notice";
  toast.role = "status";
  toast.innerHTML = notice;
  const [restoreButton, dismiss] = toast.querySelectorAll("button");

  function closeNotice() {
    const owned = toast.contains(document.activeElement);
    clearTimeout(undoTimer);
    countdown.remove();

    if (owned) {
      document.activeElement.blur();
      focusDestination(app);
    }

    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return toast.remove();
    toast.inert = true;
    toast.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: 110,
      easing: "ease-out",
    }).onfinish = () => toast.remove();
  }

  const countdown = document.createElement("i");
  countdown.ariaHidden = "true";

  let clock, progress;

  function updateDeadline(event, value = false) {
    const running = clock?.running;
    clock = board.plan(
      "notice",
      event,
      clock ? JSON.stringify(clock) : String(duration),
      Math.floor(performance.now()),
      value,
    );

    if (!countdown.isConnected || (running === clock.running && event !== "retry")) return;
    clearTimeout(undoTimer);

    if (!clock.running) return progress?.pause();
    progress?.play();
    undoTimer = setTimeout(closeNotice, clock.remaining);
  }

  // Touch has no hover. A press begun before expiry must survive until
  // the button receives its click, even when Undo already has focus.
  toast.onpointerdown = (event) => {
    if (!event.isPrimary || event.button !== 0) return;
    updateDeadline("press");
    const controller = new AbortController();

    const release = (end) => {
      if (end.type !== "blur" && end.pointerId !== event.pointerId) return;
      controller.abort();
      updateDeadline("release");
    };

    for (const type of ["pointerup", "pointercancel", "blur"])
      window.addEventListener(type, release, { signal: controller.signal });
  };

  toast.onpointerenter = (event) => {
    if (event.pointerType === "mouse") updateDeadline("enter");
  };

  toast.onpointerleave = () => updateDeadline("leave");
  toast.addEventListener("focusout", (event) =>
    updateDeadline("blur", toast.contains(event.relatedTarget)),
  );

  function startDeadline() {
    toast.append(countdown);

    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
      progress = countdown.animate([{ scale: "1 1" }, { scale: "0 1" }], {
        duration,
        fill: "forwards",
      });
      progress.pause();
    }

    if (clock) updateDeadline("retry", duration);
    else
      updateDeadline("start", Boolean(document.querySelector("dialog[data-confirmation][open]")));
  }

  dismiss.onclick = closeNotice;
  restoreButton.onkeydown = (event) => {
    if (event.key === "Enter" && (event.repeat || event.isComposing)) event.preventDefault();
  };

  restoreButton.onclick = async () => {
    if (dispatch("restore-start", owner, Boolean(activeQueue?.busy())) === "ignore") return;
    clearTimeout(undoTimer);
    progress?.cancel();
    countdown.remove();
    restoreButton.ariaDisabled = "true";
    toast.querySelector("span").textContent = "Restoring…";
    const { visit } = state;

    try {
      await mutate(undo, id, new FormData());

      if (toast.isConnected) {
        const owned =
          toast.contains(document.activeElement) || document.activeElement === document.body;

        dismissUndo();

        if (owned) {
          const destination =
            app.querySelector(`article[data-post="${CSS.escape(id)}"] :is(h2,h3) a`) ||
            app.querySelector(".review-report a,.review-empty");

          if (destination) {
            if (!destination.matches("a")) destination.tabIndex = -1;
            destination.focus({ preventScroll: true });
          }
        }
      }
    } catch (error) {
      if (!toast.isConnected) return;
      restoreButton.ariaDisabled = "false";
      toast.querySelector("span").textContent = error.message;
      startDeadline();
    } finally {
      dispatch("written", "", "", visit);
    }
  };

  document.body.append(toast);

  if (document.activeElement === document.body) restoreButton.focus({ preventScroll: true });
  startDeadline();
  toast.addEventListener("focusin", (event) =>
    updateDeadline("focus", event.target === restoreButton),
  );
}

async function mutate(action, id, fields) {
  const source = location.href;
  const owner = state.account;
  const { signal } = journey;
  const request = write(action, id, fields);
  const deadline = Number(board("editor-deadline", "write"));

  const result = await confirmed(request, deadline).catch((error) => {
    if (error.name !== "TimeoutError" && error.name !== "SyntaxError") throw error;

    return null;
  });

  const plan = board("complete", action, route, id, JSON.stringify(result));

  if (!plan.startsWith("{")) throw Error(plan);

  const completion = JSON.parse(plan);
  const { effect, message } = completion;

  if (signal.aborted || location.href !== source) return;

  if (effect === "notify") {
    announce(message);

    return;
  }

  if (effect === "reported") {
    const receipt = document.createElement("template");
    receipt.innerHTML = completion.notice;

    for (const card of app.querySelectorAll("article[data-post],article[data-template]")) {
      if ((card.dataset.post ?? card.dataset.template) !== id) continue;
      const note = receipt.content.firstElementChild.cloneNode(true);
      const form = card.querySelector("[data-report]");
      const menu = form?.closest(":popover-open");
      const focused = form?.contains(document.activeElement);
      menu?.hidePopover();
      form?.remove();
      const actions = card.querySelector(".post-actions");
      const trigger = actions?.querySelector(".overflow");

      if (trigger) {
        note.tabIndex = -1;
        trigger.before(note);
        const commands = actions.querySelector(".commands");

        if (!commands.querySelector("button, a")) {
          commands.remove();
          trigger.remove();

          if (focused) note.focus({ preventScroll: true });
          continue;
        }
      } else card.append(note);

      const template = card.querySelector(".template-trigger");

      if (template && !card.querySelector('[value="discard"]')) {
        template.remove();
        card.querySelector(".template-menu").remove();
      }

      if (focused)
        (
          card.querySelector(".overflow, .template-trigger") ?? card.querySelector(":scope > a")
        )?.focus({ preventScroll: true });
    }

    return;
  }

  if (effect.startsWith("/")) {
    history.pushState({}, "", effect);

    return navigate();
  }

  if (effect === "logout") {
    clearEditors();
    // The form still holds its write lock. A normal local navigation would
    // be canceled; replace this entry and reload with a fresh guest heap.
    history.replaceState(null, "", "/");
    loading();

    return location.reload();
  }

  let destinationSignal = signal;

  if (effect === "leave") {
    const destination = await afterDeletion(board, id, page.random, signal);

    if (signal.aborted || location.href !== source) return;
    history.replaceState(null, "", destination);
    const mounted = navigate();
    destinationSignal = journey.signal;
    await mounted;
  } else {
    if (discovery && state.pages > 1) {
      position = rememberPosition(board, app, state.pages);
      beginRestore();
    }

    const settle = completion.reflow && reflow(app);
    await load();

    if (!destinationSignal.aborted && settle) settle();
  }

  if (destinationSignal.aborted) return;
  const feedback = dispatch("feedback", owner, action);

  if (feedback === "ignore") return;

  if (completion.undo) offerUndo(completion, id);
  else if (message) announce(message);
}

// Brief feedback belongs to the action that produced it. Never clear a newer
// message, even if a subsequent operation produced the same string.
let transient;

function announce(message) {
  const text = document.createTextNode(message);
  transient = text;
  status.replaceChildren(text);
  setTimeout(() => text.remove(), 4200);
}

function showError(error) {
  status.textContent = error.message;
}

app.addEventListener("submit", (event) => {
  const { signal } = journey;
  submit(event).catch((error) => {
    if (!signal.aborted) showError(error);
  });
});

async function submit(event) {
  const button = event.submitter;
  const action = button?.value ?? "";

  const effect = board(
    "form",
    event.target.hasAttribute("action"),
    action,
    event.target.id,
    route,
    discovery,
  );

  if (effect === "native") return;
  event.preventDefault();

  if (effect === "ignore") return;

  if (effect === "details" || effect === "crop") {
    cancelStep();
    transient?.remove();
    app.dispatchEvent(new Event("editing"));
  }

  if (effect === "back") return history.back();

  if (effect === "details") {
    const { details } = await import("./details.mjs");
    const article = button.closest("article");

    if (article?.isConnected && !document.querySelector("dialog[open]"))
      return details(board, article, mutate, journey.signal, (viewer, admin) => {
        if (reconcile(viewer, admin) !== "keep") return false;

        // The authorized read may be newer than the page snapshot, even
        // if a subsequent edit restores the previous values.
        snapshot = null;

        return true;
      });

    return;
  }

  if (effect === "crop") {
    const { crop } = await import("./crop.mjs");

    if (!button.isConnected || document.querySelector("dialog[open]")) return;

    return crop(board, button.closest("article"), mutate, journey.signal, (id, fields, signal) =>
      write("crop-upload", id, fields, { signal }),
    );
  }

  if (effect === "focus-search") {
    app.querySelector("nav input[type=search]").focus();

    return;
  }

  if (effect === "share") {
    if (button.ariaBusy === "true") return;
    status.replaceChildren();
    button.ariaBusy = "true";
    const { signal } = clipboard;

    try {
      const result = await copyMedia(board, button.closest("article"), signal);

      if (result && !signal.aborted && button.isConnected) announce(result);
    } catch {
      if (!signal.aborted && button.isConnected) announce("Couldn’t copy");
    } finally {
      button.removeAttribute("aria-busy");
    }

    return;
  }

  if (effect === "continue") {
    try {
      await nextPost(board, button.dataset.id, page.random);
    } catch (error) {
      if (error.name !== "AbortError") showError(error);
    }

    return;
  }

  if (effect === "append") {
    if (dispatch("page-start") === "ignore") return;
    const { generation, visit } = state;
    const finish = beginAccountWrite(button);
    button.disabled = true;

    try {
      if (!(await appendPage(button.dataset.id, reading.signal, browsing))) return;
      status.replaceChildren();
    } catch (error) {
      if (button.isConnected) {
        button.textContent = "Retry loading posts";
        showError(error);
      }
    } finally {
      dispatch("page-end", generation, "", visit);
      button.disabled = false;
      finish?.();
    }

    return;
  }

  if (effect === "cursor") {
    url.searchParams.set("cursor", button.dataset.id);

    return location.assign(url);
  }

  const label = event.target.dataset.confirm ?? button.textContent;

  const title =
    event.target.querySelector(".review-report strong")?.textContent ??
    button.closest("article[data-post]")?.querySelector("h1,h2,h3")?.textContent;

  const comparison = button.closest(".comparison");
  const index = comparison ? [...app.querySelectorAll(".comparison")].indexOf(comparison) : -1;
  const visit = state.visit;

  const confirmedAction = await confirmAction(
    board,
    label,
    action,
    () => commitForm(event.target, button, action, effect),
    title,
  );

  // The dialog's trigger may have disappeared along with several pairs.
  if (
    index >= 0 &&
    confirmedAction &&
    visit === state.visit &&
    document.activeElement === document.body
  ) {
    const pairs = app.querySelectorAll(".comparison");

    const target =
      reviewLanding("comparison", pairs, index).target ?? app.querySelector(".review-head h1");

    target?.focus();
  }

  return confirmedAction;
}

async function commitForm(form, button, action, effect) {
  if (
    !button.isConnected ||
    button.disabled ||
    button.ariaDisabled === "true" ||
    button.ariaBusy === "true"
  )
    return;
  const label = button.textContent;
  const { sending, retry } = button.dataset;
  const finish = beginAccountWrite(button);

  if (sending) {
    button.ariaBusy = "true";
    button.textContent = sending;
    const previous = form.querySelector("[data-write-error]");

    if (previous) previous.hidden = true;
  } else if (form.hasAttribute("data-account-action")) button.ariaDisabled = "true";
  else button.disabled = true;
  const { visit } = state;
  dispatch("write");

  try {
    if (effect === "creator") {
      const editor = creator;
      const version = state.generation;
      const owner = state.account;

      const result = await editor.submit(action, (step, fields, signal) =>
        write(step, "", fields, { owner, signal }),
      );

      if (!result) return;

      const destination = board(
        "creator-destination",
        editor === creator,
        form.isConnected,
        version === state.generation && visit === state.visit,
        result.id,
        result.processing,
      );

      if (destination === "ignore") return;

      if (destination === "receipt") {
        // A late receipt can remain useful after starting a new composition.
        // Keep its link in flow, never above the next draft's actions.
        const receipt = document.createElement("aside");
        receipt.className = "creator-receipt";
        receipt.role = "status";
        receipt.innerHTML = editor.accepted(result);
        app.querySelector(".creator-receipt")?.remove();
        form.before(receipt);

        return;
      }

      const { width, height } = form.querySelector(".workspace > canvas");
      composition = creator = null;

      if (destination === "dispose") return editor.dispose();

      // Detach the accepted draft from the reusable editor immediately, but
      // leave its inert review intact until the destination replaces it.
      try {
        editor.suspend();
        history.pushState({}, "", destination);
        await navigate([], 1, { owner, id: result.id, aspect: `${width} / ${height}` });
      } finally {
        editor.dispose();
      }
    } else await mutate(action, button.dataset.id || "", new FormData(form));
  } catch (error) {
    const output = form.querySelector("[data-write-error]");

    if (!output || !form.isConnected) throw error;
    output.hidden = false;
    output.textContent = error.message;
  } finally {
    dispatch("written", "", "", visit);

    if (sending) {
      button.removeAttribute("aria-busy");
      button.textContent =
        retry && form.querySelector("[data-write-error]:not([hidden])") ? retry : label;
    } else if (form.hasAttribute("data-account-action")) button.removeAttribute("aria-disabled");
    else button.disabled = false;
    finish?.();
  }
}

const cue = document.createElement("div");

cue.id = "drop-cue";

cue.hidden = true;

document.body.append(cue);

function uploadSelection() {
  return board.plan(
    "selection",
    JSON.stringify(url.searchParams.getAll("share")),
    JSON.stringify(url.searchParams.getAll("shared")),
  );
}

function dropAction() {
  return board.plan(
    "drop",
    page.drop,
    state.account,
    Boolean(state.busy || activeQueue?.busy()),
    activeQueue?.handoff ?? false,
    Boolean(document.querySelector("dialog[open]")),
    route,
    location.pathname + location.search,
    Boolean(activeQueue),
  );
}

document.addEventListener("dragover", (event) => {
  if (!event.dataTransfer.types.includes("Files")) return;
  event.preventDefault();
  const { effect, prompt } = dropAction();
  event.dataTransfer.dropEffect = effect;
  cue.hidden = !prompt;
  cue.textContent = prompt;
});

document.addEventListener("dragleave", (event) => {
  if (!event.relatedTarget) cue.hidden = true;
});

window.addEventListener("dragend", () => {
  cue.hidden = true;
});

document.addEventListener("drop", (event) => {
  cue.hidden = true;

  if (!event.dataTransfer.types.includes("Files")) return;
  event.preventDefault();

  const { action, prompt, destination, login, empty } = dropAction();

  if (action === "ignore") return;

  if (login) {
    status.innerHTML = login;
    status.querySelector("a").search = new URLSearchParams({ return: destination });

    return;
  }

  // Read the payload only after Blood allows a local queue to receive it.
  if (action !== "append" && action !== "open") return status.replaceChildren(prompt);
  const { files } = event.dataTransfer;

  if (!files.length) return status.replaceChildren(empty);

  if (action === "append") return activeQueue.addFiles(files);

  if (discovery) rememberPosition(board, app, state.pages);
  history.pushState({}, "", destination);
  navigate([...files]).catch(showError);
});

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/share-worker.mjs", { type: "module" }).catch(() => {
    if (route === "upload") status.textContent = "Could not register the phone share receiver.";
  });
}

const refreshNotice = document.createTextNode("");

async function refresh() {
  const { visit } = state;
  const mode = dispatch("refresh", activity());

  if (mode === "wait") return;
  const { signal } = journey;

  let version = state.generation;
  let outcome = "ok";

  try {
    if (mode === "content") {
      // Starting a content read allocates its generation synchronously.
      const loading = load([], true);
      version = state.generation;
      await loading;
    } else {
      const response = await fetch("/api/viewer", { signal: readSignal(signal) });

      if (!response.ok) throw Error("Viewer unavailable");
      const { viewer, admin } = await response.json();
      const source = dispatch("viewer-response", version, activity(), visit);

      if (!signal.aborted && source !== "ignore") reconcile(viewer, admin, source);
    }
  } catch {
    outcome = "error";
  } finally {
    const result = dispatch("refreshed", version, outcome, visit);

    if (!signal.aborted && result !== "ignore") {
      if (result === "clear") refreshNotice.remove();
      else if (!status.textContent) {
        refreshNotice.data = result;
        status.append(refreshNotice);
      }
    }
  }
}

window.addEventListener("focus", () => void refresh());

setInterval(() => void refresh(), page.refresh_ms);

load().catch(showError);
