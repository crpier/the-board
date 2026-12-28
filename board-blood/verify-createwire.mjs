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
