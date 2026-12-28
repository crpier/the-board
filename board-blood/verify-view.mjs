import assert from "node:assert/strict";
import { test } from "node:test";

import { pageView } from "./web/runtime.mjs";

await test("refresh compares the entire mounted stream; editing invalidates only the comparison", () => {
  const view = pageView("first page");
  const rows = [{ id: "second" }];
  view.appended(rows);
  assert.ok(view.matches("first page", [structuredClone(rows)]));
  assert.ok(!view.matches("first page", []));
  assert.ok(!view.matches("first page", [[{ id: "changed" }]]));
  assert.ok(!view.matches("changed", [rows]));

  const cards = { release() {} };
  view.attachCards(cards);
  view.invalidate();
  assert.ok(!view.matches("first page", [rows]));
  assert.equal(view.cards, cards);
  assert.ok(!view.signal.aborted);
});

await test("view replacement releases once and cannot cancel the recovery view", () => {
  const calls = [];
  const previous = pageView("page");
  previous.attachCards({ release: () => calls.push("cards") });
  previous.onRelease(() => calls.push("suggestions"));
  previous.onRelease(() => calls.push("poll"));
  previous.release();
  const recovery = pageView();
  recovery.onRelease(() => calls.push("recovery"));
  previous.release();
  previous.onRelease(() => calls.push("late"));
  assert.deepEqual(calls, ["cards", "suggestions", "poll", "late"]);
  assert.ok(previous.signal.aborted);
  assert.equal(previous.cards, undefined);
  assert.ok(!previous.matches("page", []));
  assert.ok(!recovery.signal.aborted);
});
