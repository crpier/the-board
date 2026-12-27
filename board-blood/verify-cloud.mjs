import assert from "node:assert/strict";
import test from "node:test";

import { bindD1, r2Response } from "./platform/cloudflare.mjs";

await test("D1 binds ordered occurrences, preserving null and literal user text", () => {
  const db = {
    prepare(sql) {
      return { bind: (...params) => ({ sql, params }) };
    },
  };

  const template = { sql: "SELECT ?, ?, ?", slots: ["item", "optional", "item"] };
  const item = "' :optional ?";

  assert.deepEqual(bindD1(db, template, { optional: null, item }), {
    sql: template.sql,
    params: [item, null, item],
  });
});

await test("D1 rejects absent, inherited and undefined values before prepare", () => {
  const db = { prepare: () => assert.fail("unexpected prepare") };
  const template = { sql: "SELECT ?", slots: ["item"] };

  for (const bindings of [{}, Object.create({ item: 1 }), { item: undefined }]) {
    assert.throws(() => bindD1(db, template, bindings), /Missing item/);
  }
});

await test("R2 hands the stream to the response without buffering or cancellation", async () => {
  let canceled = false;

  const body = new ReadableStream({
    cancel: () => {
      canceled = true;
    },
  });

  const response = await r2Response({ body }, () => ({ status: 206, body: true }));

  assert.equal(response.status, 206);
  assert.equal(response.body, body);
  assert.equal(canceled, false);
  await response.body.cancel();
  assert.equal(canceled, true);
});

await test("R2 cancels bodyless deliveries and failed handoffs", async () => {
  let cancellations = 0;
  const object = () => ({ body: new ReadableStream({ cancel: () => cancellations++ }) });

  for (const status of [200, 416, 502]) {
    const response = await r2Response(object(), () => ({ body: false, status }));

    assert.equal(response.status, status);
    assert.equal(response.body, null);
  }

  await assert.rejects(
    r2Response(object(), () => JSON.parse("invalid")),
    SyntaxError,
  );
  await assert.rejects(
    r2Response(object(), () => ({ status: 999, body: true })),
    RangeError,
  );
  assert.equal(cancellations, 5);
});
