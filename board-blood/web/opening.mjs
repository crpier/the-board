// Start the ordinary, authenticated feed read independently of the client
// module graph. Only this document's first unfiltered visit can consume it.
const path = "/api/feed?id=&q=&cursor=";
const app = document.querySelector("#app");
const status = document.querySelector("#status");
const startup = app.querySelector(".startup");
let pending;
let interruptedSearch;

// Keep only the native draft, never the old markup. A fresh authorized mount
// can adopt it once, and only for the viewer who typed it.
export function resumeSearch(viewer) {
  const draft = interruptedSearch;
  interruptedSearch = undefined;

  if (!draft || viewer !== draft.viewer || location.pathname !== "/" || location.search) return;
  const input = app.querySelector('nav [data-search="input"]');

  if (!input) return;
  input.value = draft.value;
  input.setSelectionRange(draft.start, draft.end, draft.direction);

  if (draft.focused && document.activeElement === document.body)
    input.focus({ preventScroll: true });
}

// Native lazy loading may fetch several screenfuls ahead. Keep that traffic
// out of the way of controls and on-demand islands, even after activation.
function watchMedia(deferred) {
  if (!deferred.size) return;
  const main = app.querySelector("main");

  const replaced = new MutationObserver(() => {
    if (!app.contains(main)) stop();
  });

  const nearby = new IntersectionObserver(
    (entries) => {
      for (const { target, isIntersecting } of entries) {
        if (!isIntersecting || !target.isConnected) continue;
        nearby.unobserve(target);

        if (target.localName === "video") target.preload = "metadata";
        else target.src = deferred.get(target);
        deferred.delete(target);
      }

      if (!deferred.size) stop();
    },
    { rootMargin: "0px 0px 200px" },
  );

  function start() {
    window.removeEventListener("scroll", start);

    for (const media of deferred.keys()) nearby.observe(media);
  }

  function stop() {
    window.removeEventListener("scroll", start);
    deferred.clear();
    replaced.disconnect();
    nearby.disconnect();
  }

  // The rendered page can outlive both the opening read and its timeout.
  replaced.observe(app, { childList: true });
  window.addEventListener("scroll", start, { once: true, passive: true });

  return start;
}

async function open(signal, visit) {
  // A traversal needs the rows, but only the restoration pass may paint them.
  const returning = performance.getEntriesByType("navigation")[0]?.type === "back_forward";

  const response = await fetch(path, {
    headers: returning ? {} : { "X-Board-View": "feed-v1" },
    mode: "same-origin",
    redirect: "error",
    priority: "high",
    signal,
  });

  const body = response.ok ? await response.json() : null;
  signal.throwIfAborted();
  const view = !returning && body?.view;

  let activate;

  if (view) {
    const deferred = new Map();

    // Only the Worker supplies markup, from the same authorized rows. Parse
    // off-document so no unbound action can submit or start a media race.
    delete body.view;
    const template = document.createElement("template");
    template.innerHTML = view;
    const fragment = template.content;
    const first = fragment.querySelector("article :is(img,video)");

    if (first?.localName === "img") {
      first.loading = "eager";
      first.fetchPriority = "high";
    }

    for (const media of fragment.querySelectorAll("article :is(img,video)")) {
      if (media === first) continue;
      deferred.set(media, media.getAttribute("src"));

      if (media.localName === "video") media.preload = "none";
      else media.removeAttribute("src");
    }

    // Native links and GET search work while the interaction code downloads.
    const controls = fragment.querySelectorAll(
      'form:not([role="search"]):not([inert]), button:not([inert]), .player:not([inert])',
    );

    for (const control of controls) control.inert = true;
    app.setAttribute("aria-busy", "true");
    app.replaceChildren(fragment);
    status.replaceChildren();

    visit.viewer = body.viewer;
    const start = watchMedia(deferred);

    activate = () => {
      start?.();

      for (const control of controls) control.inert = false;

      app.removeAttribute("aria-busy");
    };
  }

  return { status: response.status, body, activate };
}

// Keep loading announcements out of the toast stack and the reading area.
export function announceLoading(message) {
  const label = document.createElement("span");
  label.className = "sr-only";
  label.textContent = message;
  status.replaceChildren(label);
}

export function loading(placeholder) {
  if (placeholder) {
    status.replaceChildren();
    app.innerHTML = placeholder;
  } else if (location.pathname === "/") {
    app.replaceChildren(document.querySelector("#feed-loading").content.cloneNode(true));
    announceLoading("Loading latest memes…");
  } else {
    app.replaceChildren(startup);
    announceLoading("Loading The Board…");
  }
}

if (location.pathname === "/" && !location.search) {
  loading();
  const scope = new AbortController();
  const { signal } = scope;

  // The account may have changed in another tab before Wasm can bind refresh.
  // Revoke both completed and in-flight reads. Never unlock a discarded view.
  const visit = {};

  const invalidate = (event) => {
    const input = app.querySelector('nav [data-search="input"]');

    if (event && input?.value && visit.viewer != null) {
      interruptedSearch = {
        viewer: visit.viewer,
        value: input.value,
        start: input.selectionStart,
        end: input.selectionEnd,
        direction: input.selectionDirection,
        focused: input === document.activeElement,
      };
    }

    scope.abort();
    pending = undefined;
    app.removeAttribute("aria-busy");
    loading();
  };

  window.addEventListener("focus", invalidate, { signal });
  document.addEventListener("visibilitychange", invalidate, { signal });

  // Compilation may finish after a rejected fetch.
  const result = open(AbortSignal.any([signal, AbortSignal.timeout(15000)]), visit).catch(
    (error) => ({
      error,
    }),
  );

  pending = { scope, result, invalidate };
}

export async function takeOpening(request, signal) {
  if (!pending) return;
  const { scope, result, invalidate } = pending;
  pending = undefined;

  if (request !== path) return invalidate();
  signal.addEventListener("abort", () => invalidate(), { signal: scope.signal });

  const response = await result;

  if (scope.signal.aborted) return;
  scope.abort();

  if (response.error) throw response.error;

  return response;
}
