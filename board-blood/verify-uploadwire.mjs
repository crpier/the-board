import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { bridge } from "./web/bridge.mjs";

const upload = bridge(
  new WebAssembly.Module(readFileSync(new URL("dist/uploads.wasm", import.meta.url))),
);

const { message } = upload;
const file = { type: "image/png", size: 23 };

await test("queue messages freeze titles and audience across chunks without native handles", () => {
  const { session } = message("batch-limits", { handoff: false });

  const send = message("queue-session", {
    state: session,
    event: "Submit",
    busy: false,
    warn: false,
    entries: 2,
  });

  const name = "<sample>🍐";
  let totals;

  for (const [position, uuid] of ["one", "two"].entries()) {
    const { state, html } = message("queue-item", { name, file, uuid, id: "" });
    assert.match(html, /&lt;sample&gt;🍐/);
    const rows = [{ state, choice: "hidden", title: " Title " }];
    const part = message("batch", { session: send.state, totals, cards: 2, rows });
    totals = part.totals;
    assert.deepEqual(part.transfers, [
      {
        position,
        index: position,
        fields: { submission: uuid, title: " Title ", visibility: "hidden" },
      },
    ]);
    const event = { Send: { fields: part.transfers[0].fields } };
    assert.equal(message("queue-event", { state, event, name, sending: true }).effect, "publish");
  }

  assert.match(
    message("jump-files", { offset: 1, total: 2, names: [name] }),
    /2 · &lt;sample&gt;🍐/,
  );
  assert.match(
    message("queue-item", { name, file: null, uuid: "three", id: "phone" }).html,
    /Shared file unavailable/,
  );
});

await test("transfer confirmation is distinct from a matching terminal progress reply", () => {
  assert.equal(
    message("transfer-view", { percent: 100, position: 1, total: 2 }).summary,
    "Confirming 2 of 2…",
  );
  assert.equal(message("transfer-view", { percent: 100 }).summary, "");
  const viewer = "owner";
  const id = "post";
  const raw = JSON.stringify({ viewer, rows: [{ id, status: "ready" }] });
  assert.equal(message("upload-progress", { viewer, id, raw }).path, "/meme/post");
  assert.equal(message("upload-progress", { viewer: "other", id, raw }), null);
  assert.equal(message("upload-progress", { viewer, id, raw: "not JSON" }), null);
});

await test("malformed upload messages reject wrong types and out-of-range jump chunks", () => {
  for (const [op, input] of Object.entries({
    "batch-limits": { handoff: "false" },
    "queue-item": { name: "sample", file: { ...file, size: "23" }, uuid: "one", id: "" },
    "jump-files": { offset: 1, total: 1, names: ["sample"] },
    "transfer-view": { percent: 0, total: 2 },
    "upload-progress": { viewer: "owner", id: "post" },
    "queue-session": {},
    "queue-event": {},
    "draft-event": {},
    batch: {},
    "receipt-poll": {},
  }))
    assert.throws(() => message(op, input), {
      name: "TypeError",
      message: `Invalid ${op} message`,
    });
});

await test("draft writes check the live revision and restoration never defaults a damaged record to public", () => {
  const owner = "draft-owner";
  const metadata = { title: "Demo", tagsText: "one,two", visibility: "hidden" };

  const edit = {
    expected: "",
    revision: "rev",
    metadata,
    file: { ...file, name: "sample", lastModified: 1 },
    unchanged: false,
  };

  assert.equal(message("draft-event", { event: "Load" }).effect, "restore");
  assert.equal(message("local-open", { Save: { owner } }).commands[0].Revision.key, owner);
  assert.equal(message("draft-snapshot", { record: null, blob: null }).open, false);
  const { commands } = message("draft-write", { owner, edit, current: null });
  const { record } = commands[0].Put;
  assert.equal(commands[1].PutFile.key, owner);
  assert.deepEqual(message("draft-snapshot", { record, blob: file }).metadata, metadata);
  assert.match(message("draft-snapshot", { record, blob: null }).error, /unavailable/);
  assert.match(
    message("draft-snapshot", { record: { ...record, file: undefined }, blob: null }).error,
    /unreadable/,
  );
  assert.match(message("draft-write", { owner, edit, current: "other" }).error, /Draft changed/);
  assert.throws(
    () => message("draft-write", { owner, edit: { ...edit, file: undefined }, current: null }),
    TypeError,
  );
  assert.throws(() => message("draft-snapshot", {}), TypeError);
});

await test("pending checks need a live matching share and no acceptance marker", () => {
  const check = {
    mode: "shared",
    receiptId: "pair",
    key: { id: "one", batchId: "pair" },
    marked: false,
  };

  assert.equal(message("pending-share", check), true);
  assert.equal(message("pending-share", { ...check, marked: true }), false);
  assert.equal(message("pending-share", { ...check, key: null }), false);
  assert.throws(() => message("pending-share", { ...check, marked: "false" }), TypeError);
  assert.equal(upload("pending-share", JSON.stringify(check), "extra"), "invalid");
});
