import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { test } from "node:test";

import { postForm } from "./platform/effects.mjs";

const endpoints = { save: "/items" };
const plan = { endpoint: "save", fields: { owner: "author" }, timeout: 0, decode: "json" };

await test("multipart keeps native parts, replaces authoritative fields and decodes once", async () => {
  const form = new FormData();
  const file = new File(["sample"], "sample.txt");
  form.append("file", file);
  form.append("owner", "old");
  form.append("owner", "duplicate");
  const { signal } = new AbortController();

  const { value } = await postForm(endpoints, plan, form, {
    signal,
    send(path, options) {
      assert.equal(path, "/items");
      assert.deepEqual(options, { method: "POST", body: form, signal, redirect: "error" });
      assert.equal(options.body.get("file"), file);
      assert.deepEqual(options.body.getAll("owner"), ["author"]);

      return Response.json({ accepted: true });
    },
  });

  assert.deepEqual(value, { accepted: true });
});

await test("invalid bindings, unknown decoders and aborted posts never send; malformed receipts never retry", async () => {
  let calls = 0;

  function post(changes, signal) {
    return postForm(endpoints, { ...plan, ...changes }, new FormData(), {
      signal,
      send() {
        calls++;

        return new Response("broken");
      },
    });
  }

  await assert.rejects(post({ endpoint: "constructor" }), /Unbound endpoint/);
  await assert.rejects(post({ decode: "blob" }), /Unknown decoder/);
  await assert.rejects(post({}, AbortSignal.abort()), { name: "AbortError" });
  assert.equal(calls, 0);
  await assert.rejects(post({}), SyntaxError);
  assert.equal(calls, 1);
});

await test("native progress and deadlines preserve receipts, HTTP errors and cancellation", async (t) => {
  const calls = [];
  const updates = [];
  const control = new AbortController();

  globalThis.XMLHttpRequest = class {
    upload = {};
    open(method, path) {
      assert.deepEqual([method, path], ["POST", "/items"]);
    }
    send(body) {
      assert.equal(body.get("owner"), "author");
      assert.equal(this.timeout, 500);
      calls.push(this);
    }
    abort() {
      this.onabort();
    }
    getAllResponseHeaders() {
      return "Content-Type: application/json\r\nX-Receipt: saved:123\r\n";
    }
  };
  t.after(() => delete globalThis.XMLHttpRequest);

  function post() {
    return postForm(endpoints, { ...plan, decode: "text", timeout: 500 }, new FormData(), {
      signal: control.signal,
      progress: (percent) => updates.push(percent),
    });
  }

  const receipt = post();
  const [xhr] = calls;
  xhr.upload.onprogress({ lengthComputable: false });
  xhr.upload.onprogress({ lengthComputable: true, loaded: 2, total: 3 });
  assert.deepEqual(updates, [67]);
  xhr.status = 200;
  xhr.responseText = "raw receipt";
  xhr.onload();
  assert.equal((await receipt).value, "raw receipt");

  const failed = post();
  calls[1].status = 400;
  calls[1].responseText = '{"error":"missing"}';
  calls[1].onload();
  const { response } = await failed;
  assert.equal(response.status, 400);
  assert.equal(response.headers.get("X-Receipt"), "saved:123");
  assert.deepEqual(await response.json(), { error: "missing" });

  const timed = post();
  calls[2].ontimeout();
  await assert.rejects(timed, { name: "TimeoutError" });
  assert.equal(getEventListeners(control.signal, "abort").length, 0);
  const stopped = post();
  control.abort(Error("cancelled"));
  await assert.rejects(stopped, control.signal.reason);
  assert.equal(calls.length, 4);
});
