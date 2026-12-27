import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { bridge } from "./web/bridge.mjs";

const upload = bridge(
  new WebAssembly.Module(readFileSync(new URL("dist/uploads.wasm", import.meta.url))),
);

const png = { type: "image/png", size: 1024 };
const snapshot = (record) => upload.page(JSON.stringify(record));

await test("large receipts stay atomic across accumulated inbox scans and manual recovery", () => {
  const rows = [];

  const review = (mode, active = [], markers = []) =>
    snapshot({ Review: { payload: { mode, receiptId: "first", active }, rows, markers } });

  for (const batch of ["first", "second", "third"]) {
    const name = "a".repeat(160) + ".png";
    const files = Array.from({ length: 7000 }, () => ({ id: crypto.randomUUID(), name, ...png }));
    const payload = { batch, files };
    const commit = JSON.parse(snapshot({ Receive: { payload, rows, now: 1700000000000 } }));
    assert.equal(commit.response.status, 303);
    assert.equal(commit.response.headers.Location, `/upload?shared=${batch}`);
    assert.equal(commit.commands.length, files.length);

    for (const { Insert } of commit.commands) {
      const { entry, index } = Insert;
      assert.equal(entry.id, files[index].id);
      assert.equal(entry.order, index);
      rows.push(entry);
    }
  }

  assert.ok(JSON.stringify(rows).length > 6 * 1024 * 1024);
  assert.throws(
    () => upload("inbox", "manual", "", JSON.stringify(rows), "[]", "[]"),
    /input too large/,
  );
  rows.reverse();
  const { pending } = JSON.parse(review("manual"));

  for (const batch of ["first", "second", "third"]) assert.ok(pending.includes(`?shared=${batch}`));
  assert.equal(pending.match(/<a /g).length, 3);
  const { commands } = JSON.parse(review("shared"));
  assert.equal(commands.length, 7000);

  for (const [order, command] of commands.entries()) {
    const { index, key } = command.ReadFile;
    assert.equal(rows[index].id, key);
    assert.equal(rows[index].batchId, "first");
    assert.equal(rows[index].order, order);
  }

  const last = rows.at(-1);

  const active = [
    { id: last.id, accepted: false },
    { id: "gone", accepted: false },
  ];

  const resumed = JSON.parse(review("shared", active));
  assert.equal(resumed.commands.length, 6999);
  assert.deepEqual(resumed.remove, [1]);
  last.order = 6999;
  assert.equal(review("shared", [], [last.id]), "Pending phone share metadata is unreadable.");
});

await test("a large body check retains mismatched positions and a multi-slice reply retains UTF-8", () => {
  const bodies = Array(30000).fill({ ...png, blob: png });
  bodies[25000] = { ...png, blob: null };
  const available = JSON.parse(snapshot({ Bodies: { bodies } }));
  assert.equal(available.length, bodies.length);
  assert.deepEqual(available.slice(24999, 25002), [true, false, true]);

  const name = "🍐".repeat(256);
  const files = Array.from({ length: 16000 }, (_, i) => ({ ...png, name, id: `id${i}` }));
  const raw = snapshot({ Receive: { rows: [], now: 1, payload: { batch: "all", files } } });
  assert.ok(Buffer.byteLength(raw) > 16 * 1024 * 1024);
  const { commands } = JSON.parse(raw);
  assert.equal(commands.length, files.length);
  assert.ok(commands.every(({ Insert }) => Insert.entry.name === name));
});
