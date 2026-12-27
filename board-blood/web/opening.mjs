// Start the ordinary, authenticated feed read independently of the client
// module graph. Only this document's first unfiltered visit can consume it.
const path = "/api/feed?id=&q=&cursor=";
const app = document.querySelector("#app");
let pending;
let controls = [];
const deferred = new Map();

// Native lazy loading may fetch several screenfuls ahead. Give the first
// picture and the controls that bandwidth until the reader starts scrolling.
function releaseImages() {
  window.removeEventListener("scroll", releaseImages);

  for (const [image, src] of deferred) image.src = src;
  deferred.clear();
}

async function open(signal) {
  const response = await fetch(path, {
    headers: { "X-Board-View": "feed-v1" },
    mode: "same-origin",
    redirect: "error",
    priority: "high",
    signal,
  });

  const body = response.ok ? await response.json() : null;
  signal.throwIfAborted();
  const view = body?.view;

  if (view) {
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

    window.addEventListener("scroll", releaseImages, { once: true, passive: true });

    for (const video of fragment.querySelectorAll("video")) {
      if (video !== first) video.preload = "none";
    }

    // Native links and GET search work while the interaction code downloads.
    controls = fragment.querySelectorAll(
      'form:not([role="search"]):not([inert]), button:not([inert]), .player:not([inert])',
    );

    for (const control of controls) control.inert = true;
    app.setAttribute("aria-busy", "true");
    app.replaceChildren(fragment);
    document.querySelector("#status").replaceChildren();
  }

  return { status: response.status, body, mounted: Boolean(view) };
}

if (location.pathname === "/" && !location.search) {
  app.append(document.querySelector("#feed-loading").content.cloneNode(true));
  document.querySelector("#status").textContent = "Loading latest memes…";
  const scope = new AbortController();
  const result = open(AbortSignal.any([scope.signal, AbortSignal.timeout(15000)]));
  // Compilation may finish after a rejected fetch.
  result.catch(() => {});
  pending = { scope, result };
}

export function takeOpening(request, signal) {
  if (!pending) return;
  const { scope, result } = pending;
  pending = undefined;

  if (request === path) {
    signal.addEventListener("abort", () => scope.abort(), { once: true });

    return result;
  }

  scope.abort();
  finishOpening();
  app.replaceChildren();
}

export function finishOpening() {
  releaseImages();

  for (const control of controls) control.inert = false;
  controls = [];

  for (const video of app.querySelectorAll('video[preload="none"]')) video.preload = "metadata";
  app.removeAttribute("aria-busy");
}
