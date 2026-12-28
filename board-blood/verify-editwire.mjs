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

const source = { left: 0, top: 0, width: 400, height: 200 };
const view = { left: 0, top: 0, width: 100, height: 100 };

await test("crop events scale pointer samples from measured CSS boxes and roll back interrupted drags", () => {
  const { initial } = board.message("crop-mount", source);
  const send = (state, event) => board.message("crop-session", { state, event });

  const point = {
    type: "pointerdown",
    pointerId: 5,
    clientX: 10,
    clientY: 20,
    isPrimary: true,
    button: 0,
  };

  const hits = [{ grip: "w", box: view }];
  const captured = send(initial.state, { Grab: { point, hits, box: view } });
  assert.equal(captured.handled, true);

  const moved = send(captured.state, {
    Pointer: { point: { ...point, type: "pointermove", clientX: 13.25 } },
  });

  assert.equal(moved.state.selection.rect.left, 13);
  assert.deepEqual(send(moved.state, "Blur").state.selection, initial.state.selection);
});

await test("crop geometry uses named anchors; skipped animation remains a valid null reply", () => {
  const zoom = { picture: source, view, next: source, rect: source, source, previous: 1 };
  assert.deepEqual(board.message("crop-view", { Zoom: zoom }), {
    left: 150,
    top: 50,
    behavior: "auto",
  });
  const motion = { kind: "resize", prior: view, end: view, box: view, rect: source };
  assert.equal(board.message("crop-animation", motion), null);
  assert.throws(
    () => board.message("crop-animation", { ...motion, end: null }),
    /Invalid crop-animation/,
  );
  assert.throws(
    () => board.message("crop-view", { Zoom: { ...zoom, view: undefined } }),
    /Invalid crop-view/,
  );
  const { initial } = board.message("crop-mount", source);
  assert.throws(
    () => board.message("crop-session", { state: initial.state, event: "bogus" }),
    /Invalid crop-session/,
  );
  assert.throws(() => board.message("crop-mount", { ...source, width: 0 }), /Invalid crop-mount/);
  assert.equal(board("crop-session", "{}", "{}"), "invalid");
});
