import { applyControls, focusTarget, listen, subscribe } from "../platform/dom.mjs";
import { bindCommands, delay, postForm, readScope } from "../platform/effects.mjs";
import { attachAccount, beginAccountWrite, prepareSettings, showSettings } from "./account.mjs";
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
import { announceLoading, loading, resumeSearch, takeOpening } from "./opening.mjs";
import { initializeRuntime } from "./runtime.mjs";
import { attachSuggestions } from "./suggestions.mjs";

const app = document.querySelector("#app");
const status = document.querySelector("#status");

function retryPage(retryLoad = () => location.reload()) {
  app.removeAttribute("aria-busy");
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

if (app.querySelector(".startup") && location.pathname === "/") loading();

const board = await WebAssembly.compileStreaming(fetch("/board.wasm"))
  .then(bridge)
  .catch((error) => {
    void takeOpening();
    retryPage();
    throw error;
  });

initializeRuntime(board);

attachAccount();

let url, page, route, id, q, discovery;

function currentPage() {
  url = new URL(location.href);
  page = board.plan("page", url.pathname, JSON.stringify([...url.searchParams]));
  ({ route, id, q, stream: discovery } = page);

  if (page.clear.length) {
    for (const key of page.clear) url.searchParams.delete(key);
    history.replaceState(history.state, "", url);
  }
}

currentPage();

if (page.loading) loading(page.loading);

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

  entry({ Session: { effect } });

  return effect;
}

let creator;
const editorModules = new Map();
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
  clearEditors,
  closeCrop: () => document.querySelector("#crop")?.close(),
  remount: () => navigate().catch(showError),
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
  navigate(scope) {
    dispatch("navigate");
    scope.visit = state.visit;
  },
  currentPage,
  detach() {
    delete app.dataset.restoring;
    snapshot = activeQueue = null;
  },
  lookup() {
    position = savedPosition(board);

    if (position) beginRestore();
  },
  restore: beginRestore,
  resetScroll: () => scrollTo(0, 0),
  loading: () => loading(page.loading),
  pending(scope, { transition }) {
    status.replaceChildren();
    scope.finish = pendingVisit(app, page, journey.signal, transition, position);
  },
  returnLink: () => history.replaceState({ ...history.state, returnToLink: true }, ""),
  save: () => rememberPosition(board, app, state.pages),
  bookmark(link) {
    const card = link.closest("article[data-post]");
    rememberPosition(board, app, state.pages, card);
    history.replaceState({ ...history.state, opener: cardPlace(card) }, "");
  },
  renew: () => (journey = new AbortController()),
  reload: () => location.reload(),
  reread: () => load().catch(showError),
  focus: () => focusDestination(app),
  animate: (transition) => arrive(app, transition),
};

function historyPlan(kind, snapshot) {
  return board.plan(kind, JSON.stringify(snapshot));
}

function entry(event, resource, restoring = Boolean(position)) {
  const facts = { event, stream: discovery, loaded: state.loaded, restoring };
  const plan = historyPlan("history-entry", facts);

  for (const effect of plan.effects) entryEffects[effect](resource, plan);

  return plan;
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
  const scope = {};

  try {
    entry("Depart", scope);
    position = discovery ? savedPosition(board) : null;
    const returning = Boolean(position);

    const destination = {
      departure: sharedMedia(app, page),
      main: Boolean(app.querySelector("main")),
      retrying: Boolean(status.querySelector("button[aria-busy=true]")),
      direction,
      random: page.random,
    };

    const { transition } = entry({ Open: { destination } }, scope);
    await load({ initial, published });
    entry({ Loaded: { visit: scope.visit, current: state.visit } }, transition, returning);
  } finally {
    scope.finish?.();

    if (scope.visit != null) dispatch({ Mounted: { visit: scope.visit } });
  }
}

