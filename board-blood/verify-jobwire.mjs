import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { bridge } from "./web/bridge.mjs";

const board = bridge(
  new WebAssembly.Module(readFileSync(new URL("server/worker.wasm", import.meta.url))),
);

const job = { id: "post", revision: 3, kind: "video", lease: "claim" };

await test("upload wakes cannot schedule scans; scan pages retain their original guard", () => {
  const wake = { trigger: "upload", scan: "dedicated", index: true, optimize: true };
  const tasks = board.message("maintenance", wake);
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].lease.workers, 1);
  assert.throws(
    () => board.message("maintenance", { ...wake, optimize: "true" }),
    /Invalid maintenance message/,
  );
  assert.equal(board("maintenance", JSON.stringify(wake), "extra"), "invalid");

  const page = { cursor: "next", state: { due: 7, cursor: "old" }, truncated: true };
  assert.deepEqual(board.message("scan-writes", page).values, {
    cursor: "old",
    due: 7,
    next: "next",
  });
  assert.throws(
    () => board.message("scan-writes", { ...page, cursor: "" }),
    /Invalid scan-writes message/,
  );
});

await test("delivery preserves the lease across storage and rejects mistyped measurements", () => {
  const request = {
    contentLength: "123",
    nonce: "fresh",
    job,
    fingerprint: "",
    ok: true,
    contentType: "video/mp4",
  };

  const [retire, store, verify] = board.message("delivery-plan", request);
  assert.equal(retire.run.values.key, store.store.key);
  const check = { hex: "000000186674797069736f6d", state: verify.verify.state, size: 123 };
  const { values } = board.message("delivery-check", check);
  assert.equal(values.key, store.store.key);
  assert.equal(values.lease, job.lease);
  assert.equal(values.revision, job.revision);
  assert.throws(
    () => board.message("delivery-check", { ...check, size: "123" }),
    /Invalid delivery-check message/,
  );
  assert.throws(
    () => board.message("delivery-plan", { ...request, job: { ...job, lease: undefined } }),
    /Invalid delivery-plan message/,
  );
});

await test("index requests use typed counts and Files only accepts an approved origin", () => {
  const request = { count: 1, job, model: "sample.1", vocabulary: "[]" };
  assert.deepEqual(board.message("inference", request).commit, { job, model: request.model });
  assert.throws(
    () => board.message("inference", { ...request, count: "1" }),
    /Invalid inference message/,
  );

  const target = {
    path: "/upload/v1beta/files",
    origin: "https://model.invalid",
    ok: true,
    mime: "video/mp4",
  };

  const { state } = board.message("send-file", target);
  assert.throws(
    () => board.message("send-file", { ...target, origin: "https://other.invalid" }),
    /Invalid send-file message/,
  );
  const text = JSON.stringify({ file: { name: "files/test", state: "PROCESSING" } });
  assert.equal(board.message("file-event", { state, text }).poll.next.delay, 2000);
  assert.throws(
    () => board.message("file-event", { state: JSON.stringify(state), text }),
    /Invalid file-event message/,
  );
});

await test("storage distinguishes missing objects from malformed ranges without transferring a body", () => {
  const read = { partial: { header: "bytes=-3" } };
  const range = board.message("requested-bytes", { header: read.partial.header, size: 9 });
  assert.deepEqual(range, { offset: 6, length: 3 });
  const deliver = (object) => board.message("storage-delivery", { read, object });
  assert.equal(deliver({ size: 9, range }).status, 206);
  assert.equal(deliver(null).status, 404);
  const malformed = deliver({ size: 9, range: { offset: -1 } });
  assert.equal(malformed.status, 502);
  assert.equal(malformed.body, false);
});

await test("codec and processor share the operation allowlist", () => {
  const mime = "image/gif";
  const operation = "gif-frames";
  const processor = board.message("processor", { mime, operation });
  const path = new URL(processor.endpoint).pathname;
  const codec = board.message("codec", { path, mime, method: processor.method });
  assert.equal(codec.target, "http://codec/gif-frames");
  assert.deepEqual(codec.request.headers, processor.headers);
  assert.equal(board.message("codec", { method: "POST", path: "/health", mime }), 404);
  assert.throws(
    () => board.message("processor", { mime, operation: "health" }),
    /Invalid processor message/,
  );
});
