import assert from "node:assert/strict";
import { test } from "node:test";

import browser from "./stage-browser.mjs";

const origin = "http://127.0.0.1:8913";
const host = new URL(origin).host;

await test("private staging bridge rejects other hosts and cross-origin writes before forwarding", async () => {
  const env = { BOARD: { fetch: () => assert.fail("unexpected remote call") } };

  for (const [url, method, headers] of [
    [origin, "GET", { host: "other.invalid" }],
    ["https://other.invalid", "GET", { host }],
    [origin, "POST", { host }],
    [origin, "POST", { host, origin: "https://other.invalid" }],
    [origin, "PUT", { host, origin }],
  ]) {
    const response = await browser.fetch(new Request(url, { method, headers }), env);
    assert.equal(response.status, 403);
  }
});

await test("private staging bridge preserves Board cookies, redirects and upload bytes", async () => {
  const body = new Uint8Array([0, 31, 255]);

  const request = new Request(`${origin}/api/publish`, {
    method: "POST",
    body,
    headers: {
      host,
      origin,
      "content-type": "application/octet-stream",
      cookie:
        "unrelated=example; __Host-board=synthetic; __Host-board-return=mock; __Host-board-other=extra",
      authorization: "example",
    },
  });

  const response = await browser.fetch(request, {
    BOARD: {
      async fetch(url, options) {
        assert.equal(url, request.url);
        assert.equal(options.redirect, "manual");
        assert.equal(options.method, "POST");
        assert.equal(
          options.headers.get("cookie"),
          "__Host-board=synthetic; __Host-board-return=mock",
        );
        assert.equal(options.headers.get("origin"), origin);
        assert.equal(options.headers.get("content-type"), "application/octet-stream");
        assert.equal(options.headers.has("authorization"), false);
        assert.deepEqual(new Uint8Array(await new Response(options.body).arrayBuffer()), body);

        return Response.redirect(`${origin}/upload`, 303);
      },
    },
  });

  assert.equal(response.status, 303);
});
