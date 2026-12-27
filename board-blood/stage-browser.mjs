// Run only with Wrangler dev on the dedicated loopback origin. No synthetic
// login: the private staging Worker owns the normal OAuth flow and cookies.
const origin = "http://127.0.0.1:8913";

export default {
  fetch(request, env) {
    const url = new URL(request.url);

    if (
      url.origin !== origin ||
      request.headers.get("Host") !== url.host ||
      !["GET", "HEAD", "POST"].includes(request.method) ||
      (request.method === "POST" && request.headers.get("Origin") !== origin)
    )
      return new Response(null, { status: 403 });
    const headers = new Headers();

    for (const key of ["Accept", "Content-Type", "Origin", "Range"]) {
      const value = request.headers.get(key);

      if (value) headers.set(key, value);
    }

    if (url.pathname === "/api/feed" && request.headers.get("X-Board-View") === "feed-v1")
      headers.set("X-Board-View", "feed-v1");

    const cookies = (request.headers.get("Cookie") ?? "")
      .split(/;\s*/)
      .filter((item) => /^__Host-board(?:-state|-return)?=/.test(item));

    if (cookies.length) headers.set("Cookie", cookies.join("; "));

    return env.BOARD.fetch(request.url, {
      method: request.method,
      headers,
      body: request.body,
      redirect: "manual",
    });
  },
};
