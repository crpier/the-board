import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

await test("creator Wasm measures graphemes once per caption and paints in layer order", async (t) => {
  // The creator module also imports the browser's motion preferences.
  globalThis.matchMedia = () => ({ matches: false });
  t.after(() => delete globalThis.matchMedia);
  const { canvasBridge } = await import("./web/creator.mjs");
  const wasm = new WebAssembly.Module(readFileSync(new URL("dist/creator.wasm", import.meta.url)));
  const calls = [];
  const advances = [];

  const board = canvasBridge(wasm, {
    canvas: { width: 2400, height: 600 },
    measureText(text) {
      if (this.font.startsWith("1000px")) advances.push(text);

      return { width: 502.75 };
    },
    strokeText(text) {
      calls.push(`stroke:${text}`);
    },
    fillText(text) {
      calls.push(`fill:${text}`);
    },
  });

  const state = board("creator-image", "decoded", 2400, 600);
  const [layer] = board.plan("compose", state, "caption", "", "").state.layers;
  const metrics = [];
  layer.text = "ß 👩‍💻👩‍💻\n\né";
  board.drawText(layer, metrics, 0);
  assert.deepEqual(advances, ["SS", "S", "👩‍💻👩‍💻", "👩‍💻", "", "É", " "]);
  assert.equal(metrics[0].ink, 502.75);
  calls.push("image");
  board.drawText(layer, metrics, 0);
  assert.equal(advances.length, 7);
  const painted = ["stroke:SS 👩‍💻👩‍💻", "fill:SS 👩‍💻👩‍💻", "stroke:", "fill:", "stroke:É", "fill:É"];
  assert.deepEqual(calls, [...painted, "image", ...painted]);

  for (const text of ["a ".repeat(1000), "a".repeat(2000)]) {
    calls.length = 0;
    board.drawText({ ...layer, text }, metrics, 0);
    assert.equal(
      calls
        .filter((call) => call.startsWith("fill:"))
        .join("")
        .replaceAll("fill:", "")
        .replaceAll(" ", ""),
      text.toUpperCase().replaceAll(" ", ""),
    );
  }
});
