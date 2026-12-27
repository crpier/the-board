import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { bindD1 } from "./platform/cloudflare.mjs";
import { applyControls, subscribe } from "./platform/dom.mjs";
import { getJson } from "./platform/effects.mjs";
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
