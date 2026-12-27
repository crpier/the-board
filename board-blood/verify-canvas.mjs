import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

await test("creator Wasm measures graphemes once per caption and paints in layer order", async (t) => {
  // The creator module also imports the browser's motion preferences.
  globalThis.matchMedia = () => ({ matches: false });
  t.after(() => delete globalThis.matchMedia);
  const { canvasBridge } = await import("./web/creator.mjs");
  const wasm = new WebAssembly.Module(readFileSync(new URL("dist/canvas.wasm", import.meta.url)));
  const calls = [];
  const advances = [];

  const ctx = {
    drawImage(image, ...box) {
      assert.deepEqual(box, [1, 2, 3, 4]);
      calls.push(image);
    },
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
  };

  const board = canvasBridge(wasm, ctx, new Map([["bitmap", "image"]]));

  const display = JSON.stringify({ width: 2400, height: 600, coarse: false });
  const base = board("creator-image", "decoded", 2400, 600);
  const { state } = board.plan("compose", base, JSON.stringify("caption"));
  const [layer] = state.layers;
  layer.text = "ß 👩‍💻👩‍💻\n\né";
  const view = board.paint(state, display);
  assert.deepEqual(advances, ["SS", "S", "👩‍💻👩‍💻", "👩‍💻", "", "É", " "]);
  assert.ok(view.detail.source[2] >= 503 && view.detail.source[2] < layer.width);
  assert.ok(layer.text.startsWith("ß"));
  assert.equal(view.detail.source[3], layer.height);
  state.layers.push({ ...layer, image: "bitmap", x: 1, y: 2, width: 3, height: 4 });
  board.paint(state, display);
  assert.equal(advances.length, 7);
  const painted = ["stroke:SS 👩‍💻👩‍💻", "fill:SS 👩‍💻👩‍💻", "stroke:", "fill:", "stroke:É", "fill:É"];
  assert.deepEqual(calls, [...painted, ...painted, "image"]);

  for (const text of ["a ".repeat(1000), "a".repeat(2000)]) {
    calls.length = 0;
    layer.text = text;
    board.paint(state, display);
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
