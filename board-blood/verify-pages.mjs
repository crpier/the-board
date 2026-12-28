import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { handle } from "./http.mjs";
import { bridge } from "./web/bridge.mjs";
import { beginPageRead, tabTransition } from "./web/runtime.mjs";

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

await test("read modes cross the actual browser bridge without positional flags", () => {
  const { state } = tabTransition(browser, { event: "init" });
  const input = { state, address: { route: "search", q: "clay & ink" }, composing: false };
  const search = beginPageRead(browser, { ...input, mode: "Foreground" });
  assert.deepEqual(search.request.decode, [200, 400]);
  assert.equal(search.generation, state.generation + 1);
  assert.equal(new URLSearchParams(search.request.path.split("?")[1]).get("q"), "clay & ink");
  const append = beginPageRead(browser, { ...input, state: search.state, mode: "Append" });
  assert.equal(append.generation, search.generation);
  assert.deepEqual(append.request.decode, [200]);

  const response = {
    state: append.state,
    request: append.request,
    status: 200,
    depth: 1,
    body: { viewer: "", admin: 0, rows: [] },
  };

  assert.equal(append.receive(response).action, "Append");
  const newer = beginPageRead(browser, { ...input, state: append.state, mode: "Foreground" });
  assert.equal(append.receive({ ...response, state: newer.state }).action, null);
  assert.throws(() => beginPageRead(browser, { ...input, mode: "append" }), /Invalid page-read/);
  assert.throws(
    () => beginPageRead(browser, { ...input, mode: "Foreground", composing: "false" }),
    /Invalid page-read/,
  );
});

await test("refresh retains its original address, samples activity and sends only bounded IDs", () => {
  const { state } = tabTransition(browser, { event: "init" });
  state.loaded = true;
  state.pages = 2;
  const address = { route: "profile", id: "author", cursor: "origin" };
  const read = beginPageRead(browser, { state, address, mode: "Background", composing: false });
  address.id = "another";

  const activity = {
    visible: true,
    refresh: true,
    retained: false,
    transferring: false,
    navigating: false,
    interacting: false,
    playing: false,
    typing: false,
  };

  const rows = Array.from({ length: 21 }, (_, i) => ({ id: `row${i + 1}`, toJSON: assert.fail }));
  rows.push({
    get id() {
      throw Error("read past lookahead");
    },
  });

  const response = {
    state: read.state,
    request: read.request,
    status: 200,
    depth: 1,
    body: { viewer: "", admin: 0, rows, toJSON: assert.fail },
  };

  assert.throws(() => read.receive(response), /Invalid page-read/);
  const next = read.receive({ ...response, activity }).action.Fetch.request;
  assert.equal(next.path, "/api/profile?id=author&q=&cursor=row20");
  assert.equal(read.receive({ ...response, request: next, depth: 2, activity }).action, "Mount");
  activity.typing = true;
  assert.equal(read.receive({ ...response, activity }).action, null);
});