function intercept(event) {
  if (event.defaultPrevented || event.downloadRequest != null) return;
  const target = new URL(event.destination.url);

  const mode = historyPlan("navigation", {
    kind: event.navigationType,
    path: target.origin === location.origin ? target.pathname : null,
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

  if (mode.Intercept) {
    if (event.navigationType === "traverse") entry("SavePlace");
    event.intercept({
      scroll: "manual",
      focusReset: "manual",
      handler: () => navigate([], mode.Intercept.direction).catch(showError),
    });
  }
}

{
  history.scrollRestoration = "manual";
  const navigation = globalThis.navigation;
  const kind = performance.getEntriesByType("navigation")[0]?.type ?? "";
  const { bindings } = entry({ Initial: { kind, navigation: Boolean(navigation) } });

  subscribe({ window, app, navigation }, bindings, {
    intercept,
    hide: () => entry("Hide"),
    show: ({ persisted }) => entry({ Show: { persisted } }),
    link({ target }) {
      const link = target.closest("a[href]");

      if (link) entry({ Link: { opener: link.hasAttribute("data-opener") } }, link);
    },
  });
}

function beginRestore() {
  restore.abort();
  const control = (restore = new AbortController());
  const { interrupt, message, delay: wait, deadline } = page.restoration;
  const abort = () => control.abort();
  const { signal } = control;

  // While the open card stands in for its list entry, native scrolling moves
  // the anchor itself. Take its final measurement just before replacing it.
  const interruptReplay = () => {
    if (!app.querySelector("main.returning")) abort();
  };

  for (const type of interrupt)
    window.addEventListener(type, interruptReplay, { signal, passive: true });
  void delay(deadline, signal).then(abort);
  void delay(wait, signal).then(() => {
    if (position && !signal.aborted && !status.querySelector("button")) announceLoading(message);
  });
}

function readSignal(signal) {
  return AbortSignal.any([signal, AbortSignal.timeout(page.read_ms)]);
}

function appendRows(rows, mounted) {
  const container = document.createElement("template");
  container.innerHTML = board.page(
    JSON.stringify({
      page: { route, viewer: state.account, admin: state.role, q, append: true },
      rows,
    }),
  );
  const more = app.querySelector('[value="next"]').form;
  const entries = container.content.querySelector("main");
  const cards = entries.querySelectorAll("article");

  if (mounted) attachNavigation(container.content, board);
  sizeCards(container.content);
  more.replaceWith(...entries.children);
  mounted?.append(cards);
  dispatch("append");
  tails.push(rows);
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

async function load({ initial = [], background = false, published, append, opening } = {}) {
  const signal = append?.signal ?? reading.start();

  const address = JSON.stringify({ route, id, q, cursor: append?.after ?? page.cursor });

  const start = board.plan(
    "start-page",
    JSON.stringify(state),
    address,
    background,
    Boolean(composition),
    Boolean(append),
  );

  state = start.state;
  const { visit, generation } = start.ticket;
  const ticket = JSON.stringify(start.ticket);
  const assets = start.asset && editorAssets(start.asset, signal);
  // An early challenge, cancellation or error can skip the asset await.
  assets?.catch(() => {});
  const refreshed = [];
  let payload;
  let activate;

  const execute = bindCommands({
    Append() {
      appendRows(payload.rows, append.mounted);

      return true;
    },
    Mount: () =>
      mountPage({
        initial,
        background,
        signal,
        version: generation,
        published,
        payload,
        refreshed,
        activate,
        assets,
      }),
    Recover: ({ page }) => recoveryPage(page),
    Remount() {
      document.querySelector("#crop")?.close();
      void navigate().catch(showError);
    },
    Fail({ message }) {
      throw Error(message);
    },
    Fetch: ({ request }) => read(request),
  });

  async function read({ path, decode, window, cursor }) {
    const early = opening && (await opening(path, signal));
    opening = undefined;

    const response =
      early ??
      (await fetch(path, { signal: readSignal(signal), priority: background ? "auto" : "high" }));

    const { status } = response;
    const body = early ? response.body : decode.includes(status) ? await response.json() : null;
    activate = early?.activate;

    signal.throwIfAborted();
    const { viewer, admin, rows, error } = body ?? {};
    const depth = payload ? refreshed.length + 2 : 1;

    const sample = {
      status,
      viewer,
      admin,
      error,
      depth,
      cursor,
      target: location.pathname + location.search,
      ids: rows?.slice(0, window).map((row) => row.id ?? ""),
    };

    const next = board.plan(
      "page-result",
      JSON.stringify(state),
      ticket,
      JSON.stringify(sample),
      background ? JSON.stringify(activity()) : "",
      address,
    );

    state = next.state;

    if (next.reset) {
      clearEditors();
      initial = [];
    }

    if (payload) refreshed.push(rows);
    else payload = body;

    if (next.action) return execute(next.action);
  }

  try {
    return await read(start.request);
  } catch (error) {
    if (append) throw error;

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
    editorModules.get(adapter) ??
      WebAssembly.compileStreaming(fetch(`/${adapter}.wasm`, { signal: readSignal(signal) })),
  ]);

  return { host, module };
}

function recoveryPage(recovery) {
  releaseView();
  clipboard.abort();
  delete app.dataset.restoring;
  snapshot = null;

  if (!recovery.browse) document.querySelector("#crop")?.close();
  app.innerHTML = recovery.html;

  if (recovery.login) {
    for (const login of app.querySelectorAll('a[href="/login"]'))
      login.search = new URLSearchParams({ return: recovery.login });
  }

  if (recovery.browse) {
    browsing = browse(app, board, route, routeBusy, submitCard);
    closeSuggestions = attachSuggestions(app, board);
  }

  status.replaceChildren();

  if (recovery.focus)
    app.querySelector(recovery.focus).focus({ preventScroll: recovery.prevent_scroll });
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
  activate,
  assets,
}) {
  const { viewer, admin, rows, people = [] } = payload;
  const value = JSON.stringify(payload);

  if (background && snapshot === value && JSON.stringify(tails) === JSON.stringify(refreshed))
    return;
  const stale = () => signal.aborted || version !== state.generation;
  const { selection, random, reports } = page;
  const queue = queues.get(selection?.key);

  const mount = historyPlan("page-mount", {
    route,
    id,
    viewer,
    background,
    first: rows[0]?.id ?? null,
    published: published ?? null,
    composing: Boolean(composition),
    queued: Boolean(queue),
    stream: discovery,
    random,
    reports,
  });

  let refocus, host;

  if (mount.remember) {
    refocus = browsing?.rememberFocus();
    const card = document.activeElement.closest(mount.remember);
    position = rememberPosition(board, app, state.pages, card);
    beginRestore();
  }

  if (mount.asset) {
    const editor = await (assets ?? editorAssets(mount.asset, signal));

    if (stale()) return;
    host = editor.host;
    editorModules.set(mount.asset, editor.module);
    await host.prepareFont?.(readSignal(signal));
  }

  const settings = mount.settings
    ? await prepareSettings(rows[0]?.name ?? "", readSignal(signal))
    : null;

  const paint = historyPlan("mount-ready", {
    state,
    version,
    viewer,
    admin,
    aborted: signal.aborted,
    retrying: Boolean(status.querySelector("button[aria-busy=true]")),
    receipt: Boolean(document.activeElement?.closest(".upload-stage")),
    busy: !activate && app.hasAttribute("aria-busy"),
    restoring: Boolean(position),
  });

  if (!paint) return settings?.close();
  snapshot = value;
  clipboard.abort();
  clipboard = new AbortController();
  tails = [];
  state = paint.state;

  if (mount.redirect) return location.replace(mount.redirect);
  browsing?.release();
  closeSuggestions?.();

  const markup = activate
    ? null
    : board.page(
        JSON.stringify({
          page: { route, viewer, admin, q, origin: mount.transcript ? searchOrigin(board) : "" },
          people,
          rows,
        }),
      );

  if (paint.decode) {
    const template = document.createElement("template");
    template.innerHTML = markup;
    const first = template.content.querySelector(paint.decode.target);

    if (first) {
      const image = new Image();
      image.src = first.src;
      await confirmed(image.decode(), paint.decode.deadline).catch(() => {});

      if (stale()) return;
      rememberSize(image);
    }
  }

  const returning = app.querySelector("main.returning > article");

  if (position && returning) position.top = returning.getBoundingClientRect().top;

  if (activate) activate();
  else app.innerHTML = markup;

  if (settings) showSettings(settings);

  if (paint.focus) focusTarget(app.querySelector(paint.focus));
  sizeCards(app, mount.aspect ?? undefined);

  if (paint.reset) scrollTo(0, 0);
  const restoring = restore;
  const place = position;
  const reasons = app.querySelector("#match-reasons");

  if (reasons && place?.reasons) reasons.checked = true;
  let placement, failure;

  for (const rows of refreshed) appendRows(rows);

  if (place) {
    app.dataset.restoring = "";
    const { anchor, pages: saved } = place;
    const replay = AbortSignal.any([signal, restoring.signal]);

    try {
      for (;;) {
        const more = app.querySelector('[value="next"]');

        const step = historyPlan("mount-replay", {
          saved,
          loaded: state.pages,
          anchor,
          found: Boolean(cardAt(app, anchor)),
          cursor: more?.dataset.id ?? null,
          failed: Boolean(failure),
          obsolete: stale(),
          interrupted: restoring.signal.aborted,
        });

        if (!step) return;

        placement = step.Place;

        if (!step.Append) break;

        try {
          if (!(await load({ append: { after: step.Append.cursor, signal: replay } }))) return;
        } catch (error) {
          failure = { error, button: more };
        }
      }
    } finally {
      if (restoring === restore) {
        delete app.dataset.restoring;
        position = null;

        if (!placement) restoring.abort();
      }
    }
  }

  if (placement?.retry) {
    failure.button.textContent = placement.retry;
    showError(failure.error);
  } else status.replaceChildren();

  if (mount.consume) {
    page.reports = [];
    url.searchParams.delete(mount.consume);
    history.replaceState(history.state, "", url);
  }

  attachNavigation(app, board);
  browsing = browse(app, board, route, routeBusy, submitCard);

  if (placement) {
    restorePosition(app, place, restoring.signal);

    if (!restoring.signal.aborted) refocus?.();
    setTimeout(() => restoring.abort(), placement.correction);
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
    } else if (!card && mount.report.fallback && app.querySelector('[value="next"]'))
      status.innerHTML = mount.report.fallback;
  }

  resumeSearch(viewer);
  closeSuggestions = attachSuggestions(app, board);

  const execute = bindCommands({
    Random: ({ target, suffix }) => app.querySelector(target).after(suffix),
    Warm: ({ id, random }) => void warmNext(board, id, random),
    Poll({ target }) {
      const poll = app.querySelector(target);

      if (!poll) return;

      const timer = setInterval(() => {
        if (poll.isConnected) void refresh();
        else clearInterval(timer);
      }, Number(poll.dataset.pollMs));

      journey.signal.addEventListener("abort", () => clearInterval(timer), { once: true });
    },
    Title({ target, fallback }) {
      document.title = app.querySelector(target)?.textContent || fallback;
    },
    Resume({ target }) {
      app.querySelector(target).replaceWith(composition);
      void creator.loadTemplate();
    },
    Create({ target }) {
      creator = host.setupCanvas(editorModules.get(mount.asset), board);
      composition = app.querySelector(target);
    },
    Reattach({ target }) {
      activeQueue = queue;
      app.querySelector(target).replaceWith(queue.main);
      void queue.resume(initial);
    },
    Upload({ action }) {
      uploadEngine ??= bridge(editorModules.get(mount.asset));
      activeQueue = host.uploads(
        uploadEngine,
        viewer,
        selection,
        (fields, progress) => write(action, "", fields, { progress, owner: viewer }),
        initial,
        payload.draftScope,
      );
      queues.set(selection.key, activeQueue);
    },
  });

  for (const command of mount.decorations) execute(command);

  if (version === state.generation && mount.editor) execute(mount.editor);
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

  const bindings = board.plan("notice-mount", "");

  function send(event, intent, native) {
    if (signal.aborted) return;

    const site = {
      now: Math.floor(performance.now()),
      owned: toast.contains(document.activeElement),
      body: document.activeElement === document.body,
      reduced: motion.matches,
    };

    const input = {
      event,
      slot,
      site,
      state,
      owner,
      transferring: Boolean(activeQueue?.busy()),
      intent,
      sample: JSON.stringify(native, bindings.keys),
      action: native?.target === action,
      inside: toast.contains(native?.relatedTarget ?? null),
    };

    const { view: plan, lease } = board.plan("notice", JSON.stringify(input));

    if (plan.prevent) native.preventDefault();

    if (lease) state = lease.state;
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

    if (lease) void restorePost(lease);
  }

  async function restorePost(lease) {
    try {
      await mutate(undo, id, new FormData());
      send({ Restored: { id } });
    } catch (error) {
      send({ Failed: { message: error.message } });
    } finally {
      dispatch(lease.release);
    }
  }

  listen(
    { toast, window, action, dismiss },
    bindings.events,
    (intent, native) => send(undefined, intent, native),
    signal,
  );
  document.body.append(toast);
  const confirmation = Boolean(document.querySelector(bindings.confirmation));
  send({ Offer: { duration, confirmation } });
}

