import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { bridge } from "./web/bridge.mjs";

const worker = new WebAssembly.Module(readFileSync(new URL("server/worker.wasm", import.meta.url)));

await test("multipart continuations reject native results for a different step", () => {
  const board = bridge(worker);

  const { form } = board.message("http", {
    method: "POST",
    path: "/api/publish",
    viewer: "owner",
    admin: 0,
    origin: "",
    legacy: "",
    app: "",
    optimized: true,
    length: "100",
    params: { q: "", format: "", cursor: "", id: "" },
  });

  const resume = (next, result) => board.message("http-event", { next, result });
  assert.equal(resume(form.next, "oversized").reply.response.status, 400);
  assert.throws(() => resume(form.next, { run: { changes: 1 } }), /Invalid http-event/);
  const fields = [{ key: "visibility", value: "public" }];
  const upload = { files: 1, named: true, uuid: "post", fields };
  assert.throws(() => resume(form.next, { form: { ...upload, files: "1" } }), /Invalid http-event/);
  const { inspect } = resume(form.next, { form: upload });
  assert.throws(() => resume(inspect.next, "stored"), /Invalid http-event/);

  const { classify } = resume(inspect.next, {
    inspect: { mime: "image/png", size: 42, prefix: "89504e470d0a1a0a0000000d", key: "new" },
  });

  assert.equal(resume(classify.next, { classify: { mime: null } }).reply.response.status, 400);
  assert.throws(
    () => resume(classify.next, { verify: { digest: "wrong-step" } }),
    /Invalid http-event/,
  );
});

await test("entry checks use Boolean origin and cookie facts, not truthy strings", () => {
  const board = bridge(worker);
  const request = { method: "POST", path: "/api/logout", sameOrigin: false, hasCookie: true };
  assert.equal(board.message("entry", request).reject.status, 403);
  assert.throws(() => board.message("entry", { ...request, sameOrigin: "false" }), /Invalid entry/);
  assert.ok(board.message("entry", { ...request, sameOrigin: true }).logout);
});
