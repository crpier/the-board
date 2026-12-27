import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { listboxKeys } from "./platform/keyboard.mjs";
import { bridge } from "./web/bridge.mjs";

const board = bridge(
  new WebAssembly.Module(readFileSync(new URL("dist/board.wasm", import.meta.url))),
);

await test("listbox snapshots drive native cancellation, selection and acceptance through Blood", () => {
  const events = [];
  const input = new EventTarget();
  input.ownerDocument = { activeElement: input };
  const attributes = new Map();
  input.setAttribute = (name, value) => attributes.set(name, value);
  input.removeAttribute = (name) => attributes.delete(name);
  input.blur = () => events.push("blur");

  const children = ["first", "last"].map((id) => ({
    id,
    click: () => events.push(`click ${id}`),
    scrollIntoView: ({ block }) => events.push(`${block} ${id}`),
  }));

  const list = { children, scrollTop: 42, hidden: false };

  const keys = listboxKeys(input, list, {
    decide: (snapshot) => board.plan("combobox-key", JSON.stringify(snapshot), list.hidden),
    close: () => events.push("close"),
    refresh: () => events.push("refresh"),
    onSelect: () => events.push("select"),
  });

  input.addEventListener("keydown", keys.keydown);

  function native(key, overrides) {
    const event = new Event("keydown", { cancelable: true });
    Object.assign(
      event,
      { key, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, isComposing: false },
      overrides,
    );

    return input.dispatchEvent(event);
  }

  assert.ok(native("Tab"));
  assert.ok(native("Enter"));
  assert.ok(native("ArrowUp", { isComposing: true }));
  input.dispatchEvent(new Event("compositionstart"));
  keys.reset();
  assert.ok(keys.composing);
  assert.ok(native("Escape"));
  input.dispatchEvent(new Event("compositionend"));
  assert.deepEqual(events.splice(0), ["close", "refresh"]);
  input.dispatchEvent(new Event("compositionstart"));
  input.ownerDocument.activeElement = null;
  input.dispatchEvent(new Event("compositionend"));
  assert.deepEqual(events.splice(0), ["close"]);
  input.ownerDocument.activeElement = input;
  assert.equal(native("ArrowUp"), false);
  assert.equal(children[1].ariaSelected, "true");
  assert.equal(attributes.get("aria-activedescendant"), "last");

  for (const modifier of ["shiftKey", "ctrlKey", "altKey", "metaKey"]) {
    assert.ok(native("Tab", { [modifier]: true }));
  }

  assert.equal(native("ArrowDown"), false);
  assert.equal(children[1].ariaSelected, "false");
  assert.equal(children[0].ariaSelected, "true");
  assert.equal(attributes.get("aria-activedescendant"), "first");
  assert.equal(list.scrollTop, 0);
  assert.equal(native("Tab"), false);
  assert.deepEqual(events, ["select", "nearest last", "select", "click first"]);
  keys.reset();
  assert.equal(attributes.size, 0);
  assert.ok(native("Tab"));
  assert.equal(native("Escape"), false);
  list.hidden = true;
  assert.equal(native("Escape"), false);
  assert.deepEqual(events.slice(-3), ["close", "blur", "close"]);
});
