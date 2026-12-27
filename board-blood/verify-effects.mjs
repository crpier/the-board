import assert from "node:assert/strict";
import { test } from "node:test";

import { readScope, runEffects } from "./platform/effects.mjs";

await test("effects start immediately and cancellation drops both late values and failures", async () => {
  for (const settle of ["resolve", "reject"]) {
    const request = Promise.withResolvers();
    const scope = new AbortController();
    let started = false;

    const handlers = {
      read() {
        started = true;

        return request.promise;
      },
    };

    const result = runEffects({ effect: "read" }, handlers, assert.fail, scope.signal);
    assert.ok(started);
    scope.abort();
    request[settle]("late");
    assert.equal(await result, undefined);
    assert.equal(
      await runEffects({ effect: "read" }, { read: assert.fail }, assert.fail, scope.signal),
      undefined,
    );
  }
});

await test("only registered capabilities run and transition errors are not retried", async () => {
  const failure = Error("offline");
  const events = [];

  const handlers = {
    read() {
      throw failure;
    },
    recover: () => "ready",
  };

  const final = await runEffects({ effect: "read" }, handlers, ({ effect }, outcome, value) => {
    events.push([effect, outcome, value]);

    return { effect: outcome === "error" ? "recover" : "" };
  });

  assert.deepEqual(events, [
    ["read", "error", failure],
    ["recover", "ok", "ready"],
  ]);
  assert.equal(final.effect, "");
  await assert.rejects(runEffects({ effect: "toString" }, handlers, assert.fail), /Unbound effect/);
  await assert.rejects(
    runEffects({ effect: "recover" }, handlers, () => {
      throw failure;
    }),
    failure,
  );
});

await test("a superseded read completing last cannot mount over its replacement", async () => {
  const scope = readScope();
  const first = Promise.withResolvers();
  const mounted = [];

  function read(request) {
    return runEffects(
      { effect: "request" },
      {
        request: () => request,
        mount: ({ value }) => mounted.push(value),
      },
      ({ effect }, outcome, value) => {
        assert.equal(outcome, "ok");

        return { effect: effect === "request" ? "mount" : "", value };
      },
      scope.start(),
    );
  }

  const old = read(first.promise);
  await read(Promise.resolve("new"));
  first.resolve("old");
  assert.equal(await old, undefined);
  assert.deepEqual(mounted, ["new"]);
  assert.equal(scope.signal.aborted, false);
});
