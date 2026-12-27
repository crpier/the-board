// Loopback-only test harness. Do not forward browser cookies, headers or arbitrary URLs.
export const assets = [
  "/account.mjs",
  "/anton-license.txt",
  "/anton.woff2",
  "/blood-dom.mjs",
  "/blood-web-license.txt",
  "/board.wasm",
  "/bridge.mjs",
  "/canvas.wasm",
  "/client.mjs",
  "/creator.mjs",
  "/creator.wasm",
  "/crop.mjs",
  "/details.mjs",
  "/editor-session.mjs",
  "/favicon.ico",
  "/",
  "/inter-license.txt",
  "/inter.woff2",
  "/interactions.mjs",
  "/islands.mjs",
  "/islands.wasm",
  "/manifest.webmanifest",
  "/motion.mjs",
  "/navigation.mjs",
  "/opening.mjs",
  "/platform/dom.mjs",
  "/platform/effects.mjs",
  "/platform/keyboard.mjs",
  "/platform/modal.mjs",
  "/platform/runtime.mjs",
  "/preferences.mjs",
  "/pwa-192.png",
  "/pwa-512.png",
  "/runtime.mjs",
  "/share-worker.mjs",
  "/space-mono-700.woff2",
  "/space-mono-license.txt",
  "/space-mono.woff2",
  "/still.mjs",
  "/storage.mjs",
  "/styles.css",
  "/suggestions.mjs",
  "/uploads.mjs",
  "/uploads.wasm",
  "/video.mjs",
];

const opening = "/api/feed?id=&q=&cursor=";

const checks = new Set([
  ...assets,
  opening,
  "/api/search?q=example",
  "/api/meme?id=p0",
  "/api/meme?id=p1",
  "/media/post/p0?v=0",
  "/media/post/p1?v=0",
  "/meme/p0",
]);

export default {
  fetch(request, env) {
    const { pathname, search } = new URL(request.url);
    const path = pathname + search;

    if (request.method !== "GET" || !checks.has(path)) return new Response(null, { status: 404 });

    const headers = new Headers();

    if (path === opening) headers.set("X-Board-View", "feed-v1");

    return env.BOARD.fetch("https://staging.invalid" + path, { headers, redirect: "manual" });
  },
};
