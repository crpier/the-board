import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { bindD1 } from "./platform/cloudflare.mjs";
import {
  applyControls,
  listen,
  subscribe,
  textField,
  bindField,
  caretSnapshot,
} from "./platform/dom.mjs";
import { getJson, postForm, bindCommands, jsonReader, readScope } from "./platform/effects.mjs";
import { instantiate } from "./platform/runtime.mjs";

const module = new WebAssembly.Module(readFileSync("weather.wasm"));
const { call } = instantiate(module);

await test("a mounted weather widget fetches a forecast and detaches cleanly", async () => {
  const nodes = { button: new EventTarget(), forecast: { textContent: "" } };
  const events = call.plan("mount");
  const controller = new AbortController();
  const db = new DatabaseSync(":memory:");
  db.exec(
    "CREATE TABLE cities(city TEXT, forecast TEXT); INSERT INTO cities VALUES ('A & B', '17°C')",
  );

  const d1 = {
    prepare: (sql) => ({ bind: (...params) => ({ first: () => db.prepare(sql).get(...params) }) }),
  };

  const send = async (path) => {
    const url = new URL(path, "https://example.test");
    assert.equal(url.pathname, "/forecast");
    const row = await bindD1(d1, call.plan("query"), Object.fromEntries(url.searchParams)).first();

    return Response.json(row);
  };

  let requests = 0;
  let pending = Promise.resolve();

  const actions = {
    refresh() {
      requests++;
      pending = getJson(
        { weather: "/forecast" },
        call.plan("refresh"),
        controller.signal,
        send,
      ).then(({ forecast }) => applyControls(nodes, call.plan("show", forecast)));
    },
  };

  assert.throws(
    () => subscribe(nodes, [...events, { ...events[0], action: "toString" }], actions),
    /Unbound/,
  );
  nodes.button.dispatchEvent(new Event("click"));
  assert.equal(requests, 0);
  const dispose = subscribe(nodes, events, actions);

  try {
    nodes.button.dispatchEvent(new Event("click"));
    await pending;
    assert.equal(nodes.forecast.textContent, "17°C");
  } finally {
    dispose();
    db.close();
  }

  nodes.button.dispatchEvent(new Event("click"));
  assert.equal(requests, 1);
});

await test("Blood validates the city and supplies metadata without reading the submitted value", async () => {
  const city = {
    value: "",
    defaultValue: "",
    validity: { valid: false },
    scrollWidth: 80,
    clientWidth: 80,
    maxLength: 64,
  };

  const save = () => call.plan("save", JSON.stringify(textField(city, "edit")));
  assert.equal(save(), null);
  city.value = "A & B";
  city.validity.valid = true;
  const form = new FormData();
  form.set("city", city.value);

  const send = async (path, { method, body }) => {
    assert.equal(path, "/cities");
    assert.equal(method, "POST");
    assert.equal(body.get("unit"), "celsius");
    assert.equal(body.get("city"), city.value);

    return Response.json({ saved: true });
  };

  const { value } = await postForm({ saveCity: "/cities" }, save(), form, { send });
  assert.deepEqual(value, { saved: true });
});

await test("a mounted native field stops reporting when its owner closes", () => {
  const input = Object.assign(new EventTarget(), {
    value: "A🚲",
    defaultValue: "",
    validity: { valid: true },
    maxLength: 64,
    scrollWidth: 80,
    clientWidth: 70,
    selectionStart: 3,
    selectionEnd: 3,
  });

  const owner = new AbortController();
  const snapshots = [];
  bindField(input, { signal: owner.signal, update: (field) => snapshots.push(field) });
  input.dispatchEvent(new Event("input"));
  const caret = caretSnapshot(input);
  assert.ok(caret.current());
  input.selectionStart = 0;
  assert.ok(!caret.current());
  owner.abort();
  input.dispatchEvent(new Event("input"));
  assert.equal(snapshots.length, 1);
  assert.equal(snapshots[0].units, 3);
  assert.equal(snapshots[0].clipped, true);
});

await test("forecast commands reject unknown handlers and ignore superseded reads", async () => {
  const scope = readScope();
  const replies = [];
  const slow = Promise.withResolvers();
  let requests = 0;

  const command = bindCommands({
    Current: (_, id) => id,
    Get: jsonReader({ weather: "/forecast" }, scope, {
      current: () => true,
      select: ({ forecast }) => forecast,
      reply: (value, id) => replies.push([id, value]),
      send: () =>
        requests++ ? Promise.resolve(Response.json({ forecast: "17°C" })) : slow.promise,
    }),
  });

  const request = call.plan("refresh");
  assert.equal(command("Current", 2), 2);
  assert.throws(() => command("constructor"), /Unbound/);
  assert.throws(() => command(["Current"]), /Unbound/);
  assert.throws(() => command({ toString: {} }, 1), /Unbound/);
  assert.throws(() => command({ Get: { request }, Other: {} }, 1), /Unbound/);
  scope.start();
  const first = command({ Get: { request } }, 1);
  scope.start();
  slow.resolve(Response.json({ forecast: "stale" }));
  await first;
  assert.deepEqual(replies, []);
  await command({ Get: { request } }, 2);
  assert.deepEqual(replies.at(-1), [2, "17°C"]);
});

await test("typed subscriptions share a parent lifetime and respect native cancellation", () => {
  const parent = new AbortController();
  const field = new EventTarget();
  const seen = [];
  const binding = { target: "field", event: "input", action: "edit", prevent: true };
  const send = (action, event) => seen.push([action, event.defaultPrevented]);
  assert.throws(() => listen({ field }, [binding, { ...binding, passive: true }], send), /Passive/);
  assert.ok(field.dispatchEvent(new Event("input", { cancelable: true })));
  listen({ field }, [binding, { ...binding, event: "change", once: true }], send, parent.signal);

  for (const name of ["input", "change", "change"])
    field.dispatchEvent(new Event(name, { cancelable: true }));
  parent.abort();
  field.dispatchEvent(new Event("input"));
  assert.deepEqual(seen, [
    ["edit", true],
    ["edit", true],
  ]);
});

await test("a patch clears invalid state and preserves the caret before focusing", () => {
  const field = {
    get value() {
      return "unchanged";
    },
    set value(value) {
      assert.fail(value);
    },
    ariaInvalid: "true",
    focus({ preventScroll }) {
      assert.equal(preventScroll, false);
      assert.equal(this.ariaInvalid, null);
      this.focused = true;
    },
  };

  applyControls({ field }, [
    { target: "field", value: "unchanged", focus: true, preventScroll: false, ariaInvalid: false },
  ]);
  assert.equal(field.focused, true);
});
