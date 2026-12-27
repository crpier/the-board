import { applyControls, focusTarget } from "../platform/dom.mjs";
import { bindCommands, postForm, readScope, runEffects } from "../platform/effects.mjs";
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
  addresses,
  discover,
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
  return board.plan("page", url.pathname, JSON.stringify([...url.searchParams]));
}

function currentPage() {
  const current = new URL(location.href);
  const page = describe(current);

  if (page.clear.length) {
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

function dispatch(event) {
  const next = board.plan("app", JSON.stringify(event), JSON.stringify(state) ?? "");
  state = next.state;

  return next.effect;
}

dispatch("init");

templateActions(app);

function reconcile(viewer, admin, check) {
  const effect = dispatch(
    check ? { Viewer: { ...check, viewer, admin } } : { Secondary: { viewer, admin } },
  );

  if (effect === "reset") clearEditors();

  if (effect === "keep" || effect === "ignore") return effect;
  document.querySelector("#crop")?.close();
  void navigate().catch(showError);

  return effect;
}

let creator;
let creatorModule;
let uploadEngine;

const queues = new Map();
let activeQueue;
let composition;
let browsing;
let closeSuggestions;
const reading = readScope();
let clipboard = new AbortController();
let tails = [];

let position;
let restore = new AbortController();
let snapshot;
let journey = new AbortController();
const routeBusy = () => state.busy;

function releaseView() {
  browsing?.release();
  closeSuggestions?.();
  browsing = null;
  restore.abort();
}

const entryEffects = {
  dismissUndo,
  suspend() {
    closeConfirmations();
    creator?.suspend();
    journey.abort();
  },
  abortReads() {
    clipboard.abort();
    reading.abort();
  },
  releaseView,
  cancelStep,
  lookup: () => (position = savedPosition(board)),
  returnLink: () => history.replaceState({ ...history.state, returnToLink: true }, ""),
  save: () => rememberPosition(board, app, state.pages),
  bookmark(link) {
    const card = link.closest("article[data-post]");
    rememberPosition(board, app, state.pages, card);
    history.replaceState({ ...history.state, opener: cardPlace(card) }, "");
  },
  renew: () => (journey = new AbortController()),
  reload: () => location.reload(),
  reread() {
    if (position) beginRestore();
    load().catch(showError);
  },
  focus: () => focusDestination(app),
  animate: (transition) => arrive(app, transition),
};

function historyPlan(kind, snapshot) {
  return board.plan(kind, JSON.stringify(snapshot));
}

function entry(event, resource, restoring = Boolean(position)) {
  const facts = { event, stream: discovery, loaded: state.loaded, restoring };

  for (const effect of historyPlan("history-entry", facts)) entryEffects[effect](resource);
}

{
  history.scrollRestoration = "manual";
  entry({ Initial: { kind: performance.getEntriesByType("navigation")[0]?.type ?? "" } });
  window.addEventListener("pagehide", () => entry("Hide"));
  window.addEventListener("pageshow", ({ persisted }) => entry({ Show: { persisted } }));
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
  entry("Depart");
  dispatch("navigate");
  const { visit } = state;
  let finish;

  try {
    releaseView();
    delete app.dataset.restoring;
    snapshot = null;
    activeQueue = null;
    ({ url, page } = currentPage());

    const { surface, transition, lookup, reset } = historyPlan("open-entry", {
      departure: sharedMedia(app, page),
      main: Boolean(app.querySelector("main")),
      retrying: Boolean(status.querySelector("button[aria-busy=true]")),
      direction,
      random: page.random,
      stream: page.stream,
    });

    if (surface === "pending") {
      status.replaceChildren();
      finish = pendingVisit(app, page.loading, journey.signal, transition);
    } else if (surface === "loading") loading(page.loading);
    route = page.route;
    ({ id, q, stream: discovery } = page);
    position = lookup ? savedPosition(board) : null;
    const returning = Boolean(position);

    if (returning) beginRestore();
    else if (reset) scrollTo(0, 0);
    await load(initial, false, published);
    entry({ Loaded: { visit, current: state.visit } }, transition, returning);
  } finally {
    finish?.();
    dispatch({ Mounted: { visit } });
  }
}

globalThis.navigation?.addEventListener("navigate", (event) => {
  if (event.defaultPrevented || event.downloadRequest != null) return;
  const target = new URL(event.destination.url);

  const mode = historyPlan("navigation", {
    kind: event.navigationType,
    route: target.origin === location.origin ? describe(target).route : null,
    same_document: event.destination.sameDocument,
    interceptable: event.canIntercept,
    hash: event.hashChange,
    writes: state.writes,
    transferring: Boolean(activeQueue?.busy()),
    cancelable: event.cancelable,
    destination: event.destination.index,
    current: navigation.currentEntry?.index ?? -1,
  });

  if (mode === "Cancel") return event.preventDefault();

  if (mode.Intercept)
    event.intercept({
      scroll: "manual",
      focusReset: "manual",
      handler: () => navigate([], mode.Intercept.direction).catch(showError),
    });
});

app.addEventListener(
  "click",
  ({ target }) => {
    const link = target.closest("a[href]");

    if (link) entry({ Link: { opener: link.hasAttribute("data-opener") } }, link);
  },
  { capture: true },
);

function beginRestore() {
  restore.abort();
  restore = new AbortController();
  const control = restore;
  const { interrupt, message, delay, deadline } = page.restoration;

  const delayed = setTimeout(() => {
    if (position && !control.signal.aborted && !status.querySelector("button"))
      status.textContent = message;
  }, delay);

  control.signal.addEventListener("abort", () => clearTimeout(delayed), { once: true });

  for (const type of interrupt)
    window.addEventListener(type, () => control.abort(), { signal: control.signal, passive: true });
  setTimeout(() => control.abort(), deadline);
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
  return {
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
  };
}

async function load(initial = [], background = false, published) {
  const signal = reading.start();

  const start = board.plan(
    "start-page",
    JSON.stringify(state),
    route,
    background,
    Boolean(composition),
  );

  state = start.state;
  const { visit, generation } = start.ticket;
  const ticket = JSON.stringify(start.ticket);
  const search = new URLSearchParams({ id, q, cursor: page.cursor });
  const assets = start.asset && editorAssets(start.asset, signal);

  // Redirects, cancellation and errors can skip the editor await entirely.
  assets?.catch(() => {});
  let response, payload;
  const refreshed = [];
  const ids = (rows) => rows.slice(0, start.window).map((row) => row.id ?? "");

  const handlers = {
    async request() {
      response = await fetch(`${start.path}?${search}`, { signal: readSignal(signal) });

      return { Response: { status: response.status } };
    },
    async render() {
      payload = await response.json();
      const { viewer, admin, rows } = payload;

      return { Content: { viewer, admin, ids: ids(rows) } };
    },
    async more(step) {
      const rows = await fetchPage(step.cursor, signal);
      refreshed.push(rows);

      return { Appended: { depth: refreshed.length + 1, ids: ids(rows) } };
    },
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
    "invalid-search": async () => {
      const { viewer, admin, error } = await response.json();

      return { Correction: { viewer, admin, reason: error } };
    },
    correction: ({ reason }) => recoveryPage({ effect: "invalid-search", reason }),
    remount() {
      document.querySelector("#crop")?.close();
      void navigate().catch(showError);
    },
    error() {
      throw Error("Page unavailable.");
    },
  };

  function advance(_step, outcome, result) {
    if (outcome === "error") throw result;

    if (!result) return { effect: "" };

    const next = board.plan(
      "page-result",
      JSON.stringify(state),
      ticket,
      JSON.stringify(result),
      background ? JSON.stringify(activity()) : "",
    );

    state = next.state;

    if (next.reset) {
      clearEditors();
      initial = [];
    }

    return next;
  }

  try {
    await runEffects({ effect: start.effect }, handlers, advance, signal);
  } catch (error) {
    if (signal.aborted) return;
    const effect = dispatch({ ReadError: { generation, background, visit } });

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

  const mount = board.plan(
    "page-mount",
    JSON.stringify({
      route,
      id,
      viewer,
      first: rows[0]?.id ?? null,
      published: published ?? null,
      composing: Boolean(composition),
      random: page.random,
      reports: page.reports,
    }),
  );

  // Resolve both assets before marking this visit loaded. A failed
  // download then uses the same retry path as a failed page read.
  let host;

  if (mount.asset) {
    const { host: adapter, module } = await (assets ?? editorAssets(mount.asset, signal));

    if (signal.aborted || version !== state.generation) return;
    creatorModule = module;
    await adapter.prepareFont?.(readSignal(signal));

    if (signal.aborted || version !== state.generation) return;
    host = adapter;
  }

  const settings =
    mount.editor === "settings"
      ? await prepareSettings(rows[0]?.name ?? "", readSignal(signal))
      : null;

  if (signal.aborted || version !== state.generation) {
    settings?.close();

    return;
  }

  snapshot = value;
  clipboard.abort();
  clipboard = new AbortController();
  tails = [];
  dispatch({ Render: { viewer, admin } });

  if (mount.redirect) return location.replace(mount.redirect);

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
    mount.transcript ? searchOrigin(board) : JSON.stringify(people),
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
        new Promise((resolve) => setTimeout(resolve, mount.decode_ms)),
      ]);

      if (signal.aborted || version !== state.generation) return;
      rememberSize(image);
    }
  }

  app.innerHTML = markup;

  if (settings) showSettings(settings);

  if (followingReceipt)
    app.querySelector(".upload-stage :is(a,button)")?.focus({ preventScroll: true });

  sizeCards(app, mount.aspect ?? undefined);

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

        const cursor = historyPlan("replay-cursor", {
          saved: position.pages,
          loaded: state.pages,
          anchor: position.anchor,
          found: Boolean(cardAt(app, position.anchor)),
          cursor: more?.dataset.id ?? null,
        });

        if (cursor === null) break;

        try {
          if (!(await appendPage(cursor, AbortSignal.any([signal, restoring.signal])))) return;
        } catch (error) {
          if (signal.aborted) return;

          if (!restoring.signal.aborted) {
            more.textContent = page.restoration.retry;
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

  if (page.reports.length) {
    page.reports = [];
    url.searchParams.delete("report");
    history.replaceState(history.state, "", url);
  }

  attachNavigation(app, board);
  browsing = browse(app, board, route, routeBusy);

  if (placeReader) {
    restorePosition(app, placeReader, restoring.signal);

    if (!restoring.signal.aborted) refocus?.();
    setTimeout(() => restoring.abort(), page.restoration.correction);
  }

  if (mount.report) {
    const card = app.querySelector(mount.report.card);
    const report = card?.querySelector("[data-report]");

    if (report) {
      card.scrollIntoView({ block: "center" });
      const commands = report.closest(".commands");

      if (commands?.popover) commands.showPopover();
      report.open = true;
      report.querySelector("select").focus();
    } else if (!card && discovery && app.querySelector('[value="next"]')) {
      status.innerHTML = mount.report.fallback;
    }
  }

  closeSuggestions = attachSuggestions(app, board);

  if (mount.suffix) app.querySelector("#return").after(mount.suffix);

  if (mount.warm) void warmNext(board, id, page.random);

  const poll = app.querySelector("[data-poll-ms]");

  if (poll) {
    const timer = setInterval(() => {
      if (poll.isConnected) void refresh();
      else clearInterval(timer);
    }, Number(poll.dataset.pollMs));

    journey.signal.addEventListener("abort", () => clearInterval(timer), { once: true });
  }

  document.title = app.querySelector("h1")?.textContent || "The Board";

  if (version !== state.generation) return;

  if (mount.editor === "resume") {
    app.querySelector("#creator").replaceWith(composition);
    void creator.loadTemplate();
  } else if (mount.editor === "create") {
    creator = host.setupCanvas(creatorModule, board);
    composition = app.querySelector("#creator");
  } else if (mount.editor === "upload") {
    const { selection } = page;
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
const mutations = board.plan("mutation-endpoints", "");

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
let removeUndo;

function dismissUndo() {
  removeUndo?.();
}

function offerUndo({ notice, duration, undo }, id) {
  dismissUndo();
  const owner = state.account;
  const template = document.createElement("template");
  template.innerHTML = notice;
  const toast = template.content.firstElementChild;
  const [action, dismiss] = toast.querySelectorAll("button");
  const nodes = { action, message: toast.querySelector("span") };
  const line = toast.querySelector("i");
  const scope = new AbortController();
  const { signal } = scope;
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  let slot, timer, progress, fade;

  removeUndo = function dispose() {
    if (removeUndo === dispose) removeUndo = undefined;
    scope.abort();
    clearTimeout(timer);
    progress?.cancel();
    fade?.cancel();
    toast.remove();
  };

  function send(event) {
    if (signal.aborted) return;

    const site = {
      now: Math.floor(performance.now()),
      owned: toast.contains(document.activeElement),
      body: document.activeElement === document.body,
      reduced: motion.matches,
    };

    const plan = board.plan("notice", JSON.stringify({ event, slot, site }));
    slot = plan.slot;
    applyControls(nodes, plan.controls);

    if (plan.countdown) {
      toast.append(line);
      progress = line.animate(plan.countdown.frames, plan.countdown.options);
    }

    if (plan.timer !== "unchanged") {
      clearTimeout(timer);

      if (plan.timer === "remove") {
        progress?.cancel();
        progress = undefined;
        line.remove();
      } else if (plan.timer === "pause") progress?.pause();
      else {
        progress?.play();
        timer = setTimeout(() => send("Expire"), slot.remaining);
      }
    }

    if (slot.phase === "closed") {
      scope.abort();

      if (plan.fade) {
        toast.inert = true;
        fade = toast.animate(plan.fade.frames, plan.fade.options);
        fade.onfinish = removeUndo;
      } else dismissUndo();
    }

    if (plan.focus === "action") focusTarget(action);
    else if (plan.focus === "page") {
      document.activeElement.blur();
      focusDestination(app);
    } else if (plan.targets.length) {
      focusTarget(plan.targets.map((selector) => app.querySelector(selector)).find(Boolean));
    }

    return plan;
  }

  toast.onpointerdown = ({ pointerId: id, isPrimary: primary, button }) =>
    send({ Press: { id, primary, button } });

  for (const type of ["pointerup", "pointercancel"])
    window.addEventListener(type, ({ pointerId: id }) => send({ Release: { id } }), { signal });
  window.addEventListener("blur", () => send("Blur"), { signal });
  toast.onpointerenter = (event) => send({ Hover: { inside: true, kind: event.pointerType } });
  toast.onpointerleave = (event) => send({ Hover: { inside: false, kind: event.pointerType } });
  toast.addEventListener("focusout", (event) =>
    send({ Leave: { inside: toast.contains(event.relatedTarget) } }),
  );
  toast.addEventListener("focusin", (event) =>
    send({ Focus: { action: event.target === action } }),
  );
  dismiss.onclick = () => send("Dismiss");
  action.onkeydown = (event) => {
    const { key, repeat, isComposing: composing } = event;

    if (send({ Key: { key, repeat, composing } })?.prevent) event.preventDefault();
  };

  action.onclick = async () => {
    if (
      !send("Restore")?.restore ||
      dispatch({ Restore: { owner, transferring: Boolean(activeQueue?.busy()) } }) === "ignore"
    )
      return;
    const { visit } = state;
    send("Pending");

    try {
      await mutate(undo, id, new FormData());
      send({ Restored: { id } });
    } catch (error) {
      send({ Failed: { message: error.message } });
    } finally {
      dispatch({ Written: { visit } });
    }
  };

  document.body.append(toast);
  const confirmation = Boolean(document.querySelector("dialog[data-confirmation][open]"));
  send({ Offer: { duration, confirmation } });
}

async function mutate(action, id, fields) {
  const source = location.href;
  const owner = state.account;
  let { signal } = journey;
  let settle;

  const feedback = bindCommands({
    Announce: ({ message, duration }) => announce(message, duration),
    Undo: (offer) => offerUndo(offer, id),
  });

  const execute = bindCommands({
    Reject({ message }, error) {
      throw message ? Error(message) : error;
    },
    Finish({ notice }) {
      settle?.();

      if (notice) feedback(notice);
    },
    Reported({ cards, remaining, notice }) {
      for (const card of app.querySelectorAll(cards)) {
        const form = card.querySelector("[data-report]");
        const focused = Boolean(form?.contains(document.activeElement));
        form?.closest(":popover-open")?.hidePopover();
        form?.remove();

        const post = card.hasAttribute("data-post");
        const site = { post, focused, remaining: Boolean(card.querySelector(remaining)) };
        const patch = board.plan("receipt-patch", JSON.stringify(site));
        const before = patch.before && card.querySelector(patch.before);

        if (before) before.insertAdjacentHTML("beforebegin", notice);
        else card.insertAdjacentHTML("beforeend", notice);

        for (const selector of patch.remove) card.querySelector(selector)?.remove();

        if (patch.focus) focusTarget(card.querySelector(patch.focus));
      }
    },
    Open({ path }) {
      history.pushState({}, "", path);

      return navigate();
    },
    Logout({ path }) {
      clearEditors();
      // A local navigation would be canceled by the outstanding form lock.
      history.replaceState(null, "", path);
      loading();
      location.reload();
    },
    async Discover({ ticket, request }) {
      const row = await discover(request, signal).catch(() => null);

      return send({ Candidate: { ticket, candidate: row?.id ?? "" } });
    },
    async Replace({ path }) {
      history.replaceState(null, "", path);
      const mounted = navigate();
      signal = journey.signal;
      await mounted;

      return send("Mounted");
    },
    async Refresh({ pages, measure }) {
      if (pages) {
        position = rememberPosition(board, app, pages);
        beginRestore();
      }

      if (measure) settle = reflow(app);
      await load();

      return send("Mounted");
    },
  });

  function send(event, error) {
    const sameUrl = location.href === source;
    const snapshot = { action, id, owner, state, event, aborted: signal.aborted, sameUrl };
    const command = board.plan("complete", JSON.stringify(snapshot));

    if (command) return execute(command, error);
  }

  const deadline = Number(board("editor-deadline", "write"));

  return confirmed(write(action, id, fields), deadline).then(
    (result) => {
      const reply = JSON.stringify(result);
      const { route, random, stream } = page;

      return send({ Receipt: { reply, route, random, stream, addresses: addresses() } });
    },
    (error) => send({ Failed: { name: error.name } }, error),
  );
}

// Brief feedback belongs to the action that produced it. Never clear a newer
// message, even if a subsequent operation produced the same string.
let transient;

function announce(message, duration = Number(board("announcement-ms", ""))) {
  const text = document.createTextNode(message);
  transient = text;
  status.replaceChildren(text);
  setTimeout(() => text.remove(), duration);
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
  const { target: form, submitter: button } = event;

  const command = board.plan(
    "form",
    JSON.stringify({
      native: form.hasAttribute("action"),
      action: button?.value ?? "",
      form: form.id,
      route,
      discovery,
      busy: button?.ariaBusy === "true",
    }),
  );

  if (command === "native") return;
  event.preventDefault();

  if (command === "ignore") return;

  if (command === "back") return history.back();

  if (command === "focusSearch") return app.querySelector("nav input[type=search]").focus();

  if (command === "continuePost")
    return nextPost(board, button.dataset.id, page.random).catch((error) => {
      if (error.name !== "AbortError") showError(error);
    });

  return runSubmit(command, event);
}

const runSubmit = bindCommands({
  async edit({ editor }, { submitter: button }) {
    cancelStep();
    transient?.remove();
    app.dispatchEvent(new Event("editing"));
    const module = await (editor === "crop" ? import("./crop.mjs") : import("./details.mjs"));
    const article = button.closest("article");

    if (!article?.isConnected || document.querySelector("dialog[open]")) return;

    const services = {
      crop: (id, fields, signal) => write("crop-upload", id, fields, { signal }),
      details(viewer, admin) {
        if (reconcile(viewer, admin) !== "keep") return false;
        // The authorized read may be newer than the page snapshot.
        snapshot = null;

        return true;
      },
    };

    return module[editor](board, article, mutate, journey.signal, services[editor]);
  },
  async share({ failure }, { submitter: button }) {
    status.replaceChildren();
    button.ariaBusy = "true";
    const { signal } = clipboard;

    try {
      const result = await copyMedia(board, button.closest("article"), signal).catch(() => failure);

      if (result && !signal.aborted && button.isConnected) announce(result);
    } finally {
      button.removeAttribute("aria-busy");
    }
  },
  cursor({ parameter }, { submitter: button }) {
    url.searchParams.set(parameter, button.dataset.id);
    location.assign(url);
  },
  append({ lease }, { target: form, submitter: button }) {
    return commitForm(
      form,
      button,
      async () => {
        if (await appendPage(button.dataset.id, reading.signal, browsing)) status.replaceChildren();
      },
      lease,
    );
  },
  create({ action }, { target: form, submitter: button }) {
    return commitForm(form, button, () => publish(form, action));
  },
  async write({ action }, { target: form, submitter: button }) {
    const commit = () =>
      commitForm(form, button, () => mutate(action, button.dataset.id || "", new FormData(form)));

    const label = form.dataset.confirm ?? button.textContent;

    const title =
      form.querySelector(".review-report strong")?.textContent ??
      button.closest("article[data-post]")?.querySelector("h1,h2,h3")?.textContent;

    const comparison = button.closest(".comparison");
    const index = comparison ? [...app.querySelectorAll(".comparison")].indexOf(comparison) : -1;
    const visit = state.visit;

    const confirmedAction = await confirmAction(board, label, action, commit, title);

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
  },
});

async function commitForm(form, button, commit, pageLease) {
  const lease =
    pageLease ??
    board.plan(
      "submit-lease",
      JSON.stringify({
        connected: button.isConnected,
        disabled: button.disabled,
        unavailable: button.ariaDisabled === "true",
        busy: button.ariaBusy === "true",
        account: form.hasAttribute("data-account-action"),
        label: button.textContent,
        sending: button.dataset.sending ?? "",
        retry: button.dataset.retry ?? "",
      }),
    );

  if (!lease || dispatch(lease.start) === "ignore") return;
  const { visit, generation } = state;
  const finish = beginAccountWrite(button);
  const output = form.querySelector("[data-write-error]");

  button.setAttribute(lease.attribute, "true");

  if (lease.labels) {
    button.textContent = lease.labels.pending;

    if (output) output.hidden = true;
  }

  try {
    await commit();
  } catch (error) {
    if (lease.retry) {
      if (!button.isConnected) return;
      button.textContent = lease.retry;

      return showError(error);
    }

    if (!output || !form.isConnected) throw error;
    output.hidden = false;
    output.textContent = error.message;
  } finally {
    dispatch(pageLease ? { PageEnd: { generation, visit } } : { Written: { visit } });
    button.removeAttribute(lease.attribute);

    if (lease.labels)
      button.textContent = output && !output.hidden ? lease.labels.failed : lease.labels.original;
    finish?.();
  }
}

async function publish(form, action) {
  const editor = creator;
  const { generation, visit, account: owner } = state;

  const post = await editor.submit(action, (step, fields, signal) =>
    write(step, "", fields, { owner, signal }),
  );

  if (!post) return;

  const destination = board.plan(
    "creator-destination",
    JSON.stringify({
      retained: editor === creator,
      connected: form.isConnected,
      current: generation === state.generation && visit === state.visit,
      post,
    }),
  );

  if (destination === "ignore") return;

  if (destination.receipt) {
    // Keep a late receipt in flow, never above the next draft’s actions.
    const receipt = Object.assign(document.createElement("aside"), destination.receipt);
    receipt.innerHTML = editor.accepted(post);
    app.querySelector(`.${receipt.className}`)?.remove();

    return form.before(receipt);
  }

  composition = creator = null;

  try {
    if (destination.navigate) {
      const { width, height } = form.querySelector(".workspace > canvas");
      // Leave the inert review intact until navigation replaces it.
      editor.suspend();
      history.pushState({}, "", destination.navigate.path);
      await navigate([], 1, { owner, id: destination.navigate.id, aspect: `${width} / ${height}` });
    }
  } finally {
    editor.dispose();
  }
}

const cue = Object.assign(document.createElement("div"), { id: "drop-cue", hidden: true });

document.body.append(cue);

function fileDrag(event) {
  if (event.type === "drop") cue.hidden = true;
  const data = event.dataTransfer;

  if (!data.types.includes("Files")) return;
  event.preventDefault();

  const plan = board.plan(
    "drop",
    JSON.stringify({
      event: event.type,
      route,
      path: location.pathname + location.search,
      signed: Boolean(state.account),
      busy: Boolean(state.busy || activeQueue?.busy()),
      handoff: activeQueue?.handoff ?? false,
      dialog: Boolean(document.querySelector("dialog[open]")),
      mounted: Boolean(activeQueue),
    }),
  );

  cue.hidden = !plan.prompt;
  cue.textContent = plan.prompt;

  if (event.type === "dragover") data.dropEffect = plan.effect;

  if (plan.message) status.innerHTML = plan.message;

  if (!plan.files) return;

  const { destination, remember, empty } = plan.files;
  const { files } = data;

  if (!files.length) return status.replaceChildren(empty);

  if (!destination) return activeQueue.addFiles(files);

  if (remember) rememberPosition(board, app, state.pages);
  history.pushState({}, "", destination);
  navigate([...files]).catch(showError);
}

for (const type of ["dragover", "drop"]) document.addEventListener(type, fileDrag);

document.addEventListener("dragleave", (event) => {
  if (!event.relatedTarget) cue.hidden = true;
});

window.addEventListener("dragend", () => {
  cue.hidden = true;
});

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/share-worker.mjs", { type: "module" }).catch(() => {
    if (route === "upload") status.textContent = "Could not register the phone share receiver.";
  });
}

const refreshNotice = document.createTextNode("");

async function refresh() {
  const { visit } = state;
  const mode = dispatch({ Refresh: { activity: activity() } });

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

      if (!signal.aborted)
        reconcile(viewer, admin, { visit, generation: version, activity: activity() });
    }
  } catch {
    outcome = "error";
  } finally {
    const result = dispatch({
      Refreshed: { visit, generation: version, failed: outcome === "error" },
    });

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
