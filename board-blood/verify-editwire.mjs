import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { bridge } from "./web/bridge.mjs";

const board = bridge(
  new WebAssembly.Module(readFileSync(new URL("dist/board.wasm", import.meta.url))),
);

const post = {
  id: "post",
  created: 1,
  title: "First",
  author: "owner",
  name: "Owner",
  kind: "video",
  visibility: "public",
  tags: "",
  description: "clip",
  transcript: "",
  ocr: "",
  ai_tags: "",
  indexed: 1,
  corrected: 0,
  revision: 1,
  provider: "",
  model: "",
  safety: "",
  reported: 0,
  alternates: 0,
  original: "",
};

await test("details guard and conflict refresh use the authorized baseline and preserve the draft", () => {
  const { id, author: viewer } = post;
  const { start } = board.message("details-mount", { id });
  const local = { title: "Draft 🌲", tags: "" };
  const send = (session, event, rows, status) =>
    board.message("details-event", {
      session,
      input: { id, local, viewer, event, status },
      rows,
    });
  const loaded = send(start.session, "loaded", [post]);
  assert.equal(send(loaded.session, "departure"), "confirm");
  const saving = send(loaded.session, "submit");
  assert.equal(saving.session.pending.title, local.title);
  assert.equal(saving.session.pending.old_title, post.title);
  const refreshing = send(saving.session, "failed", undefined, 409);
  assert.equal(send(refreshing.session, "departure"), "wait");
  const denied = send(refreshing.session, "loaded", [{ ...post, author: "other" }]);
  assert.equal(denied.session.base.title, post.title);
  assert.equal(send(denied.session, "departure"), "confirm");
  const conflict = send(refreshing.session, "loaded", [{ ...post, title: "New" }]);
  assert.equal(conflict.session.phase, "conflict");
  assert.equal(send(conflict.session, "mine").session.base.title, "New");
});

await test("details reject malformed records and extra positional arguments", () => {
  assert.throws(() => board.message("details-mount", "post"), /Invalid details-mount/);
  assert.throws(
    () => board.message("details-event", { session: {}, input: { event: "edit" } }),
    /Invalid details-event/,
  );
  assert.equal(board("details-event", "{}", "{}"), "invalid");
});
