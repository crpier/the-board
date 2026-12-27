import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { handle } from "./http.mjs";
import { bridge } from "./web/bridge.mjs";

const worker = new WebAssembly.Module(readFileSync(new URL("server/worker.wasm", import.meta.url)));

const browser = bridge(
  new WebAssembly.Module(readFileSync(new URL("dist/board.wasm", import.meta.url))),
);

const page = { route: "feed", viewer: "", admin: 0, q: "" };

async function feed(t, transcript, ocr, description = "") {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(readFileSync(new URL("schema.sql", import.meta.url), "utf8"));
  db.exec("INSERT INTO users(id,name,admin) VALUES('a','Owner',0)");

  const add =
    db.prepare(`INSERT INTO memes(id,author,created,visibility,status,kind,media_key,transcript,ocr,description,indexed)
    VALUES(?,'a',?,'public','ready','video',?,?,?,?,1)`);

  for (let i = 0; i < 21; i++) add.run(`post${i}`, i, `key${i}`, transcript, ocr, description);

  const DB = {
    prepare(sql) {
      const stmt = db.prepare(sql);

      return { bind: (...params) => ({ all: () => ({ results: stmt.all(...params) }) }) };
    },
  };

  const request = new Request("https://board.invalid/api/feed", {
    headers: { "X-Board-View": "feed-v1" },
  });

  const response = await handle(request, { DB }, bridge(worker));
  assert.equal(response.status, 200);
  const { rows, view } = await response.json();
  assert.equal(rows.length, 21);
  assert.equal(rows[0].transcript, transcript);
  assert.equal(rows[0].ocr, ocr);
  assert.equal(view, browser.page(JSON.stringify({ page, people: [], rows })));
  const append = browser.page(JSON.stringify({ page: { ...page, append: true }, rows }));
  assert.equal(append, `<main>${view.slice(view.indexOf("<article"))}`);
  assert.equal(append.match(/<article /g)?.length, 20);
  assert.match(append, /value="next" data-id="post1"/);
  assert.doesNotMatch(append, /data-post="post0"/);

  return { rows, view };
}

await test("full quoted feed renders at opening, browser mount and append without dropping index text", async (t) => {
  const transcript = '"""ab'.repeat(4800);
  const ocr = '"""ab'.repeat(2400);
  const { rows, view } = await feed(t, transcript, ocr);
  assert.ok(JSON.stringify(["opening", "", "0", JSON.stringify(rows)]).length > 2 ** 21);
  assert.ok(view.includes(`aria-label="Text: ${"&quot;&quot;&quot;ab".repeat(36)}…"`));

  const detail = browser.page(
    JSON.stringify({ page: { ...page, route: "meme", viewer: "a" }, rows: rows.slice(0, 1) }),
  );

  for (const [field, text] of Object.entries({ transcript, ocr })) {
    assert.ok(
      detail.includes(`<textarea name="${field}">${text.replaceAll('"', "&quot;")}</textarea>`),
    );
  }

  const profile = browser.page(
    JSON.stringify({ page: { ...page, route: "profile", append: true }, rows }),
  );

  assert.equal(profile, browser.page(JSON.stringify({ page: { ...page, append: true }, rows })));
});

await test("six-byte JSON escapes fit only through the dedicated page record boundary", async (t) => {
  const { rows } = await feed(
    t,
    "\u0001".repeat(24000),
    "\u0001".repeat(12000),
    "\u0001".repeat(4096),
  );

  const json = JSON.stringify({ page, rows });
  assert.ok(json.length > 2 ** 21);
  assert.throws(() => browser("unknown", json), /input too large/);
  assert.throws(() => browser.page('["unknown"]'), /page record/);
  assert.throws(() => browser.page({ toJSON: assert.fail }), /scalar Blood argument/);
  assert.throws(() => browser.page(json + json), /input too large/);
});
