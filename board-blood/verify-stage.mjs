import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import browser from "./stage-browser.mjs";
import probe, { assets } from "./stage-probe.mjs";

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

await test("private staging probes can read precisely the release assets without client credentials", async () => {
  const dist = new URL("dist/", import.meta.url);

  const paths = readdirSync(dist, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => {
      const path = relative(fileURLToPath(dist), `${entry.parentPath}/${entry.name}`);

      return path === "index.html" ? "/" : `/${path}`;
    });

  assert.deepEqual([...assets].sort(), paths.sort());

  const env = {
    BOARD: {
      fetch(url, options) {
        assert.equal(options.headers.has("cookie"), false);

        return new Response(new URL(url).pathname);
      },
    },
  };

  for (const path of paths) {
    const response = await probe.fetch(
      new Request(origin + path, { headers: { cookie: "other=mock" } }),
      env,
    );

    assert.equal(await response.text(), path);
  }

  for (const path of ["/api/logout", "/client.mjs?extra=1", "/platform/unknown.mjs"]) {
    assert.equal((await probe.fetch(new Request(origin + path), env)).status, 404);
  }
});

await test("both staging paths exercise the opening feed without forwarding arbitrary headers", async () => {
  const url = origin + "/api/feed?id=&q=&cursor=";

  const env = {
    BOARD: {
      fetch(_, options) {
        return new Response(options.headers.get("X-Board-View"));
      },
    },
  };

  const request = new Request(url, { headers: { host, "X-Board-View": "feed-v1" } });

  for (const adapter of [browser, probe])
    assert.equal(await (await adapter.fetch(request, env)).text(), "feed-v1");
  const unknown = new Request(url, { headers: { host, "X-Board-View": "unknown" } });
  assert.equal(await (await browser.fetch(unknown, env)).text(), "");
});
