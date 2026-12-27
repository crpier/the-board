// Loopback-only test harness. Do not forward browser cookies, headers or arbitrary URLs.
const checks = new Set([
  "/api/search?q=example",
  "/api/meme?id=p0",
  "/api/meme?id=p1",
  "/media/post/p0?v=0",
  "/media/post/p1?v=0",
  "/meme/p0",
  "/board.wasm",
]);

export default {
  fetch(request, env) {
    const { pathname, search } = new URL(request.url);
    const path = pathname + search;

    if (request.method !== "GET" || !checks.has(path)) return new Response(null, { status: 404 });

    return env.BOARD.fetch("https://staging.invalid" + path);
  },
};
