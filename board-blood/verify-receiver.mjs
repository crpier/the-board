import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

await test("installed receivers can still save phone shares without imports", () => {
  const module = new WebAssembly.Module(
    readFileSync(new URL("dist/creator.wasm", import.meta.url)),
  );

  assert.deepEqual(WebAssembly.Module.imports(module), []);
  const api = new WebAssembly.Instance(module).exports;
  api.__wasm_call_ctors?.();

  function receive(args, capacity = 8192) {
    const bytes = new TextEncoder().encode(JSON.stringify(args));
    const input = api.blood_alloc(bytes.length, 16) >>> 0;
    const output = api.blood_alloc(capacity, 16) >>> 0;

    try {
      new Uint8Array(api.memory.buffer, input, bytes.length).set(bytes);
      const length = api.board_dispatch(input, bytes.length, output, capacity);
      assert.ok(length <= capacity);

      return new TextDecoder().decode(new Uint8Array(api.memory.buffer, output, length));
    } finally {
      api.blood_free(output, capacity);
      api.blood_free(input, bytes.length);
    }
  }

  const policy = ["share-policy", "multipart/form-data; boundary=a", "true"];
  assert.equal(receive(policy, 1), "");
  assert.equal(JSON.parse(receive(policy)).field, "files");
  const file = { id: "sample", name: "file.png", type: "image/png", size: 12 };
  const raw = receive(["receive", "[]", "batch", "1", JSON.stringify([file])]);
  const receipt = JSON.parse(raw);
  assert.equal(receipt.destination, "/upload?share=sample");
  assert.equal(receipt.entries[0].name, file.name);
  assert.match(receive(["share-failure", "offline"]), /No files were published/);
  assert.equal(receive(["query", "feed"]), "");
});
