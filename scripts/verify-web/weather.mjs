import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { bindD1 } from "./platform/cloudflare.mjs";
import { applyControls, subscribe, textField } from "./platform/dom.mjs";
import { getJson, postForm } from "./platform/effects.mjs";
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
