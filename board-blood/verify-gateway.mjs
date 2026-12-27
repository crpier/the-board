import assert from "node:assert/strict";
import { test } from "node:test";

import gateway from "./gateway.mjs";

await test("public gateway forwards the original request only on the configured origin", async () => {
  const origin = "https://board.example";
  const forwarded = [];
  const response = new Response(null, { status: 303, headers: { Location: "/" } });

  const env = {
    APP_ORIGIN: origin,
    BOARD: {
      fetch(request) {
        forwarded.push(request);

        return response;
      },
    },
  };

  for (const other of ["http://board.example", "https://other.example", `${origin}:8443`]) {
    assert.equal((await gateway.fetch(new Request(other), env)).status, 404);
  }

  assert.equal(forwarded.length, 0);

  for (const request of [
    new Request(`${origin}/callback?state=synthetic`),
    new Request(`${origin}/media/post/example`, { headers: { Range: "bytes=-128" } }),
    new Request(`${origin}/api/publish`, { method: "POST", body: "synthetic" }),
  ]) {
    assert.equal(await gateway.fetch(request, env), response);
    assert.equal(forwarded.pop(), request);
  }
});
