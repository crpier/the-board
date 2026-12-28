import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { bridge } from "./web/bridge.mjs";

const board = bridge(
  new WebAssembly.Module(readFileSync(new URL("dist/board.wasm", import.meta.url))),
);

const stream = { detail: false, count: 2, last_y: 1.5, header_y: 1.5 };
const send = (state, event, y = 1.5) => board.message("card-event", { state, event, y });

await test("card keyboard steps settle at the actual scroll offset; scrolling disarms actions", () => {
  const key = (key) => ({
    Key: {
      input: {
        key,
        now: 40,
        control: false,
        title: false,
        dialog: false,
        busy: false,
        discovering: false,
      },
      focused: 0,
      playing: false,
    },
  });

  const step = send(stream, key("j"));
  assert.deepEqual(step.effects.at(-1), { Move: { index: 1, inset: 12, gesture: false } });
  const landed = send(step.state, { Moved: { index: 1 } }, 42.5);
  assert.equal(landed.state.selected_y, 42.5);
  assert.equal(send(landed.state, key("d"), 42.5).effects[1].ClickCard.index, 1);
  assert.deepEqual(send(landed.state, key("d"), 43.5).effects, ["Prevent"]);
});

await test("card gestures round-trip the captured pointer and release before stepping", () => {
  const touch = (type, x) => ({
    Touch: {
      index: 0,
      input: {
        type,
        x,
        y: 10,
        pointer: 7,
        isPrimary: true,
        control: false,
        dialog: false,
        busy: false,
        discovering: false,
        fullscreen: false,
      },
    },
  });

  const held = send(stream, touch("pointerdown", 100));
  const drag = send(held.state, { Drag: { pointer: 7, x: 46, y: 10 } });
  assert.equal(drag.effects[0].Drag.offset, -18);
  const release = send(drag.state, touch("pointerup", 10));
  assert.deepEqual(release.effects.slice(0, 2), [{ Release: { index: 0 } }, "SuppressClick"]);
  assert.deepEqual(release.effects.at(-1), { Move: { index: 1, inset: 12, gesture: true } });
});

const video = {
  savedVolume: "0.5",
  sessionAudio: "",
  sample: {
    event: "picture",
    paused: true,
    muted: true,
    volume: "0.5",
    time: "0",
    duration: "NaN",
    ready: 0,
    failed: false,
    reduced: false,
    full: false,
    wasFull: false,
    occupied: false,
    retryFocused: false,
    retryPending: false,
  },
};

await test("picture playback grants consent before toggling in the same gesture", () => {
  const { commands } = board.message("video-event", video);
  assert.deepEqual(commands.slice(-4), [
    { Consent: { choice: "on" } },
    { Cue: { show: true } },
    "Toggle",
    { Dispatch: { event: "timeupdate" } },
  ]);
});

await test("card and player transitions reject malformed records", () => {
  assert.throws(() => send(stream, "Scroll", "1.5"), /Invalid card-event message/);
  assert.throws(() => send(stream, { Drag: { pointer: 1 } }), /Invalid card-event message/);
  assert.throws(() => board.message("video-event", video.sample), /Invalid video-event message/);
  assert.throws(
    () => board.message("video-event", { ...video, sessionAudio: true }),
    /Invalid video-event message/,
  );
});

await test("card text stays literal and confirmation and copy focus distinguish null from invalid", () => {
  const card = { title: 'A "quote" & B', author: "Alias", posted: "now", kind: "image" };
  assert.equal(
    board.message("card-labels", card).share,
    `Share ${card.title} by Alias, posted now — Copy image`,
  );
  assert.throws(
    () => board.message("card-labels", { ...card, posted: null }),
    /Invalid card-labels message/,
  );
  const choice = { action: "share", label: "Share", subject: "", write: true };
  assert.equal(board.message("confirmation", choice), null);
  assert.throws(
    () => board.message("confirmation", { ...choice, write: "true" }),
    /Invalid confirmation message/,
  );
  const tab = { key: "Tab", modified: false, backward: true, target: "textarea" };
  assert.equal(board.message("copy-focus", tab), "button");
  assert.equal(board.message("copy-focus", { ...tab, modified: true }), null);
  assert.throws(
    () => board.message("copy-focus", { ...tab, modified: 1 }),
    /Invalid copy-focus message/,
  );
});
