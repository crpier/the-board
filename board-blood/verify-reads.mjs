import assert from "node:assert/strict";
import { test } from "node:test";

import { getJson, readScope, runEffects } from "./platform/effects.mjs";

const endpoints = { items: "/v1/items" };
const plan = { endpoint: "items", query: { term: "a & b", page: "2" }, timeout: 5000 };

await test("GET binds only local endpoint names and encodes query values", async () => {
  const signal = readScope().start();

  for (const endpoint of ["constructor", "https://example.invalid", "/v1/items"]) {
    await assert.rejects(
      getJson(endpoints, { ...plan, endpoint }, signal, assert.fail),
      /Unbound endpoint/,
    );
  }

  const value = await getJson(endpoints, plan, signal, (url, init) => {
    assert.equal(url, "/v1/items?term=a+%26+b&page=2");
    assert.equal(init.redirect, "error");
    assert.equal(init.signal.aborted, false);

    return Response.json([1]);
  });

  assert.deepEqual(value, [1]);
});

await test("HTTP and JSON failures reject the read", async () => {
  const signal = readScope().start();
  await assert.rejects(
    getJson(endpoints, plan, signal, () => new Response(null, { status: 503 })),
    /503/,
  );
  await assert.rejects(
    getJson(endpoints, plan, signal, () => new Response("broken")),
    SyntaxError,
  );
});

await test("superseding a read during JSON parsing drops its result even if the body ignores abort", async () => {
  const scope = readScope();
  const signal = scope.start();
  const started = Promise.withResolvers();
  const body = Promise.withResolvers();

  const send = (_, init) => ({
    ok: true,
    json() {
      started.resolve(init.signal);

      return body.promise;
    },
  });

  const result = runEffects(
    { effect: "read" },
    { read: () => getJson(endpoints, plan, signal, send) },
    assert.fail,
    signal,
  );

  const read = await started.promise;
  scope.start();
  assert.ok(read.aborted);
  body.resolve("stale");
  assert.equal(await result, undefined);
  await assert.rejects(getJson(endpoints, plan, signal, assert.fail), { name: "AbortError" });
});

await test("timeout during parsing fails an otherwise current read", async () => {
  const signal = readScope().start();

  const send = () => ({
    ok: true,
    json: () => new Promise((resolve) => setTimeout(resolve, 10)),
  });

  await assert.rejects(getJson(endpoints, { ...plan, timeout: 1 }, signal, send), {
    name: "TimeoutError",
  });
  assert.equal(signal.aborted, false);
});
