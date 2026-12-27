// Start the ordinary, authenticated feed read independently of the client
// module graph. Only this document's first unfiltered visit can consume it.
const path = "/api/feed?id=&q=&cursor=";
const app = document.querySelector("#app");
const status = document.querySelector("#status");
let pending;

async function open(signal) {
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

    // Native lazy loading may fetch several screenfuls ahead. Give the first
    // picture and the controls that bandwidth until the reader starts scrolling.
    function releaseImages() {
      for (const [image, src] of deferred) image.src = src;
      deferred.clear();
    }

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

    for (const image of fragment.querySelectorAll("article img")) {
      if (image === first) continue;
      deferred.set(image, image.getAttribute("src"));
      image.removeAttribute("src");
    }

    window.addEventListener("scroll", releaseImages, { once: true, passive: true, signal });

    for (const video of fragment.querySelectorAll("video")) {
      if (video !== first) video.preload = "none";
    }

    // Native links and GET search work while the interaction code downloads.
    const controls = fragment.querySelectorAll(
      'form:not([role="search"]):not([inert]), button:not([inert]), .player:not([inert])',
    );

    for (const control of controls) control.inert = true;
    app.setAttribute("aria-busy", "true");
    app.replaceChildren(fragment);
    status.replaceChildren();
    activate = () => {
      releaseImages();

      for (const control of controls) control.inert = false;

      for (const video of app.querySelectorAll('video[preload="none"]')) video.preload = "metadata";
      app.removeAttribute("aria-busy");
    };
  }

  return { status: response.status, body, activate };
}

export function loading(placeholder) {
  if (placeholder) {
    status.replaceChildren();
    app.innerHTML = placeholder;
  } else if (location.pathname === "/") {
    app.replaceChildren(document.querySelector("#feed-loading").content.cloneNode(true));
    status.textContent = "Loading latest memes…";
  } else {
    app.replaceChildren();
    status.textContent = "Loading The Board…";
  }
}

if (location.pathname === "/" && !location.search) {
  loading();
  const scope = new AbortController();
  const { signal } = scope;

  // The account may have changed in another tab before Wasm can bind refresh.
  // Revoke both completed and in-flight reads. Never unlock a discarded view.
  const invalidate = () => {
    scope.abort();
    pending = undefined;
    app.removeAttribute("aria-busy");
    loading();
  };

  window.addEventListener("focus", invalidate, { signal });
  document.addEventListener("visibilitychange", invalidate, { signal });

  // Compilation may finish after a rejected fetch.
  const result = open(AbortSignal.any([signal, AbortSignal.timeout(15000)])).catch((error) => ({
    error,
  }));

  pending = { scope, result, invalidate };
}

export async function takeOpening(request, signal) {
  if (!pending) return;
  const { scope, result, invalidate } = pending;
  pending = undefined;

  if (request !== path) return invalidate();
  signal.addEventListener("abort", invalidate, { signal: scope.signal });

  const response = await result;

  if (scope.signal.aborted) return;
  scope.abort();

  if (response.error) throw response.error;

  return response;
}