// Every continuation observes the live tab, never the state before an await.
function submitPlan(operation, snapshot) {
  return board.plan(operation, JSON.stringify({ state, ...snapshot }));
}

async function mutate(action, id, fields) {
  const source = location.href;
  const ticket = board.plan("begin-write", action, id, state.account);
  let { signal } = journey;
  let settle;

  const execute = bindCommands({
    Announce: ({ message, duration }) => announce(message, duration),
    Undo: (offer) => offerUndo(offer, id),
    Reject({ message }, error) {
      throw message ? Error(message) : error;
    },
    Settle: () => settle?.(),
    Remember({ pages }) {
      position = rememberPosition(board, app, pages);
      beginRestore();
    },
    Measure() {
      settle = reflow(app);
    },
    Reported({ cards, form, patches, notice }) {
      for (const card of app.querySelectorAll(cards)) {
        const report = card.querySelector(form);
        const focused = report?.contains(document.activeElement);
        report?.closest(":popover-open")?.hidePopover();
        report?.remove();
        const patch = patches.find(({ selector }) => card.matches(selector));
        const before = patch.before && card.querySelector(patch.before);

        if (before) before.insertAdjacentHTML("beforebegin", notice);
        else card.insertAdjacentHTML("beforeend", notice);

        for (const selector of patch.remove) card.querySelector(selector)?.remove();

        if (focused) focusTarget(card.querySelector(patch.focus));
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
    Refresh: () => load().then(() => send("Mounted")),
  });

  function send(event, error) {
    const sameUrl = location.href === source;
    const { aborted } = signal;
    const commands = submitPlan("complete", { ticket, event, aborted, sameUrl });
    let result;

    for (const command of commands) result = execute(command, error);

    return result;
  }

  return confirmed(write(action, id, fields), ticket.deadline).then(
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

// Start synchronously so clipboard writes retain browser user activation.
async function duringVisit(action) {
  const { signal } = journey;

  try {
    await action();
  } catch (error) {
    if (!signal.aborted) showError(error);
  }
}

app.addEventListener("submit", (event) => void duringVisit(() => submit(event)));

function submitCard(job, button) {
  return duringVisit(() => commitForm(job, button));
}

function submit(event) {
  const { target: form, submitter: button } = event;

  const intent = {
    native: form.hasAttribute("action"),
    action: button?.value ?? "",
    form: form.id,
    id: button?.dataset.id ?? "",
    visit: state.visit,
    route,
    discovery,
    busy: button?.ariaBusy === "true",
  };

  const command = board.plan("form", JSON.stringify(intent));

  if (command === "native") {
    if (!event.defaultPrevented) entry("SavePlace");

    return;
  }

  event.preventDefault();

  return runSubmit(command, button);
}

const runSubmit = bindCommands({
  ignore() {},
  back: () => history.back(),
  focusSearch: ({ target }) => app.querySelector(target).focus(),
  continuePost: ({ id }) =>
    nextPost(board, id, page.random).catch((error) => {
      if (error.name !== "AbortError") showError(error);
    }),
  async edit({ editor, article: selector, blocker }, button) {
    cancelStep();
    transient?.remove();
    app.dispatchEvent(new Event("editing"));
    const module = await (editor === "crop" ? import("./crop.mjs") : import("./details.mjs"));
    const article = button.closest(selector);

    if (!article?.isConnected || document.querySelector(blocker)) return;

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
  cursor({ parameter, value }) {
    url.searchParams.set(parameter, value);
    location.assign(url);
  },
  commit: ({ job }, button) => commitForm(job, button),
  async confirm({ job, visit, group, report, post, heading }, button) {
    const { form } = button;
    const commit = () => commitForm(job, button, form);
    const label = form.dataset.confirm ?? button.textContent;

    const title =
      form.querySelector(report)?.textContent ??
      button.closest(post)?.querySelector(heading)?.textContent;

    const comparison = button.closest(group);
    const index = comparison ? [...app.querySelectorAll(group)].indexOf(comparison) : -1;
    const confirmed = await confirmAction(board, label, job.Write.action, commit, title);

    if (index < 0) return;
    const vacant = document.activeElement === document.body;
    const rows = app.querySelectorAll(group);

    const count = rows.length;
    const focus = submitPlan("submit-focus", { visit, confirmed, vacant, index, count });

    if (!focus) return;
    const target = rows[focus.index]?.querySelector(focus.target);
    (target ?? app.querySelector(focus.fallback))?.focus();
  },
});

// Confirmation retains the original form even if the button is later detached.
async function commitForm(job, button, form = button.form) {
  const output = form.querySelector("[data-write-error]");

  const trigger = {
    connected: button.isConnected,
    disabled: button.disabled,
    unavailable: button.ariaDisabled === "true",
    busy: button.ariaBusy === "true",
    account: form.hasAttribute("data-account-action"),
    output: Boolean(output),
    label: button.textContent,
    sending: button.dataset.sending ?? "",
    retry: button.dataset.retry ?? "",
  };

  const lease = submitPlan("submit-lease", { job, trigger });

  if (!lease) return;
  state = lease.state;
  const finish = lease.account ? beginAccountWrite(button) : undefined;
  const nodes = { button, output, status };
  const { signal } = clipboard;

  const commit = bindCommands({
    Copy: async ({ article, linkOnly }) => ({
      copied: await copyMedia(board, button.closest(article), signal, linkOnly),
    }),
    Append: async ({ after }) => ({
      appended: Boolean(
        await load({ append: { after, signal: reading.signal, mounted: browsing } }),
      ),
    }),
    Create: ({ action }) => publish(form, action, lease.publication),
    Write: ({ action }) => mutate(action, button.dataset.id || "", new FormData(form)),
  });

  button.setAttribute(lease.attribute, "true");
  applyControls(nodes, lease.controls);
  let result, failure;

  try {
    result = await commit(job);
  } catch (error) {
    failure = error;
  } finally {
    button.removeAttribute(lease.attribute);
  }

  const observation = {
    ...result,
    recovery: lease.recovery,
    connected: button.isConnected,
    inline: Boolean(output && form.isConnected),
    visible: output?.hidden === false,
    failed: Boolean(failure),
    aborted: signal.aborted,
  };

  const plan = submitPlan("submit-result", { result: observation });
  state = plan.state;
  applyControls(nodes, plan.controls);

  if (plan.announcement) announce(plan.announcement);

  if (plan.error) nodes[plan.error].textContent = failure.message;
  finish?.();

  if (plan.propagate) throw failure;
}

async function publish(form, action, publication) {
  const editor = creator;

  const post = await editor.submit(action, (step, fields, signal) =>
    write(step, "", fields, { owner: publication.owner, signal }),
  );

  if (!post) return;
  const retained = editor === creator;
  const connected = form.isConnected;
  const destination = submitPlan("creator-destination", { retained, connected, publication, post });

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
      const { path, id, owner, canvas } = destination.navigate;
      const { width, height } = form.querySelector(canvas);
      // Leave the inert review intact until navigation replaces it.
      editor.suspend();
      history.pushState({}, "", path);
      await navigate([], 1, { owner, id, aspect: `${width} / ${height}` });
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
      const loading = load({ background: true });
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

load({ opening: takeOpening }).catch(showError);
