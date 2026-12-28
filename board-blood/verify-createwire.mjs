import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { bridge } from "./web/bridge.mjs";

const board = bridge(
  new WebAssembly.Module(readFileSync(new URL("dist/canvas.wasm", import.meta.url))),
);

await test("studio work resumes only on its original ticket and template", () => {
  const { session } = board.message("studio", { action: "reset", session: {} });
  const input = { action: "base", path: "/base/sample", size: 100, mime: "image/png" };
  const first = board.message("creator-work", { Begin: { session, input } });
  assert.equal(first.effect, "identify");
  const active = first.commands[0].Show.studio.session;
  const stage = { Decoded: { width: 100, height: 100 } };

  const resume = (session, templates) =>
    board.message("creator-work", {
      Resume: { session, templates, stage, source: first.source },
    });

  assert.equal(resume(active, ["sample"]).commands[2].Replace.path, input.path);
  assert.equal(resume(active, ["other"]).commands[1].Focus.target, "base");
  const left = board.message("studio", { action: "leave", session: active });
  assert.deepEqual(resume(left.session, ["sample"]).commands, []);
  assert.throws(() => board.message("studio", { action: "unknown", session }), TypeError);
  assert.throws(() => board.message("creator-work", { Resume: { session, stage } }), TypeError);
});

await test("publication freezes the first post while retrying the template receipt", () => {
  const session = { screen: "Review" };

  const request = {
    title: "Sample",
    tags: "",
    visibility: "hidden",
    submission: "sample",
    size: 125,
    local: true,
    contribute: true,
    templateName: "Base",
  };

  const submit = (source, action = "publish") =>
    board.message("creator-submit", { session, action, source });

  const advance = ({ state }, outcome) => board.message("publication", { state, outcome });
  const first = submit({ Draft: { request } });
  assert.equal(first.forms.length, 3);
  const confirm = advance(first, { Received: { raw: '{"staged":true}' } });
  assert.equal(confirm.action, "resume-meme");
  const post = { id: "sample", processing: true };
  const template = advance(confirm, { Received: { raw: JSON.stringify(post) } });
  assert.equal(template.action, "template");
  const partial = advance(template, { Failed: { code: "503", message: "retry" } });
  assert.equal(partial.mode, "skippable");
  const retained = { Retained: { state: partial.state } };
  assert.equal(submit(retained, "skip").mode, "accepted");
  const retry = submit(retained);
  assert.equal(retry.action, "resume-template");
  assert.deepEqual(retry.forms, []);
  const done = advance(retry, { Received: { raw: '{"id":"base","processing":false}' } });
  assert.equal(done.mode, "accepted");
  assert.deepEqual(done.state.post, post);
  assert.match(board.message("upload-receipt", post), /\/progress\/sample/);
  assert.throws(() => board.message("upload-receipt", { ...post, id: "../sample" }), TypeError);
  assert.throws(() => advance(partial, { Received: { raw: "{}" } }), TypeError);
  assert.throws(() => advance(first, { Failed: { code: 400 } }), TypeError);
  assert.throws(() => submit({ Draft: { request: { ...request, size: "125" } } }), TypeError);
});

await test("pointer messages capture subpixels and keep the original drag transform", () => {
  const state = { width: 500, height: 500, selected: 0, layers: [] };
  const { state: origin } = board.message("compose", { state, edit: "caption" });

  const point = {
    pointerId: 3,
    clientX: 225.25,
    clientY: 175.5,
    type: "pointerdown",
    isPrimary: true,
    button: 0,
  };

  const box = { left: 100, top: 50, width: 250, height: 250 };
  const pointer = (input) => board.message("creator-pointer", { origin, handle: false, ...input });
  const { start } = pointer({ point, box, active: null }).CaptureLayer;
  assert.equal(start.x, point.clientX);
  const move = { active: start, box: null, point: { ...point, type: "pointermove", clientX: 100 } };
  assert.equal(pointer(move).Apply.change.state.layers[0].x, 0);
  assert.equal(pointer({ ...move, point: { ...move.point, pointerId: 4 } }), null);
  assert.deepEqual(pointer({ ...move, point: { ...point, type: "lostpointercapture" } }), {
    Release: { restore: true },
  });
  assert.throws(() => pointer({ ...move, box }), TypeError);
  assert.throws(() => pointer({ ...move, point: { ...point, clientX: "100" } }), TypeError);
  assert.throws(() => board.message("compose", { state, edit: "unknown" }), TypeError);
  assert.throws(() => board.message("paint", { state }), TypeError);
});
