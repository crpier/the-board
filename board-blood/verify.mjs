import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { authenticate } from "./auth.mjs";
import { handle, statement } from "./http.mjs";
import { maintain } from "./jobs.mjs";
import { applyControls, textField } from "./platform/dom.mjs";
import { forwardModel } from "./provider-fetch.mjs";
import { convert, verifyMedia, verifyBytes } from "./rehearse.mjs";
import { bridge } from "./web/bridge.mjs";
import { beginPageRead, tabTransition } from "./web/runtime.mjs";

const wasm = new WebAssembly.Module(readFileSync(new URL("server/worker.wasm", import.meta.url)));

const browser = bridge(
  new WebAssembly.Module(readFileSync(new URL("dist/board.wasm", import.meta.url))),
);

await test("text and plan calls share scalar conversion, never implicit object serialization", () => {
  const handle = { toString: assert.fail, toJSON: assert.fail };
  assert.throws(() => browser("view", handle), /scalar Blood argument/);
  assert.throws(() => browser.plan("view", handle), /scalar Blood argument/);
  assert.deepEqual(
    browser.plan("control-label", "play", false),
    JSON.parse(browser("control-label", "play", "false")),
  );
});

await test("a field shares validity and UTF-16 counts, never either name or the native form", () => {
  const field = textField(
    {
      value: "A🚲",
      defaultValue: "Original",
      validity: { valid: true },
      ariaInvalid: "true",
      scrollWidth: 65,
      clientWidth: 60,
      maxLength: 80,
      get form() {
        return assert.fail("unexpected form access");
      },
    },
    "edit",
  );

  assert.deepEqual(field, {
    event: "edit",
    changed: true,
    valid: true,
    reported: true,
    clipped: true,
    units: 3,
    limit: 80,
  });
});

await test("control plans preserve native focusability and unchanged live text", () => {
  const retry = { disabled: false };

  const label = {
    get textContent() {
      return "Loading media…";
    },
    set textContent(value) {
      assert.fail(value);
    },
  };

  const status = { hidden: true };
  const nodes = { retry, label, status };
  applyControls(
    nodes,
    browser.plan(
      "media-feedback",
      JSON.stringify({ Video: { event: "retry", ready: 0, failed: true } }),
    ).controls,
  );
  assert.deepEqual(retry, { disabled: false, hidden: false, ariaDisabled: "true" });
  assert.equal(status.hidden, false);
  assert.throws(
    () => applyControls(nodes, [{ target: "constructor", text: "ignored" }]),
    /Unbound/,
  );
});

await test("only the creator imports canvas operations; each dispatcher imports one reply sink", () => {
  for (const path of [
    "dist/board.wasm",
    "dist/canvas.wasm",
    "dist/uploads.wasm",
    "server/worker.wasm",
    "offline/convert.wasm",
  ]) {
    const module = new WebAssembly.Module(readFileSync(new URL(path, import.meta.url)));
    const expected = ["web_reply"];

    if (path === "dist/canvas.wasm") {
      expected.push("canvas_caption", "canvas_image");
      expected.push("canvas_advance", "canvas_font", "canvas_line");
    }

    const imports = WebAssembly.Module.imports(module).map(
      ({ module, kind, name }) => `${module}:${kind}:${name}`,
    );

    assert.deepEqual(
      imports.sort(),
      expected.sort().map((name) => `env:function:${name}`),
      path,
    );
  }
});

await test("Wasm replies are borrowed synchronously, bounded and cleared on every exit", (t) => {
  const calls = [];
  const memory = new WebAssembly.Memory({ initial: 1 });
  let mode = "grow";
  t.mock.method(WebAssembly, "Instance", function (_, { env }) {
    return {
      exports: {
        memory,
        __wasm_call_ctors: () => calls.push("init"),
        blood_alloc: () => (mode === "oom" ? 0 : 16),
        blood_free: (ptr) => calls.push(ptr),
        web_dispatch() {
          if (mode === "nested") return dispatch("query", "feed");

          if (mode === "oversize") return env.web_reply(0, 16 * 1024 * 1024 + 1);

          if (mode === "empty") return;
          memory.grow(1);
          const bytes = new TextEncoder().encode("☀ café");
          const view = new Uint8Array(memory.buffer, 65536, bytes.length);
          view.set(bytes);
          env.web_reply(65536, bytes.length);
          view.fill(0);

          if (mode === "trap") throw Error("trap");
        },
      },
    };
  });
  const dispatch = bridge(wasm);
  assert.equal(dispatch("query", "feed"), "☀ café");
  mode = "nested";
  assert.throws(() => dispatch("query", "feed"), /Reentrant/);
  mode = "trap";
  assert.throws(() => dispatch("query", "feed"), /trap/);
  mode = "empty";
  assert.throws(() => dispatch("query", "feed"), /Unknown operation/);
  mode = "oversize";
  assert.throws(() => dispatch("query", "feed"), /output too large/);
  mode = "oom";
  assert.throws(() => dispatch("query", "feed"), /allocation failed/);
  assert.deepEqual(calls, ["init", 16, 16, 16, 16, 16]);
});

await test("browser and Worker exports only dispatch their own operations", () => {
  const creator = bridge(
    new WebAssembly.Module(readFileSync(new URL("dist/canvas.wasm", import.meta.url))),
  );

  const visit = {
    ids: ["base"],
    frozen: false,
    loaded: "",
    ticket: 1,
    current: true,
    event: { Visit: { accepted: "" } },
  };

  assert.equal(creator.message("creator-launch", visit).path, "/base/base");

  const upload = bridge(
    new WebAssembly.Module(readFileSync(new URL("dist/uploads.wasm", import.meta.url))),
  );

  assert.throws(() => creator("receive", "[]", "batch", "1", "[]"), /Unknown operation/);
  assert.throws(() => upload.message("creator-launch", visit), /Unknown operation/);
  assert.equal(upload("receive", "[]", "batch", "1", "[]"), "Choose at least one file.");
  assert.throws(() => browser("receive", "[]", "batch", "1", "[]"), /Unknown operation/);
  assert.throws(() => browser.message("creator-launch", visit), /Unknown operation/);
  assert.throws(() => creator("query", "feed"), /Unknown operation/);
  assert.throws(() => browser("query", "feed"), /Unknown operation/);
  assert.throws(() => bridge(wasm)("view", "feed", "", "0", "[]", ""), /Unknown operation/);
});

await test("browser playback wire carries a single-use fallback and stable card indices", () => {
  const layout = {
    reason: "observe",
    index: -1,
    width: 800,
    height: 600,
    audio: "on",
    players: [{ index: 3, left: 0, top: 210, right: 800, bottom: 410 }],
  };

  const player = (state, input) =>
    browser.message("card-event", { event: { Player: { input } }, state, y: 0 });

  const first = player(
    { detail: false, blocked: false, count: 4, last_y: 0, header_y: 0 },
    { Layout: layout },
  );

  const { index, muted, fallback } = first.effects[0].Play;
  assert.equal(index, 3);
  assert.equal(muted, false);

  const failure = {
    index,
    attempt: fallback,
    paused: true,
    muted,
    failed: false,
    error: "NotAllowedError",
  };

  const reject = (state) => player(state, { Rejected: failure });

  const retry = reject(first.state);
  assert.deepEqual(retry.effects, [
    { Play: { index, muted: true, fallback: null } },
    { Refresh: { index } },
  ]);
  assert.deepEqual(reject(retry.state).effects, []);
});

await test("tab initialization is the only transition without a live state", () => {
  const { state } = tabTransition(browser, { event: "init" });
  assert.throws(() => tabTransition(browser, { event: "read" }), /Invalid app message/);
  assert.throws(() => tabTransition(browser, { state, event: "init" }), /Invalid app message/);
  assert.throws(
    () => tabTransition(browser, { state, event: { Mounted: {} } }),
    /Invalid app message/,
  );
  const next = tabTransition(browser, { state, event: "read" });
  assert.equal(next.state.generation, state.generation + 1);
});

await test("old visits cannot release a newer save, page or refresh", () => {
  let state;

  function send(event) {
    const result = tabTransition(browser, { state, event });
    state = result.state;

    return result.effect;
  }

  send("init");
  send("write");
  send("navigate");
  send("read");
  send({ Render: { viewer: "viewer", admin: 1 } });
  send({ Mounted: { visit: state.visit } });
  send("pageStart");
  const profile = { address: { route: "profile" }, composing: false };
  const refresh = beginPageRead(browser, { ...profile, state, mode: "Background" });
  state = refresh.state;
  send("pageStart");
  send({ PageEnd: { visit: state.visit, generation: 1 } });
  assert.equal(state.paging, true);
  send({ PageEnd: { visit: state.visit, generation: 2 } });
  send("write");
  assert.equal(send({ Written: { visit: 0 } }), "ignore");
  assert.equal(state.busy, true);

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

  const idle = activity;
  const editing = { ...activity, interacting: true };

  function receive(status, activity, read = refresh) {
    const result = read.receive({
      state,
      request: read.request,
      status,
      depth: 1,
      target: "/profile/viewer",
      activity,
    });

    state = result.state;

    return result.action;
  }

  assert.equal(receive(404, idle), null);
  assert.equal(state.loaded, true);
  send({ Written: { visit: state.visit } });
  assert.equal(receive(404, editing), null);
  assert.equal(state.loaded, true);
  assert.equal(send({ Refresh: { activity: editing } }), "identity");
  assert.equal(
    send({
      Viewer: {
        viewer: "viewer",
        admin: state.role,
        visit: state.visit,
        generation: 1,
        activity: editing,
      },
    }),
    "ignore",
  );
  assert.equal(
    send({
      Viewer: {
        viewer: "viewer",
        admin: state.role,
        visit: state.visit,
        generation: 2,
        activity: editing,
      },
    }),
    "keep",
  );
  send("write");
  assert.equal(
    send({
      Viewer: {
        viewer: "viewer",
        admin: state.role,
        visit: state.visit,
        generation: 2,
        activity: editing,
      },
    }),
    "ignore",
  );
  send({ Written: { visit: state.visit } });
  send({ Refreshed: { visit: 0, generation: 2, failed: false } });
  assert.equal(send({ Refresh: { activity: idle } }), "wait");
  send({ Refreshed: { visit: state.visit, generation: 2, failed: false } });
  const foreground = beginPageRead(browser, { ...profile, state, mode: "Foreground" });
  state = foreground.state;
  assert.equal(receive(404, null, foreground).Recover.page.browse, false);
  assert.equal(state.account, "viewer");
  assert.equal(send({ Secondary: { viewer: "other", admin: 0 } }), "reset");
  const challenge = beginPageRead(browser, { ...profile, state, mode: "Background" });
  state = challenge.state;
  assert.equal(receive(401, editing, challenge).Recover.page.login, "/profile/viewer");
  assert.equal(state.account, "");
  assert.equal(state.loaded, false);
});

await test("crop source rejects APNG control chunks, truncation, animation and embedded SVG content", () => {
  const board = bridge(wasm);
  const png = readFileSync(new URL("../public/pwa-192.png", import.meta.url));
  assert.equal(board.still(png), "image/png");
  assert.equal(board.still(png.subarray(0, -1)), null);
  assert.equal(
    board.still(
      Buffer.concat([
        png.subarray(0, 33),
        Buffer.from("000000006163544c00000000", "hex"),
        png.subarray(33),
      ]),
    ),
    null,
  );
  assert.equal(board.still(Buffer.from("GIF89a............")), null);
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>');
  assert.equal(board.still(svg), null);
  assert.equal(browser.cropSource(svg), "image/svg+xml");
  assert.equal(browser.cropSource(Buffer.from("<!DOCTYPE svg><svg/>")), null);
  const element = (name) => [1, "http://www.w3.org/2000/svg", name, ""];
  const artwork = (...records) => browser.plan("artwork", ...element("svg"), ...records);
  assert.equal(artwork(...element("path"), 2, "", "d", "M1 1"), true);

  for (const name of ["animate", "image", "script"]) assert.equal(artwork(...element(name)), false);

  for (const name of ["style", "onclick"]) assert.equal(artwork(2, "", name, ""), false);
  assert.equal(artwork(2, "", "href", "#part"), true);
  assert.equal(artwork(2, "", "href", "other.svg#part"), false);
  assert.equal(artwork(2, "other", "href", "#part"), false);
  assert.equal(artwork(2, "", "fill", "url(#color)"), true);
  assert.equal(artwork(7, "", "", ""), false);
  const document = (...size) => browser.plan("artwork-document", "image/svg+xml", "svg", ...size);
  assert.equal(document("20px", "5cm"), true);
  assert.equal(document("", "", "-10 0 20 20"), true);
  assert.equal(document("", "", "0 0 0 20"), false);
  assert.equal(document("100%", "20"), false);
});

await test("malformed file parts and oversized metadata stop before storage", async () => {
  const png = new Blob([readFileSync(new URL("../public/pwa-192.png", import.meta.url))], {
    type: "image/png",
  });

  for (const parts of [
    [],
    [
      ["file", png],
      ["file", png],
    ],
    [["other", png]],
    [
      ["file", png],
      ["file", "text"],
    ],
    [
      ["file", png],
      ["extra", "x".repeat(65536)],
    ],
    [["file", png], ...Array.from({ length: 64 }, (_, i) => [`field${i}`, ""])],
  ]) {
    const body = new FormData();
    body.set("visibility", "public");

    for (const [key, value] of parts) body.append(key, value);
    const request = new Request("https://board.invalid/api/publish", { method: "POST", body });
    request.headers.set("content-length", String((await request.clone().arrayBuffer()).byteLength));
    const response = await handle(request, {}, bridge(wasm), { viewer: "owner" });
    assert.equal(response.status, 400);
  }
});

await test("a truncated crop stops before the edit quota or object write", async () => {
  const png = readFileSync(new URL("../public/pwa-192.png", import.meta.url));
  const body = new FormData();
  body.set("file", new Blob([png.subarray(0, -1)], { type: "image/png" }), "crop.png");
  body.set("id", "example");
  body.set("revision", "0");
  const request = new Request("https://board.invalid/api/crop-upload", { method: "POST", body });
  request.headers.set("content-length", String((await request.clone().arrayBuffer()).byteLength));
  const response = await handle(request, {}, bridge(wasm), { viewer: "owner" });
  assert.equal(response.status, 400);
});

await test("private inference transport forwards only approved requests and streams upload bodies", async () => {
  const board = bridge(wasm);
  const env = { MODEL: "sample.1", GEMINI_API_KEY: "fixture" };
  const sent = [];

  const send = async (url, options) => {
    sent.push([url, options.method, await new Response(options.body).text()]);
    assert.equal(options.headers.get("x-goog-api-key"), "fixture");
    assert.equal(options.headers.has("cookie"), false);
    assert.equal(
      options.headers.has("x-goog-upload-offset"),
      new URL(url).pathname === "/upload/v1beta/files",
    );
    assert.equal(options.redirect, "error");

    return new Response(null, { status: 204 });
  };

  const request = (path, method = "POST") =>
    new Request(`https://model.invalid${path}`, {
      method,
      body: method === "POST" ? "sample" : null,
      headers: { cookie: "ignored", "x-goog-upload-offset": "0" },
    });

  for (const path of [
    "/v1beta/models/other:generateContent",
    "/v1beta/files/file",
    "/upload/other",
  ]) {
    assert.equal((await forwardModel(request(path), env, board, send)).status, 404);
  }

  assert.equal((await forwardModel(request("/upload/v1beta/files"), {}, board, send)).status, 503);
  assert.equal(sent.length, 0);

  for (const [path, method] of [
    ["/upload/v1beta/files?upload_id=test", "POST"],
    ["/v1beta/models/sample.1:generateContent", "POST"],
    ["/v1beta/files/file", "GET"],
    ["/v1beta/files/file", "DELETE"],
  ]) {
    await forwardModel(request(path, method), env, board, send);
    assert.deepEqual(sent.at(-1), [
      `https://generativelanguage.googleapis.com${path}`,
      method,
      method === "POST" ? "sample" : "",
    ]);
  }
});

await test("synthetic OAuth preserves a migrated account and phone handoff through sign-in", async () => {
  const { db, board } = setup();
  const origin = "https://board.invalid";

  const env = {
    APP_ORIGIN: origin,
    GOOGLE_CLIENT_ID: "fixture",
    GOOGLE_CLIENT_SECRET: "fixture",
    DB: {
      prepare(sql) {
        const query = db.prepare(sql);

        return {
          bind: (...args) => ({
            run: () => query.run(...args),
            first: () => query.get(...args) ?? null,
          }),
        };
      },
      batch: (queries) => queries.map((q) => q.run()),
    },
  };

  const target = "/upload?shared=example";

  const login = await authenticate(
    new Request(`${origin}/login?${new URLSearchParams({ return: target })}`),
    env,
    board,
  );

  const params = new URL(login.headers.get("location")).searchParams;
  assert.equal(params.get("redirect_uri"), `${origin}/callback`);
  assert.equal(params.get("code_challenge_method"), "S256");

  const cookies = (response) =>
    response.headers
      .getSetCookie()
      .map((value) => value.split(";")[0])
      .join("; ");

  const callback = new Request(`${origin}/callback?code=fixture&state=${params.get("state")}`, {
    headers: { cookie: cookies(login) },
  });

  for (const suffix of ["&code=duplicate", "&state=duplicate", "&error=access_denied"]) {
    const ambiguous = new Request(callback.url + suffix, { headers: callback.headers });

    const refusal = await authenticate(ambiguous, env, board, () =>
      assert.fail("Unexpected token exchange"),
    );

    assert.equal(refusal.status, 403);
  }

  for (const reply of [
    new Response("invalid"),
    new Response(" ".repeat(65537)),
    Response.json({ access_token: 42 }),
    new Response(null, { status: 503 }),
  ]) {
    let calls = 0;

    const failure = await authenticate(callback, env, board, async () => {
      calls++;

      return reply;
    });

    assert.equal(calls, 1);
    assert.equal(failure.status, 403);
    assert.equal(db.prepare("SELECT count(*) AS n FROM sessions").get().n, 0);
  }

  for (const redirectAt of [1, 2]) {
    let calls = 0;

    const failure = await authenticate(callback, env, board, async (endpoint, options) => {
      const request = new Request(endpoint, options);
      assert.equal(request.redirect, "manual");
      calls++;

      if (calls === redirectAt) return Response.redirect("https://other.invalid/", 307);

      return Response.json({ access_token: "fixture" });
    });

    assert.equal(failure.status, 403);
    assert.equal(calls, redirectAt);
    assert.equal(db.prepare("SELECT count(*) AS n FROM sessions").get().n, 0);
  }

  const responses = [{ access_token: "fixture" }, { sub: "subject", name: "Provider name" }];

  const result = await authenticate(callback, env, board, async () =>
    Response.json(responses.shift()),
  );

  assert.equal(result.headers.get("location"), origin + target);
  const signedIn = new Request(origin, { headers: { cookie: cookies(result) } });
  assert.equal((await authenticate(signedIn, env, board)).viewer, "a");
  assert.equal(db.prepare("SELECT name FROM users WHERE id='a'").get().name, "Example");

  const revoke = new Request(`${origin}/api/logout`, {
    method: "POST",
    headers: { cookie: cookies(result), origin },
  });

  const signedOut = await authenticate(revoke, env, board);

  for (const [response, ages] of [
    [login, [600, 600]],
    [result, [604800, 0, 0]],
    [signedOut, [0, 0, 0]],
  ]) {
    const headers = response.headers.getSetCookie();
    assert.equal(headers.length, ages.length);

    for (const [i, age] of ages.entries())
      assert.ok(headers[i].endsWith(`; Max-Age=${age}; Secure; HttpOnly; SameSite=Lax; Path=/`));
  }

  assert.equal(await authenticate(signedIn, env, board), null);
  db.close();
});

await test("automatic first admin, returning identity and session expiry", () => {
  const board = bridge(wasm);
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("schema.sql", import.meta.url), "utf8"));
  const register = db.prepare(board("query", "register"));
  register.run("a", "subject-a", "First");
  register.run("b", "subject-b", "Second");
  assert.equal(register.run("c", "subject-a", "Again").changes, 0);
  assert.deepEqual(
    db
      .prepare("SELECT id FROM users WHERE admin=1")
      .all()
      .map((row) => row.id),
    ["a"],
  );
  db.prepare(board("query", "session")).run("fixture", 100, "subject-b");
  const current = db.prepare(board("query", "identity"));
  assert.equal(current.get("fixture", 0).viewer, "b");
  assert.equal(current.get("fixture", 100), undefined);
  db.prepare(board("query", "logout")).run("fixture");
  assert.equal(current.get("fixture", 0), undefined);
  db.close();
});

await test("motion and timing filter near duplicates; differing captions and stale comparisons disappear", async () => {
  const { db, board, run } = setup();

  const hashes = [
    "0000000000000000",
    "7fffffffffffffff",
    null,
    "0000000000000000",
    "7fffffffffffffff",
    null,
  ];

  const data = { algorithm: "phash-dct63-v1", durationMs: 5000, hashes };
  const sample = JSON.stringify(data);
  const peers = Array.from({ length: 64 }, (_, i) => [i === 63 ? sample : "invalid", "video"]);
  const compare = () => JSON.parse(board("compare-page", sample, "gif", ...peers.flat()));
  assert.deepEqual(compare(), { matches: [63], next: "advance" });
  peers.pop();
  assert.deepEqual(compare(), { matches: [], next: "compared" });
  const set = db.prepare("UPDATE memes SET kind=?,fingerprint=? WHERE id=?");
  set.run("gif", JSON.stringify(data), "p0");
  set.run("video", JSON.stringify({ ...data, durationMs: 5400 }), "p1");
  set.run("video", JSON.stringify({ ...data, durationMs: 10000 }), "p2");

  const env = {
    DB: {
      prepare(sql) {
        const stmt = db.prepare(sql);

        return {
          bind(...values) {
            return {
              first: () => stmt.get(...values),
              run: () => stmt.run(...values),
              all: () => ({ results: stmt.all(...values) }),
            };
          },
        };
      },
    },
  };

  await maintain(env, board);
  assert.equal(run("duplicates", "a").length, 0);
  const queue = run("duplicates", "mod");
  assert.deepEqual(
    queue.map((row) => row.id),
    ["p0/p1"],
  );
  const html = browser("view", "duplicates", "mod", "1", JSON.stringify(queue), "");
  assert.match(html, /Caption comparison unavailable/);
  assert.match(html, /Source post .*GIF/);
  assert.match(html, /Possible match .*Video/);
  assert.match(html, /Signed-in only/);
  assert.equal(html.match(/value="remove"/g).length, 2);
  db.exec("UPDATE memes SET ocr=CASE id WHEN 'p0' THEN ' CAPTION ' ELSE 'caption' END");
  assert.equal(run("report", "mod", { uuid: "r", reason: "spam", details: "" }), 1);
  const matching = JSON.stringify(run("duplicates", "mod"));
  const reported = browser("view", "duplicates", "mod", "1", matching, "");
  assert.equal(reported.match(/Report submitted/g)?.length, 1);
  assert.equal(reported.match(/data-report\b/g)?.length, 1);
  assert.match(browser("view", "duplicates", "mod", "1", matching, ""), /Indexed captions match/);
  assert.doesNotMatch(matching, /CAPTION|fingerprint|media_key/);
  db.exec("UPDATE memes SET ocr=id");
  assert.equal(run("duplicates", "mod").length, 0);
  db.exec("UPDATE memes SET ocr=''; UPDATE memes SET fingerprint=NULL WHERE id='p0'");
  assert.equal(run("duplicates", "mod").length, 0);
});

await test("a stale checkpoint cannot consume a new revision with the same fingerprint", () => {
  const { db, board } = setup();
  const fingerprint = JSON.stringify({ algorithm: "phash-dct63-v1", hashes: ["0000000000000000"] });
  const sample = db.prepare("UPDATE memes SET fingerprint=? WHERE id='p0'");
  sample.run(fingerprint);
  const snapshot = { id: "p0", revision: 0, kind: "image", cursor: "", fingerprint };
  // A crop and subsequent backfill queue a replacement at the same cursor.
  db.exec("UPDATE memes SET revision=1, fingerprint=NULL WHERE id='p0'");
  sample.run(fingerprint);

  for (const count of [64, 0]) {
    const peers = JSON.stringify(
      Array.from({ length: count }, (_, i) => ({
        id: `peer${i}`,
        revision: 0,
        kind: "image",
        fingerprint,
      })),
    );

    for (const [revision, expectedChanges] of [
      [0, 0],
      [1, 1],
    ]) {
      const { statements, values } = board.plan(
        "comparison-writes",
        JSON.stringify({ ...snapshot, revision, peers }),
      );

      const { sql, slots } = statements.at(-1);
      assert.equal(
        db.prepare(sql).run(...slots.map((key) => values[key])).changes,
        expectedChanges,
      );
    }

    if (count) db.exec("UPDATE comparisons SET cursor='' WHERE post='p0'");
  }

  db.close();
});

await test("duplicate pages bound high fan-out without dropping comparisons", () => {
  const { db, run } = setup();

  for (let i = 0; i < 24; i++) {
    const id = `post${i}`;
    db.prepare(
      "INSERT INTO memes(id,author,title,created,visibility,status,kind,media_key) VALUES(?,'a','Example',1,'public','ready','image','sample')",
    ).run(id);
    db.prepare("INSERT INTO similar VALUES('p0',?)").run(id);
  }

  const first = run("duplicates", "mod");
  assert.equal(first.length, 21);
  const cursor = first[19].id;
  assert.equal(run("duplicates", "b", { cursor }).length, 0);
  const tail = run("duplicates", "mod", { cursor });
  assert.equal(tail.length, 4);
  assert.equal(tail[0].id, first[20].id);
  db.exec("UPDATE memes SET status='deleted' WHERE id='p0'");
  assert.equal(run("duplicates", "mod", { cursor }).length, 0);
});

await test("leases exclude concurrent workers and late index responses cannot undo a crop", () => {
  const { run, db } = setup();
  db.exec("UPDATE memes SET indexed=0 WHERE id='p0'; UPDATE memes SET indexed=1 WHERE id<>'p0'");
  const [job] = run("lease-index", "", { lease: "first" });
  assert.equal(job.id, "p0");
  assert.equal(run("lease-index", "", { lease: "late" }).length, 0);
  run("retire", "", { key: "new" });
  assert.equal(
    run("crop-upload", "a", { revision: 0, key: "new", digest: "new", uuid: "ticket" }),
    1,
  );
  assert.equal(run("crop", "a", { revision: 0, submission: "ticket" }), 1);
  assert.equal(run("attach-sample", "", { ...job, fingerprint: "stale" }), 0);
  assert.equal(run("index-failure", "", { ...job, lease: "first" }), 0);
  assert.equal(
    run("index-success", "", {
      ...job,
      lease: "first",
      description: "old",
      ocr: "",
      tags: "",
      transcript: "",
      provider: "fixture",
      model: "fixture",
      safety: "offensive",
    }),
    0,
  );
  assert.equal(run("safety", "mod").length, 0);
});

await test("GIFs wait for the frame sampler without spending attempts or blocking images", () => {
  const { db, run } = setup();
  db.exec("UPDATE memes SET indexed=0; UPDATE memes SET kind='gif' WHERE id='p0'");
  assert.equal(run("lease-direct-index", "", { lease: "direct" })[0].id, "p1");
  assert.equal(db.prepare("SELECT attempts FROM memes WHERE id='p0'").get().attempts, 0);
  assert.equal(run("lease-index", "", { lease: "frames" })[0].id, "p0");
});

await test("expired leases accept a completed sibling index and reject late failures", () => {
  const { db, run } = setup();
  db.exec("UPDATE memes SET digest='identical',indexed=0");
  const [job] = run("lease-index", "", { lease: "interrupted" });
  db.prepare("UPDATE memes SET indexed=1,description='available' WHERE id<>?").run(job.id);
  assert.equal(run("reuse-index", "", { now: 300000 }), 0);
  assert.equal(run("reuse-index", "", { now: 300001 }), 1);
  assert.equal(run("index-failure", "", { ...job, lease: "interrupted", now: 300002 }), 0);
  assert.equal(
    db.prepare("SELECT description FROM memes WHERE id=?").get(job.id).description,
    "available",
  );
});

await test("concurrent maintenance cannot send the same bytes to two models", () => {
  const { db, run } = setup();
  db.exec("UPDATE memes SET digest='identical',indexed=0");
  const [claim] = run("lease-index", "", { lease: "worker-a" });
  assert.ok(claim);
  assert.equal(run("lease-index", "", { lease: "worker-b" }).length, 0);
  db.prepare("UPDATE memes SET indexed=1,lease=NULL,description='shared' WHERE id=?").run(claim.id);
  assert.equal(run("reuse-index"), 2);
  assert.equal(run("lease-index", "", { lease: "worker-b" }).length, 0);
});

function localBinding(db) {
  return {
    batch: (queries) => queries.map((query) => query.all()),
    prepare(sql) {
      const stmt = db.prepare(sql);

      return {
        bind(...values) {
          return {
            first: () => stmt.get(...values),
            run: () => stmt.run(...values),
            all: () => ({ results: stmt.all(...values) }),
          };
        },
      };
    },
  };
}

await test("dedicated storage scans resume, protect active claims and isolate failed deletions", async () => {
  const { db, board } = setup();
  let now = 90000000;
  const deleted = [];
  const cursors = [];
  db.exec(`UPDATE memes SET original_key='original' WHERE id='p0';
    UPDATE memes SET deleted=89999999 WHERE id='p3';
    INSERT INTO templates(id,author,name,media_key,created,status) VALUES('t','a','Example','template',1,'ready');
    INSERT INTO crop_uploads VALUES('claim','p0','a',0,'crop','sum',99999999)`);

  const env = {
    DB: localBinding(db),
    MEDIA: {
      async list({ limit, cursor }) {
        assert.equal(limit, 256);
        cursors.push(cursor);

        const keys = cursor
          ? ["later"]
          : [
              "images/0",
              "images/3",
              "original",
              "template",
              "crop",
              "recent",
              "fail",
              "orphan",
              "claimed-later",
            ];

        return {
          objects: keys.map((key) => ({
            key,
            uploaded: new Date(key === "recent" ? now - 3600000 : 1),
          })),
          truncated: !cursor,
          cursor: "second",
        };
      },
      async delete(key) {
        if (key === "fail" && now === 90000000) throw Error("storage offline");
        deleted.push(key);
      },
    },
  };

  const tick = () => maintain(env, board, () => now);
  await tick();
  assert.deepEqual(cursors, []);
  env.MEDIA_SCAN = "dedicated";
  await tick();
  assert.deepEqual(deleted, []);
  db.exec("UPDATE memes SET media_key='claimed-later' WHERE id='p1'");
  await tick();
  await tick();
  assert.deepEqual(cursors, [undefined, "second"]);
  assert.deepEqual(deleted, ["orphan", "later"]);
  now += 3600000;
  await tick();
  assert.deepEqual(deleted, ["orphan", "later", "fail"]);
  assert.equal(db.prepare("SELECT count(*) AS n FROM reclaim_retry").get().n, 0);
  now += 18000000;
  await tick();
  assert.deepEqual(cursors, [undefined, "second", undefined]);
});

await test("three indexing attempts, admin retry, public-only safety queue and shared-key cleanup", async () => {
  const { board, db, run } = setup();
  db.exec(`UPDATE memes SET indexed=1 WHERE id<>'p0';
    UPDATE memes SET indexed=0 WHERE id='p0';
    INSERT INTO retired VALUES('images/0',0),('images/1',0),('orphan',0)`);
  let calls = 0;
  const deleted = [];

  const env = {
    DB: localBinding(db),
    MEDIA: { get: () => new Blob(["image"]), delete: (key) => deleted.push(key) },
    MODEL: "fixture",
    GEMINI: {
      fetch: () => {
        calls++;

        if (calls <= 3) return new Response(null, { status: 503 });

        const text = JSON.stringify({
          description: "Test",
          ocr: "sample",
          transcript: "",
          tags: ["a"],
          offensive: true,
        });

        return Response.json({ candidates: [{ content: { parts: [{ text }] } }] });
      },
    },
  };

  for (const now of [1, 30001, 90001, 200001]) await maintain(env, board, () => now);
  assert.equal(calls, 3);
  assert.deepEqual(deleted, ["orphan"]);
  assert.equal(run("failures", "b").length, 0);
  assert.equal(run("failures", "mod").length, 1);
  assert.equal(run("reindex", "b"), 0);
  assert.equal(run("reindex", "mod"), 1);
  await maintain(env, board, () => 200002);
  assert.equal(run("safety", "mod").length, 1);
  assert.equal(run("safety", "b").length, 0);
  assert.equal(run("feed").length, 1);
  run("hide", "mod");
  assert.equal(run("safety", "mod").length, 0);
});

await test("full requests return 200 even when R2 supplies a range; partial reads return 206", async () => {
  const { board, db } = setup();

  const env = {
    ASSETS: { fetch: () => new Response("<title>The Board</title>") },
    DB: {
      prepare(sql) {
        return {
          bind: (...params) => ({
            first: () => db.prepare(sql).get(...params),
          }),
        };
      },
    },
    MEDIA: {
      get(key, options) {
        assert.equal(key, "images/0");
        const body = options.range ? "ab" : "abcd";

        return { body, size: 4, range: { offset: 0, length: body.length } };
      },
    },
  };

  const request = (path, headers) =>
    handle(new Request(`https://example.test${path}`, { headers }), env, board, null);

  const full = await request("/source/p0");
  assert.equal(full.status, 200);
  assert.equal(full.headers.get("Content-Range"), null);
  assert.equal(full.headers.get("Content-Type"), "application/octet-stream");
  assert.equal(full.headers.get("Cache-Control"), "private, no-store");
  assert.equal(full.headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal(full.headers.get("Content-Security-Policy"), "default-src 'none'; sandbox");

  for (const range of ["bytes=1-0", "bytes=-", "bytes=+1-", "bytes=0- 1", "bytes=abc"])
    assert.equal((await request("/source/p0", { Range: range })).status, 200);
  const part = await request("/media/images%2F0", { Range: "bytes=0-1" });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get("Content-Range"), "bytes 0-1/4");
  assert.equal((await request("/source/p0", { Range: "bytes=1-2" })).status, 502);
  const outside = await request("/source/p0", { Range: "bytes=4-" });
  assert.equal(outside.status, 416);
  assert.equal(outside.headers.get("Content-Range"), "bytes */4");
  assert.equal(outside.body, null);
  assert.equal((await request("/source/p0", { Range: "bytes=0-1,2-3" })).status, 200);

  const head = await handle(
    new Request("https://example.test/source/p0", {
      method: "HEAD",
      headers: { Range: "bytes=0-1" },
    }),
    env,
    board,
    null,
  );

  assert.equal(head.status, 200);
  assert.equal(head.headers.get("Content-Length"), "4");
  assert.equal(head.headers.has("Content-Range"), false);
  assert.equal(head.body, null);
  assert.equal((await request("/source/p1")).status, 404);
  assert.equal((await request("/media/post/p0?v=0")).status, 200);
  assert.equal((await request("/media/post/p0?v=1")).status, 404);
  assert.equal((await request("/media/post/p0?v=0&v=1")).status, 404);
  assert.equal((await request("/media/post/p1?v=0")).status, 404);

  const storage = env.MEDIA;

  for (const [header, range, body, contentRange] of [
    [null, { offset: 0 }, "abcd", null],
    [null, { suffix: 4 }, "abcd", null],
    ["bytes=2-", { offset: 2 }, "cd", "bytes 2-3/4"],
    ["bytes=0-1", { length: 2 }, "ab", "bytes 0-1/4"],
    ["bytes=1-2", { offset: 1, length: 2, suffix: undefined }, "bc", "bytes 1-2/4"],
    ["bytes=-2", { suffix: 2 }, "cd", "bytes 2-3/4"],
    ["bytes=-8", { suffix: 8 }, "abcd", "bytes 0-3/4"],
    ["bytes=0-3", { offset: 0, length: 4 }, "abcd", "bytes 0-3/4"],
    ["bytes=0-1", undefined, "abcd", null],
  ]) {
    env.MEDIA = { get: () => ({ body, size: 4, range }) };
    const response = await request("/source/p0", header ? { Range: header } : {});
    assert.equal(response.status, contentRange ? 206 : 200);
    assert.equal(response.headers.get("Content-Range"), contentRange);
    assert.equal(response.headers.get("Content-Length"), String(body.length));
    assert.equal(await response.text(), body);
  }

  env.MEDIA = storage;

  const preview = async (id) =>
    (
      await handle(new Request(`https://example.test/meme/${id}`), env, board, {
        viewer: "mod",
        admin: 1,
      })
    ).text();

  const unknown = await preview("missing");

  const shell = await handle(
    new Request("https://example.test/meme/p0", { method: "HEAD" }),
    {},
    board,
    null,
  );

  assert.equal(shell.body, null);
  assert.equal(shell.status, 200);
  assert.equal(shell.headers.get("Cache-Control"), "no-store");
  assert.equal(await preview("p0/extra"), unknown);
  assert.equal(await preview("p0%2Fextra"), unknown);
  assert.equal(await preview("p1"), unknown);
  assert.equal(await preview("p3"), unknown);
  assert.doesNotMatch(unknown, /og:image/);
  assert.match(
    await preview("p0"),
    /og:image" content="https:\/\/example.test\/media\/post\/p0\?v=0"/,
  );
  assert.doesNotMatch(await preview("p0"), /<img/);
  db.exec("UPDATE memes SET kind='video' WHERE id='p0'");
  assert.doesNotMatch(await preview("p0"), /og:image/);
});

await test("legacy previews direct people and public media to the configured app", async () => {
  const { board, db } = setup();

  const env = {
    DB: localBinding(db),
    APP_ORIGIN: "https://app.example.test",
    LEGACY_SHARE_ORIGIN: "https://links.example.test",
  };

  const preview = (id) =>
    handle(new Request(`${env.LEGACY_SHARE_ORIGIN}/meme/${id}?return=ignored`), env, board, null);

  const html = await (await preview("p0")).text();
  assert.match(html, /http-equiv="refresh" content="0;url=https:\/\/app.example.test\/meme\/p0"/);
  assert.match(html, /twitter:image" content="https:\/\/app.example.test\/media\/post\/p0\?v=0"/);
  assert.doesNotMatch(html, /ignored|links.example.test|<script/);
  const hidden = await (await preview("p1")).text();
  assert.match(hidden, /<title>The Board<\/title>/);
  assert.doesNotMatch(hidden, /og:image|twitter:image/);
  assert.equal(hidden, (await (await preview("missing")).text()).replaceAll("/missing", "/p1"));
  env.APP_ORIGIN = "";
  assert.equal((await preview("p0")).status, 503);
  db.close();
});

await test("creator staging isolates owners and operations and freezes metadata until expiry", () => {
  const { run, db } = setup();

  const data = {
    operation: "publish",
    submission: "one",
    key: "file",
    digest: "hash",
    mime: "image/png",
    title: "Before",
    tags: "a",
    visibility: "hidden",
    name: "",
  };

  assert.equal(run("creator-store", "a", data), 1);
  assert.equal(
    run("creator-store", "a", { ...data, key: "changed", title: "After", visibility: "public" }),
    0,
  );
  assert.equal(run("creator-file", "b", data).length, 0);
  assert.equal(run("creator-file", "a", { ...data, operation: "template" }).length, 0);
  assert.equal(run("creator-file", "a", data)[0].title, "Before");
  assert.equal(run("creator-file", "a", data)[0].visibility, "hidden");
  assert.equal(run("creator-missing", "b", data), 0);
  assert.equal(run("creator-missing", "a", data), 1);
  const detached = run("creator-file", "a", data)[0];
  assert.equal(detached.key, null);
  assert.equal(detached.digest, data.digest);
  assert.equal(run("creator-store", "a", { ...data, digest: "different" }), 0);
  assert.equal(run("creator-store", "a", { ...data, key: "retry", visibility: "public" }), 1);
  assert.equal(run("creator-missing", "a", data), 0);
  data.key = "retry";
  assert.equal(run("creator-file", "a", data)[0].visibility, "hidden");
  assert.equal(run("creator-file", "a", { ...data, now: 1800001 }).length, 0);
  const commit = { ...data, id: "resumed", kind: "image" };
  assert.equal(run("resume-publish", "a", commit), 0);
  run("retire", "", { key: data.key });
  assert.equal(run("resume-template", "a", { ...commit, name: "Wrong operation" }), 0);
  assert.equal(run("resume-stage", "a", { ...commit, now: 1800001 }), 0);
  assert.equal(run("resume-publish", "a", { ...commit, digest: "changed" }), 0);
  assert.equal(run("resume-publish", "a", commit), 1);
  assert.equal(run("expire-creator", "", { now: 1800001 }), 1);
  db.close();
});

await test("template search pages have stable boundaries for tied timestamps", () => {
  const { db, run } = setup();

  const add = db.prepare(
    "INSERT INTO templates(id,author,name,media_key,created,status) VALUES(?,'a',?,'object',100,'ready')",
  );

  for (let i = 0; i < 45; i++) add.run(`base${i}`, `Base ${i}`);
  const first = run("create", "a", { q: "base" });
  const html = browser("view", "create", "a", "0", JSON.stringify(first), "base");
  assert.equal(first.length, 21);
  assert.equal(html.match(/<span>Use<\/span> <span [^>]+>Base /g).length, 20);
  assert.match(html, /More templates/);
  const second = run("create", "a", { q: "base", cursor: first[19].id });
  assert.equal(second[0].id, first[20].id);
  assert.equal(new Set([...first.slice(0, 20), ...second].map((row) => row.id)).size, 41);
  db.close();
});

await test("template reports retain their target, deletion revokes access, undo is scoped", () => {
  const { run } = setup();
  const data = { id: "t", name: "Base", key: "template.png", kind: "image" };
  assert.equal(run("template", "a", { ...data, submission: null, digest: null }), 1);
  const rows = run("create", "b", { q: "base" });
  assert.match(
    browser("view", "create", "b", "0", JSON.stringify(rows), ""),
    /<span>Use<\/span> <span [^>]+>Base<\/span>/,
  );
  assert.equal(run("flag", "b", { ...data, reason: "other", details: "", uuid: "flag" }), 1);
  assert.equal(run("reports", "mod")[0].template, "t");
  assert.equal(run("discard", "b", data), 0);
  assert.equal(run("discard", "a", data), 1);
  assert.equal(run("media", "", data).length, 0);
  assert.equal(run("restore", "b", data), 0);
  assert.equal(run("restore", "a", data), 1);
  assert.equal(run("media", "", data).length, 1);
  // An owner removal followed by undo is not a moderation decision.
  assert.equal(run("reports", "mod")[0].id, "flag");
  assert.equal(run("dismiss", "mod", { id: "flag" }), 1);
  assert.equal(run("report-discard", "mod", { ...data, report: "flag" }), 0);
  assert.equal(run("flag", "b", { ...data, reason: "other", details: "", uuid: "another" }), 1);
  assert.equal(run("report-discard", "mod", { ...data, report: "another" }), 1);
  assert.equal(run("restore", "mod", data), 1);
  assert.equal(run("reports", "mod").length, 0);
});

await test("admins can step down only while another administrator remains", () => {
  const { run, db } = setup();
  assert.equal(run("promote", "a", { id: "a" }), 0);
  assert.equal(run("demote", "mod", { id: "mod" }), 0);
  assert.equal(run("promote", "mod", { id: "a" }), 1);
  assert.equal(run("demote", "mod", { id: "mod" }), 1);
  assert.equal(run("users", "mod").length, 0);
  assert.equal(run("demote", "mod", { id: "a" }), 0);
  assert.equal(run("demote", "a", { id: "a" }), 0);
  assert.equal(run("promote", "a", { id: "mod" }), 1);
  assert.equal(run("demote", "a", { id: "mod" }), 1);
  assert.equal(db.prepare("SELECT count(*) AS n FROM users WHERE admin=1").get().n, 1);
  db.close();
});

await test("creator previews cap at three per profile and honor audience and media selection", () => {
  const { run, db } = setup();
  db.exec(`UPDATE users SET name='The Example' WHERE id='a';
    UPDATE memes SET kind='video' WHERE id='p1';
    INSERT INTO memes(id,author,title,created,visibility,status,kind,media_key)
      VALUES ('extra','a','Latest',200,'public','ready','image','latest')`);

  for (const q of ["Example type:video", "author:Example type:video"]) {
    const [guest] = run("people", "", { q });
    assert.equal(guest.author, "a");
    assert.equal(guest.id, null);
    assert.equal(run("people", "b", { q })[0].id, "p1");
  }

  assert.equal(run("people", "", { q: "from example" }).length, 0);
  assert.equal(run("people", "", { q: "author:exampel" }).length, 2);
  assert.equal(run("people", "", { q: "author:ample" }).length, 0);
  assert.deepEqual(
    run("search", "", { q: "author:exampel title:latest" }).map((row) => row.id),
    ["extra"],
  );
  assert.equal(run("search", "", { q: "author:ample title:latest" }).length, 0);
  assert.equal(browser("suggest", "tag:", ""), "[]");
  assert.equal(JSON.parse(browser("suggest", "author:@Ex", "")).request.query.q, "ex");
  assert.deepEqual(
    run("authors", "", { q: "@Exampel the" }).map((row) => row.value),
    ["The Example"],
  );
  assert.equal(run("authors", "", { q: "" }).length, 0);
  assert.equal(run("authors", "", { q: "@Ex" })[0].value, "The Example");
  assert.equal(run("authors", "", { q: "ample" }).length, 0);
  db.exec("INSERT INTO registry VALUES('sunrise','user'),('rising sun','user')");
  assert.deepEqual(
    run("tags", "", { q: "SUN" }).map((row) => row.value),
    ["sunrise"],
  );
  const q = 'author:"the example"';
  const people = run("people", "b", { q });
  assert.equal(people.length, 3);
  assert.equal(people[0].id, "extra");

  const html = browser(
    "view",
    "search",
    "b",
    "0",
    JSON.stringify(run("search", "b", { q })),
    q,
    JSON.stringify({ identities: [people[0]], previews: people }),
  );

  assert.match(html, /From matching creators/);
  assert.doesNotMatch(html, /No results|Content matches/);
  assert.equal(html.match(/<article data-post=/g).length, 3);
  assert.equal(run("people", "b", { q: "author:example example" }).length, 0);

  const insert = db.prepare(
    "INSERT INTO memes(id,author,title,created,visibility,status,kind,media_key) VALUES(?,'a','Example',?,'public','ready','image','sample')",
  );

  for (let i = 0; i < 24; i++) insert.run(`article${i}`, 300 + i);
  const previews = run("people", "b", { q: "example" });
  const first = run("search", "b", { q: "example" });
  const next = run("search", "b", { q: "example", cursor: first[19].id });
  const ids = [...previews, ...first.slice(0, 20), ...next].map((row) => row.id);
  assert.equal(ids.length, 28);
  assert.equal(new Set(ids).size, 28);
  assert.equal(run("search", "b", { q }).length, 0);
  assert.match(
    browser("view", "search", "", "0", "[]", "type:gif", "[]"),
    /No matching GIFs.*Show all posts/,
  );
});

await test("creator previews exclude exact media, not unrelated or invisible copies, across pages", () => {
  const { run, db } = setup();
  db.exec(`DELETE FROM memes;
    INSERT INTO memes(id,author,title,created,visibility,status,kind,media_key,digest) VALUES
      ('original','a','Original',10,'public','ready','image','one','shared'),
      ('hidden','a','Hidden',11,'hidden','ready','image','two','members'),
      ('unhashed','a','Unhashed',12,'public','ready','image','three',NULL),
      ('copy','b','Example',1,'public','ready','image','one','shared'),
      ('public','b','Example',2,'public','ready','image','two','members')`);

  const insert = db.prepare(
    "INSERT INTO memes(id,author,title,created,visibility,status,kind,media_key) VALUES(?,'b','Example',?,'public','ready','image','sample')",
  );

  for (let i = 0; i < 22; i++) insert.run(`item${i}`, 100 + i);

  for (const viewer of ["", "b"]) {
    const q = "Example";
    const first = run("search", viewer, { q });
    assert.equal(first.length, 21);
    const next = run("search", viewer, { q, cursor: first[19].id });
    assert.deepEqual(
      next.map((row) => row.id),
      viewer ? ["item1", "item0"] : ["item1", "item0", "public"],
    );
    // The title winner is eligible when no creator profiles are requested.
    assert.deepEqual(
      run("search", viewer, { q: "title:Example", cursor: "item0" }).map((row) => row.id),
      ["public", "copy"],
    );
  }

  db.exec("UPDATE memes SET kind='video' WHERE id='item0'");

  for (const viewer of ["", "b"]) {
    const q = "Example type:video";
    assert.equal(run("people", viewer, { q })[0].id, null);
    assert.deepEqual(
      run("search", viewer, { q }).map((row) => row.id),
      ["item0"],
    );
  }

  db.exec("UPDATE memes SET visibility='hidden' WHERE author='a'");
  assert.equal(run("people", "", { q: "Example" }).length, 0);
  assert.deepEqual(
    run("search", "", { q: "Example", cursor: "item0" }).map((row) => row.id),
    ["public", "copy"],
  );
  db.close();
});

await test("media-specific OCR provenance survives search, disclosure and correction", () => {
  const { run, db } = setup();
  const q = "ocr:hello";

  for (const [kind, label] of [
    ["image", "image"],
    ["gif", "GIF"],
    ["video", "video"],
  ]) {
    db.prepare("UPDATE memes SET kind=?,ocr='Hello' WHERE id='p0'").run(kind);
    const rows = JSON.stringify(run("search", "", { q }));
    assert.ok(
      browser("view", "search", "", "0", rows, q).includes(
        `Text in ${label}:</strong> <mark>Hello</mark>`,
      ),
    );

    for (const viewer of ["", "a"]) {
      const detail = browser("view", "meme", viewer, "0", rows, "");
      assert.ok(detail.includes(`Description, text in ${label} &amp; tags`));
      assert.ok(detail.includes(`<h2>Text in ${label}</h2><p>Hello</p>`));
      assert.equal(detail.includes(`<label>Text in ${label}<textarea`), viewer === "a");
    }
  }

  db.close();
});

await test("search excerpts preserve spelling, escape source content and bound UTF-8 context", () => {
  const { run, db } = setup();
  db.prepare("UPDATE memes SET ocr=? WHERE id='p0'").run(
    "☀".repeat(80) + "<script>U.S.R.</script> & friends" + "星".repeat(120),
  );
  const q = "ocr:usr friends";
  const html = browser("view", "search", "", "0", JSON.stringify(run("search", "", { q })), q);
  assert.match(html, /&lt;script&gt;<mark>U\.S\.R<\/mark>\.&lt;\/script&gt;/);
  assert.match(html, /&amp; <mark>friends<\/mark>/);
  assert.doesNotMatch(html, /<script>|星{32}|�/);
});

function setup() {
  const board = bridge(wasm);
  const db = new DatabaseSync(":memory:");

  const fixtures = {
    users: [{ _id: "a", displayName: "Example" }, { _id: "b" }, { _id: "mod", isAdmin: true }],
    authAccounts: [{ provider: "google", userId: "a", providerAccountId: "subject" }],
    memes: ["public", "private", "hidden", "public"].map((visibility, i) => ({
      _id: `p${i}`,
      authorId: "a",
      visibility,
      tags: [],
      mediaType: "image",
      mediaKey: `images/${i}`,
      title: '<img onerror="bad">',
      status: i === 3 ? "deleted" : "ready",
      _creationTime: 123.5,
    })),
    memeIndexes: [
      {
        _id: "i0",
        memeId: "p0",
        status: "ready",
        description: "sunset",
        contentEditedAt: 42,
        aiTags: ["dusk, sky"],
      },
    ],
  };

  convert(db, (table) => fixtures[table] || []);

  function run(action, viewer = "", args = {}) {
    const adapter = {
      prepare(sql) {
        return {
          bind(...values) {
            const query = db.prepare(sql);

            return query.columns().length ? query.all(...values) : query.run(...values).changes;
          },
        };
      },
    };

    return statement(adapter, board, action, {
      viewer,
      id: "p0",
      now: 1,
      cursor: "",
      ...args,
    });
  }

  return { run, db, board };
}

await test("cold feed markup is opt-in and matches the viewer's authorized browser render", async () => {
  const { db, board } = setup();
  const env = { DB: localBinding(db) };

  async function read(path, user, headers = { "X-Board-View": "feed-v1" }) {
    const response = await handle(
      new Request(`https://board.invalid/api/${path}`, { headers }),
      env,
      board,
      user,
    );

    assert.equal(response.status, 200);
    assert.equal(response.headers.get("Cache-Control"), "private, no-store");

    return response.json();
  }

  for (const user of [
    null,
    { viewer: "b", admin: 0 },
    { viewer: "a", admin: 0 },
    { viewer: "mod", admin: 1 },
  ]) {
    const { view, viewer, admin, rows } = await read("feed?id=&q=&cursor=", user);
    assert.equal(view, browser("view", "feed", viewer, admin, JSON.stringify(rows), "", "[]"));
    assert.ok(view.includes("&lt;img"));
    assert.ok(!view.includes('<img onerror="bad">'));

    if (!user) assert.doesNotMatch(view, /data-post="p[12]"/);
  }

  assert.equal((await read("feed", null, {})).view, undefined);
  assert.equal((await read("feed?cursor=p0", null)).view, undefined);
  assert.equal((await read("search?q=sunset", null)).view, undefined);
});

await test("review and role pages reach every row past 100, including tied names", () => {
  const { db, run } = setup();

  for (let i = 0; i < 105; i++) {
    const user = `person${i}`;
    db.prepare("INSERT INTO users(id,name) VALUES(?,'Same')").run(user);
    run("report", user, { uuid: `report${i}`, reason: "spam", details: "" });
  }

  for (const action of ["users", "reports"]) {
    assert.equal(run(action, "a").length, 0);
    const found = new Set();
    let cursor = "";

    for (let page = 0; page < 6; page++) {
      const rows = run(action, "mod", { cursor });
      const html = browser("view", action, "mod", "1", JSON.stringify(rows), "");
      assert.equal(html.includes(`More ${action}`), page < 5);

      for (const row of rows.slice(0, 20)) found.add(row.id);
      cursor = rows[19]?.id;
    }

    assert.equal(found.size, action === "users" ? 108 : 105);
  }

  db.close();
});

await test("offline conversion rolls back ambiguous identities and orphaned posts", () => {
  const post = {
    _id: "post",
    authorId: "owner",
    mediaKey: "example",
    tags: [],
    _creationTime: 100,
    visibility: "public",
    status: "ready",
    mediaType: "image",
  };

  const users = [{ _id: "owner" }];

  for (const rows of [
    { users, memes: [{ ...post, contentHashVerified: true, contentHash: "invalid" }] },
    {
      users,
      memes: [post],
      memeIndexes: ["pending", "ready"].map((status) => ({ _id: status, memeId: "post", status })),
    },
    {
      authAccounts: [
        { provider: "google", userId: "a", providerAccountId: "one" },
        { provider: "google", userId: "a", providerAccountId: "two" },
      ],
    },
    { authAccounts: [{ provider: "google", userId: "missing", providerAccountId: "one" }] },
    ...["ready", "pending", "failed"].map((status) => ({
      memeIndexes: [{ _id: "i", memeId: "missing", status }],
    })),
    { memes: [post] },
  ]) {
    const db = new DatabaseSync(":memory:");
    assert.throws(
      () => convert(db, (table) => rows[table] ?? []),
      /Ambiguous Google account|Google account without user|FOREIGN KEY|Orphaned content|Index without post|Multiple indexes|Malformed verified original digest/,
    );
    assert.equal(
      db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='table'").get().n,
      0,
    );
    db.close();
  }
});

await test("offline conversion preserves identity and excludes legacy private and deleted media", () => {
  const { run, db } = setup();
  assert.equal(db.prepare("SELECT id FROM users WHERE google_sub='subject'").get().id, "a");
  assert.equal(db.prepare("SELECT corrected_at FROM memes WHERE id='p0'").get().corrected_at, 42);
  assert.equal(run("search", "", { q: 'tag:"dusk, sky"' }).length, 1);
  assert.deepEqual(
    run("feed").map((r) => r.id),
    ["p0"],
  );
  assert.deepEqual(
    run("feed", "b").map((r) => r.id),
    ["p2", "p1", "p0"],
  );
  assert.deepEqual(
    run("feed", "b", { cursor: "p1" }).map((r) => r.id),
    ["p0"],
  );
  assert.equal(run("media", "", { key: "images/1" }).length, 0);
  assert.equal(run("source", "mod", { id: "p3" }).length, 0);
  assert.equal(run("search", "", { q: "sunset" }).length, 1);
  assert.throws(() => verifyMedia(db, new Set()), /Missing 3/);
  verifyMedia(db, new Set(["images/0", "images/1", "images/2"]));
  assert.equal(run("search", "", { q: "' OR 1=1 --" }).length, 0);
});

await test("offline mappings preserve corrections, shared undo windows and current media only", () => {
  const db = new DatabaseSync(":memory:");

  const post = {
    authorId: "owner",
    mediaKey: "shared",
    tags: ["a,b"],
    _creationTime: 101.75,
    visibility: "public",
    mediaType: "image",
    status: "ready",
  };

  const rows = {
    users: [{ _id: "owner", isAdmin: true, _creationTime: 50.5 }],
    authAccounts: [{ provider: "google", userId: "owner", providerAccountId: "example" }],
    memes: [
      { ...post, _id: "current", mediaEditedAt: 1, optimization: { contentType: "image/png" } },
      {
        ...post,
        _id: "finalized",
        status: "deleted",
        deletedAt: 100,
        deletionKind: "owner",
        mediaKey: "gone",
        originalMediaKey: "released",
        contentHashVerified: true,
        contentHash: "a".repeat(64),
      },
      { ...post, _id: "pending" },
      { ...post, _id: "failed" },
      {
        ...post,
        _id: "deleted",
        status: "deleted",
        deletedAt: 100,
        reclaimJobId: "job",
        originalMediaKey: "original",
      },
    ],
    memeIndexes: [
      { _id: "a", memeId: "current", status: "ready", contentEditedAt: 123, aiTags: ["corrected"] },
      { _id: "b", memeId: "pending", status: "pending", attempts: 2 },
      { _id: "c", memeId: "failed", status: "failed" },
    ],
    templates: [
      {
        _id: "base",
        authorId: "owner",
        mediaKey: "shared",
        status: "deleted",
        deletedAt: 200,
        reclaimJobId: "job2",
        name: "Base",
        _creationTime: 75,
      },
    ],
    reports: [
      {
        _id: "report",
        reporterId: "owner",
        memeId: "current",
        reason: "spam",
        status: "resolved",
        resolvedBy: "owner",
        _creationTime: 123.5,
      },
    ],
    tagRegistry: [{ _id: "tag", name: "corrected", origin: "ai" }],
    mediaFingerprints: [
      { _id: "one", memeId: "current", mediaKey: "shared", fingerprint: { hashes: ["current"] } },
      { _id: "two", memeId: "current", mediaKey: "old", fingerprint: { hashes: ["obsolete"] } },
    ],
  };

  convert(db, (table) => rows[table] ?? []);
  const scalar = (sql) => Object.values(db.prepare(sql).get())[0];
  assert.equal(
    scalar("SELECT count(*) FROM source_content WHERE collection IN ('authAccounts','users')"),
    0,
  );
  assert.equal(scalar("SELECT deletion_kind FROM memes WHERE id='finalized'"), null);
  assert.throws(() => verifyMedia(db, new Set(["shared"])), /Missing 1/);
  verifyMedia(db, new Set(["shared", "original"]));
  assert.equal(scalar("SELECT joined FROM users WHERE admin=1"), 50);
  assert.equal(scalar("SELECT origin FROM registry WHERE name='corrected'"), "user");
  assert.equal(scalar("SELECT after_ms FROM retired WHERE media_key='shared'"), 86400200);
  assert.equal(scalar("SELECT after_ms FROM retired WHERE media_key='original'"), 86400100);
  assert.equal(scalar("SELECT deleted_by FROM templates"), "owner");
  assert.equal(scalar("SELECT meme FROM reports"), "current");
  assert.equal(scalar("SELECT created FROM reports"), 123.5);
  assert.equal(scalar("SELECT resolved_by FROM reports"), "owner");
  assert.equal(scalar("SELECT attempts FROM memes WHERE id='pending'"), 2);
  assert.equal(scalar("SELECT attempts FROM memes WHERE id='failed'"), 3);
  assert.equal(scalar("SELECT mime FROM memes WHERE revision=1"), "image/png");
  assert.equal(
    scalar("SELECT json_extract(fingerprint,'$.hashes[0]') FROM memes WHERE id='current'"),
    "current",
  );
  db.close();
});

await test("offline byte verification checks distinct original and delivery objects", async () => {
  const { db } = setup();
  db.exec("UPDATE memes SET media_key='pwa-192.png',original_key='pwa-512.png'");
  const root = new URL("../public/", import.meta.url);

  const inventory = ["pwa-192.png", "pwa-512.png"].map((key) => {
    const bytes = readFileSync(new URL(key, root));

    return { key, size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") };
  });

  const check = (rows) => verifyBytes(db, rows, fileURLToPath(root));
  db.prepare("UPDATE memes SET digest=?").run(inventory[0].sha256);
  await assert.rejects(check(inventory), /Verified original digest mismatch/);
  db.prepare("UPDATE memes SET digest=?").run(inventory[1].sha256);
  assert.equal(await check(inventory), 2);
  await assert.rejects(check(inventory.slice(0, 1)), /Missing 1/);
  await assert.rejects(check([...inventory, inventory[0]]), /duplicate/);

  for (const size of [0, -1, 0.5, "1", Number.MAX_SAFE_INTEGER + 1])
    await assert.rejects(check([...inventory, { ...inventory[0], key: "extra", size }]), /Invalid/);
  await assert.rejects(check([{ ...inventory[0], sha256: "A".repeat(64) }]), /Invalid/);
  await assert.rejects(check([{ ...inventory[0], size: 1 }, inventory[1]]), /mismatch/);
  inventory[0].sha256 = inventory[1].sha256;
  await assert.rejects(check(inventory), /mismatch/);
  db.close();
});

await test("Blood browser module escapes records and controls edit affordances", () => {
  const { run } = setup();

  const view = (viewer) =>
    browser("view", "feed", viewer, "0", JSON.stringify(run("feed", viewer)), "");

  assert.match(view(""), /&lt;img onerror=&quot;bad&quot;&gt;/);
  assert.match(view(""), /aria-label="Open &lt;img onerror=&quot;bad&quot;&gt;\. sunset"/);
  assert.doesNotMatch(view("b"), /Edit details/);
  assert.match(view("a"), /Edit details/);
});

await test("reading places evict the oldest entry and update a revisited anchor", () => {
  const { db } = setup();
  const place = (key) => ({ key: String(key), pages: 2, y: 100, anchor: "post", top: -10.5 });
  const previous = Array.from({ length: 100 }, (_, i) => place(i));
  const saved = browser("places", JSON.stringify(previous), JSON.stringify(place(100)));

  const updated = JSON.parse(
    browser("places", saved, JSON.stringify({ ...place(45), top: 2.25, reasons: true })),
  );

  assert.equal(updated.length, 100);
  assert.deepEqual(updated[0], { ...place(45), top: 2.25, reasons: true });
  assert.equal(updated[1].key, "100");
  assert.equal(updated.at(-1).key, "98");
  assert.deepEqual(JSON.parse(browser("saved-place", JSON.stringify(updated), "45")), updated[0]);
  assert.equal(browser("saved-place", JSON.stringify(updated), "99"), "null");
  const anchor = `1_128_${"a".repeat(128)}${"b".repeat(128)}`;
  const pair = { ...place(101), anchor };
  assert.deepEqual(JSON.parse(browser("saved-place", JSON.stringify([pair]), "101")), {
    ...pair,
    reasons: false,
  });
  assert.equal(browser("saved-place", '[{"key":"45"}]', "45"), "null");
  db.close();
});

await test("suggestions and tag links round-trip literal quotes and backslashes", () => {
  const { db, run } = setup();
  const value = 'say "hi" \\ now';

  const [{ before: q }] = JSON.parse(
    browser("suggest", "type:image tag:sa", "", JSON.stringify([{ value }])),
  );

  assert.equal(q, `type:image tag:${JSON.stringify(value)}`);
  db.prepare("UPDATE memes SET tag_values=? WHERE id='p0'").run(JSON.stringify([value]));
  assert.deepEqual(
    run("search", "", { q }).map((row) => row.id),
    ["p0"],
  );
  db.close();
});

await test("search composes fields, phrases, live creator names and guest visibility", () => {
  const { run, db } = setup();
  db.exec(`UPDATE memes SET title='A U.S.R. meeting', tags='work, office', tag_values='["work","office"]' WHERE id='p0';
    UPDATE memes SET title='meeting',kind='video' WHERE id='p1'`);
  assert.equal(
    run("correct", "a", {
      revision: 0,
      description: "Red chairs",
      ocr: "Daily news",
      transcript: "hello world",
      ai_tags: "conference",
    }),
    1,
  );
  const ids = (q, viewer = "") => run("search", viewer, { q }).map((row) => row.id);
  assert.deepEqual(
    ids(
      'type:image author:"Example" tag:work tag:conference title:usr description:"red chairs" ocr:daily transcript:"hello world"',
    ),
    ["p0"],
  );
  assert.deepEqual(ids("the news from Example"), ["p0"]);
  assert.deepEqual(ids("title:meting ocr:dailz description:chxirss"), ["p0"]);
  assert.deepEqual(ids('title:"meting"'), []);
  assert.deepEqual(ids("tag:officf"), []);
  assert.deepEqual(ids("transcript:meting"), []);
  assert.deepEqual(ids("description:chairsides"), ["p0"]);
  assert.deepEqual(ids("description:chzzzz"), []);
  const typo = "transcript:helo";
  const matches = run("search", "", { q: typo });
  assert.deepEqual(
    matches.map((row) => row.id),
    ["p0"],
  );
  assert.match(
    browser("view", "search", "", "0", JSON.stringify(matches), typo),
    /Transcript:<\/strong> <mark>hello<\/mark> world/,
  );
  const videoRows = JSON.stringify([{ ...matches[0], kind: "video" }]);
  const speech = browser("view", "search", "", "0", videoRows, typo);
  assert.equal(speech.match(/href="\/meme\/p0\?focus=transcript"/g)?.length, 2);
  assert.doesNotMatch(
    browser("view", "search", "", "0", videoRows, "title:meeting"),
    /focus=transcript/,
  );
  assert.deepEqual(ids("title:meting type:video"), []);
  assert.deepEqual(ids("title:meting type:video", "b"), ["p1"]);
  assert.deepEqual(ids("tag:off"), []);
  assert.deepEqual(ids('"meeting work"'), []);
  assert.deepEqual(ids('"work, office"'), []);
  db.prepare("UPDATE memes SET transcript=? WHERE id='p0'").run("🌲 Hello\t \n  world!");
  assert.deepEqual(ids('transcript:"hello   world"'), ["p0"]);
  assert.deepEqual(ids('transcript:"hello, world"'), []);
  assert.deepEqual(ids('ocr:"hello world"'), []);
  assert.deepEqual(ids("o.f.f.i.c.e"), ["p0"]);
  assert.deepEqual(ids('"o.f.f.i.c.e"'), []);
  assert.deepEqual(ids("type:video"), []);
  assert.deepEqual(ids("type:video", "b"), ["p1"]);
  assert.deepEqual(ids("type:gif"), []);
  run("rename", "a", { name: "Renamed" });
  assert.deepEqual(ids("example chairs"), []);
  assert.deepEqual(ids("renamed chairs"), ["p0"]);
  assert.throws(() => ids("type:video type:image"), /one media type/);
  assert.throws(() => ids("unknown:value"), /Unknown search field/);
  assert.throws(() => ids('title:"open'), /Close the quoted phrase/);
});

await test("hosted D1 caps GLOB patterns at 50 bytes, including Unicode ranges and long queries", () => {
  const { run, db } = setup();
  const sqlite = new DatabaseSync(":memory:");
  const glob = sqlite.prepare("SELECT ? GLOB ? AS matched");
  db.function("glob", (pattern, text) => {
    assert.ok(Buffer.byteLength(pattern) <= 50, "D1 GLOB limit exceeded");

    return glob.get(text, pattern).matched;
  });
  const long = "élève".repeat(15);
  const tag = long.toUpperCase();
  db.prepare("UPDATE memes SET title=?,tag_values=? WHERE id='p0'").run(
    `bobcat—CAT ${tag} 東京。Б.Б.С.`,
    JSON.stringify([tag]),
  );

  for (const q of [
    "cat",
    "title:ббс",
    "title:東京",
    `title:${long}`,
    `title:"${long}"`,
    `tag:${long}`,
  ]) {
    assert.equal(run("search", "", { q })[0]?.id, "p0", q);
  }

  assert.equal(run("search", "", { q: "title:京" }).length, 0);
  db.exec("UPDATE memes SET title='baaaaaaa' WHERE id='p0'");
  assert.equal(run("search", "", { q: "title:a" }).length, 0);
  sqlite.close();
  db.close();
});

await test("Unicode search preserves source offsets and quoted wildcard characters", () => {
  const { run, db } = setup();
  db.exec(`UPDATE memes SET title='K—ÉCOLE！東京。Москва', transcript='Été [*]? 🌳', tag_values='["CAFÉ"]' WHERE id='p0';
    UPDATE users SET name='ÇAĞLA' WHERE id='a'`);
  const q = "title:école！東京 title:МОСКВА tag:café";
  const rows = run("search", "", { q });
  assert.deepEqual(
    rows.map((row) => row.id),
    ["p0"],
  );
  const html = browser("view", "search", "", "0", JSON.stringify(rows), q);
  assert.match(html, /K—<mark>ÉCOLE<\/mark>！<mark>東京<\/mark>。<mark>Москва<\/mark>/);
  assert.equal(run("search", "", { q: 'transcript:"été [*]?"' }).length, 1);
  assert.equal(run("search", "", { q: 'transcript:"été *🌳"' }).length, 0);
  assert.equal(run("authors", "", { q: "çağ" })[0].value, "ÇAĞLA");
  assert.equal(run("people", "", { q: "author:çağla" })[0].name, "ÇAĞLA");
  db.exec("UPDATE memes SET title='Б.Б.С. — 東京' WHERE id='p0'");
  const initials = run("search", "", { q: "title:ббс" });
  assert.match(
    browser("view", "search", "", "0", JSON.stringify(initials), "title:ббс"),
    /<mark>Б.Б.С<\/mark>/,
  );
  assert.equal(run("search", "", { q: "title:б.б.с." }).length, 1);
  assert.equal(run("search", "", { q: "title:京" }).length, 0);
  db.close();
});

await test("Unicode typos and reverse prefixes respect word boundaries and source spelling", () => {
  const { run, db } = setup();
  db.exec(`UPDATE memes SET title='Paris—ÉCOLE！東京。МОСКВА' WHERE id='p0';
    UPDATE users SET name='ÇAĞLA' WHERE id='a'`);

  for (const [q, spelling] of [
    ["title:écolx", "ÉCOLE"],
    ["title:東海", "東京"],
    ["title:масква", "МОСКВА"],
    ["title:московский", ""],
    ["title:москвасити", "МОСКВА"],
    ["title:éxolx", ""],
    ['title:"écolx"', ""],
  ]) {
    const rows = run("search", "", { q });
    assert.deepEqual(
      rows.map((row) => row.id),
      spelling ? ["p0"] : [],
      q,
    );

    if (spelling) {
      const html = browser("view", "search", "", "0", JSON.stringify(rows), q);
      assert.ok(html.includes(`<mark>${spelling}</mark>`), q);
    }
  }

  assert.equal(run("people", "", { q: "author:çağlx" })[0].name, "ÇAĞLA");
  assert.equal(run("authors", "", { q: "çağlx" })[0].value, "ÇAĞLA");
  const q = `${"é".repeat(20)} `.repeat(24);
  const plan = JSON.parse(bridge(wasm)("statement", "search", q, "", ""));
  assert.equal(JSON.parse(plan.terms).length, 24);
  db.prepare("UPDATE memes SET transcript=? WHERE id='p0'").run(`${"界".repeat(7000)}。ÉCOLE`);
  assert.equal(run("search", "", { q: "transcript:écolx" })[0].id, "p0");
  db.close();
});

await test("content search distinguishes initials, word starts and literal punctuation", () => {
  const { run, db } = setup();
  db.exec("UPDATE memes SET title='go.bar / wheeling [U.S.R.] ox' WHERE id='p0'");
  const ids = (q) => run("search", "", { q }).map((row) => row.id);
  // A three-letter first word would independently qualify as a reverse prefix.
  assert.deepEqual(ids("title:gobar"), []);
  assert.deepEqual(ids("title:go-bar"), ["p0"]);
  assert.deepEqual(ids("title:go-missing"), []);
  assert.deepEqual(ids("title:eling"), []);
  assert.deepEqual(ids('title:"eling"'), ["p0"]);
  assert.deepEqual(ids("title:whee"), ["p0"]);
  assert.deepEqual(ids("title:usr"), ["p0"]);
  assert.deepEqual(ids("title:u.s.r."), ["p0"]);
  assert.deepEqual(ids("title:oxx"), ["p0"]);
  assert.throws(() => ids("title:" + "abc-".repeat(25)), /24 search terms/);
});

await test("relevance precedes chronology and a page boundary does not repeat results", () => {
  const { run, db } = setup();
  db.exec("UPDATE memes SET title='sunset' WHERE id='p0'");

  const insert =
    db.prepare(`INSERT INTO memes(id,author,created,visibility,status,kind,media_key,ocr)
    VALUES(?,'a',200,'public','ready','image','sample','sunset')`);

  for (let i = 0; i < 24; i++) insert.run(`row-${i}`);
  const first = run("search", "", { q: "sunset" });
  assert.equal(first.length, 21);
  assert.equal(first[0].id, "p0");
  const next = run("search", "", { q: "sunset", cursor: first[19].id });
  assert.equal(next.length, 5);
  assert.equal(new Set([...first.slice(0, 20), ...next].map((row) => row.id)).size, 25);
});

await test("format-only pages collapse matching copies before applying the cursor", () => {
  const { db, run, board } = setup();
  const q = "type:image type:image";
  assert.equal(JSON.parse(board("read-plan", "search", q, "", "", "")).secondary, "");
  assert.equal(
    JSON.parse(browser("continuation", "/search", "false", q, "", "p0")).endpoint,
    "search",
  );
  db.exec("UPDATE memes SET digest='same',created=CASE id WHEN 'p1' THEN 5 ELSE 10 END");

  const insert = db.prepare(
    "INSERT INTO memes(id,author,title,created,visibility,status,kind,media_key,digest) VALUES(?,'a','sample',?,'public','ready','image','sample',?)",
  );

  for (let i = 0; i < 24; i++) insert.run(`new${i}`, 100 + i, i === 23 ? "same" : null);
  const ids = (viewer, cursor = "") => run("search", viewer, { q, cursor }).map((row) => row.id);
  assert.equal(ids("")[0], "new22");
  assert.equal(ids("b")[0], "new22");
  assert.deepEqual(ids("", "p1"), []);
  assert.deepEqual(ids("b", "new23"), []);

  for (const viewer of ["", "b"]) {
    const tail = ids(viewer, ids(viewer)[19]);
    assert.deepEqual(tail, ["new2", "new1", "new0", viewer ? "p1" : "p0"]);
    assert.deepEqual(
      tail,
      run("feed", viewer, { cursor: "new3" }).map((row) => row.id),
    );
    assert.equal(run("search", viewer, { q: "title:sample type:image" })[0].id, "new23");
  }

  db.close();
});

await test("only owner can undo, strictly within 24 hours; moderator removal is final", () => {
  const { run } = setup();
  assert.equal(run("delete", "b"), 0);
  assert.equal(run("delete", "a"), 1);
  assert.equal(run("undo", "b"), 0);
  assert.equal(run("undo", "a", { now: 86400001 }), 0);
  assert.equal(run("undo", "a", { now: 86400000 }), 1);
  assert.equal(run("remove", "mod"), 1);
  assert.equal(run("undo", "a"), 0);
});

await test("owner hides leave reports open; queue decisions affect only the selected report", () => {
  const { db, run } = setup();
  const data = { reason: "spam", details: "" };
  assert.equal(run("report", "b", { ...data, uuid: "z", now: 10 }), 1);
  assert.equal(run("report", "mod", { ...data, uuid: "a", now: 20 }), 1);
  assert.equal(run("hide", "a"), 1);
  const rows = run("reports", "mod");
  assert.deepEqual(
    rows.map((row) => row.id),
    ["z", "a"],
  );
  assert.equal(rows[0].visibility, "hidden");
  assert.equal(run("report-hide", "mod", { report: "z" }), 0);
  assert.equal(run("dismiss", "mod", { id: "z", now: 30 }), 1);
  assert.equal(run("reports", "mod", { cursor: "z" })[0].id, "a");
  assert.equal(run("report-remove", "mod", { report: "a", now: 40 }), 1);
  assert.equal(run("meme", "mod").length, 0);
  assert.deepEqual(
    db
      .prepare("SELECT resolution,resolved_by,resolved_at FROM reports ORDER BY created")
      .all()
      .map((row) => Object.values(row)),
    [
      ["dismiss", "mod", 30],
      ["remove", "mod", 40],
    ],
  );
  assert.equal(run("report", "b", { ...data, id: "p1", uuid: "first" }), 1);
  assert.equal(run("report", "mod", { ...data, id: "p1", uuid: "next" }), 1);
  db.exec("UPDATE memes SET visibility='public' WHERE id='p1'");
  assert.equal(run("report-hide", "mod", { id: "p1", report: "first" }), 1);
  assert.deepEqual(
    run("reports", "mod").map((row) => row.id),
    ["next"],
  );
  db.close();
});

await test("report upgrade preserves legacy rows without inventing timestamps or moderators", () => {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE users(id TEXT PRIMARY KEY,admin INTEGER);
  CREATE TABLE memes(id TEXT PRIMARY KEY,visibility TEXT,status TEXT,deleted REAL,deletion_kind TEXT);
  CREATE TABLE templates(id TEXT PRIMARY KEY,status TEXT,deleted REAL,deleted_by TEXT);
  CREATE TABLE reports(id TEXT PRIMARY KEY, meme TEXT, template TEXT, status TEXT);
  CREATE TRIGGER resolve_moderated AFTER UPDATE ON memes BEGIN UPDATE reports SET status='resolved'; END;
  CREATE TRIGGER resolve_template AFTER UPDATE ON templates BEGIN UPDATE reports SET status='resolved'; END;
  INSERT INTO users VALUES('mod',1);
  INSERT INTO memes(id,visibility,status) VALUES('p','public','ready');
  INSERT INTO reports VALUES('old','p',null,'open');`);
  db.exec(readFileSync(new URL("upgrade-reports.sql", import.meta.url), "utf8"));
  db.exec("UPDATE memes SET visibility='hidden'");
  assert.deepEqual(
    Object.values(db.prepare("SELECT status,created,resolved_by FROM reports").get()),
    ["open", 0, null],
  );
  db.prepare(bridge(wasm)("query", "report-remove")).run({
    id: "p",
    viewer: "mod",
    report: "old",
    now: 3,
  });
  assert.equal(db.prepare("SELECT status FROM memes").get().status, "deleted");
  db.close();
});

await test("post report receipts follow only the reporter until resolution", () => {
  const { run, db } = setup();

  const view = (viewer) =>
    browser("view", "feed", viewer, "0", JSON.stringify(run("meme", viewer)), "");

  assert.equal(run("report", "b", { uuid: "r", reason: "spam", details: "" }), 1);

  for (const [action, args] of [
    ["feed", {}],
    ["people", { q: "Example" }],
    ["search", { q: "sunset" }],
  ]) {
    const rows = run(action, "b", args);
    assert.equal(rows.find((row) => row.id === "p0")?.reported, 1, action);
    assert.ok(rows.every((row) => row.id === "p0" || !row.reported));
  }

  assert.match(view("b"), /Report submitted/);
  assert.doesNotMatch(view("b"), /data-report|class="overflow"/);

  for (const viewer of ["", "a", "mod"]) assert.equal(run("meme", viewer)[0].reported, 0);
  assert.equal(run("dismiss", "mod", { id: "r" }), 1);
  assert.match(view("b"), /data-report/);
  db.close();
});

await test("one open report and admin-only resolution", () => {
  const { run } = setup();
  const data = { uuid: "r", reason: "spam", details: "" };
  assert.equal(run("report", "a", data), 0);
  assert.equal(run("report", "b", data), 1);
  assert.equal(run("report", "b", { ...data, uuid: "r2" }), 0);
  assert.equal(run("reports", "b").length, 0);
  assert.equal(run("reports", "mod").length, 1);
  assert.equal(run("report-remove", "b", { report: "r" }), 0);
  assert.equal(run("report-remove", "mod", { report: "r", id: "p1" }), 0);
  assert.equal(run("dismiss", "mod", { id: "r" }), 1);
  assert.equal(run("report-remove", "mod", { report: "r" }), 0);
  assert.equal(run("report", "b", { ...data, uuid: "r3" }), 1);
  assert.equal(run("delete", "a"), 1);
  assert.equal(run("reports", "mod").length, 0);
  assert.equal(run("undo", "a"), 1);
  assert.equal(run("reports", "mod").length, 1);
  assert.equal(run("report-hide", "mod", { report: "r3" }), 1);
  assert.equal(run("report-remove", "mod", { report: "r3" }), 0);
  assert.equal(run("reports", "mod").length, 0);
  assert.equal(run("meme", "a")[0].visibility, "hidden");
});

await test("verified duplicates use separate public and signed-in representatives", () => {
  const { run, db } = setup();
  db.exec("UPDATE memes SET digest='same',created=CASE WHEN id='p1' THEN 1 ELSE 10 END");
  assert.deepEqual(
    run("feed").map((p) => p.id),
    ["p0"],
  );
  assert.equal(run("feed")[0].alternates, 0);
  assert.deepEqual(
    run("feed", "b").map((p) => p.id),
    ["p1"],
  );
  assert.equal(run("profile", "b", { id: "a" }).length, 3);
  assert.equal(run("alternates", "b", { id: "p1" }).length, 2);
  assert.equal(run("alternates", "", { id: "p1" }).length, 0);
  assert.equal(run("search", "b", { q: "sunset" })[0].id, "p0");
  assert.equal(run("search", "b", { q: "author:Example title:img" }).length, 1);
  assert.equal(run("random", "b", { id: "p0" }).length, 0);
  assert.equal(run("next", "b", { id: "p0" }).length, 0);
  assert.equal(
    run("publish", "b", {
      id: "added",
      submission: null,
      title: "New",
      tags: "",
      kind: "image",
      key: "new",
      visibility: "public",
      digest: "same",
      now: 50,
    }),
    1,
  );
  assert.equal(run("meme", "", { id: "added" })[0].description, "sunset");

  for (const viewer of ["", "a"])
    assert.equal(run("meme", viewer, { id: "added" })[0].original, "");

  for (const viewer of ["b", "mod"])
    assert.equal(run("meme", viewer, { id: "added" })[0].original, "p1");
  assert.equal(run("delete", "a", { id: "p0" }), 1);
  assert.equal(run("feed")[0].id, "added");
});

await test("index corrections track provenance and cannot cross a crop revision", () => {
  const { db, run } = setup();
  db.exec("UPDATE memes SET safety='offensive',provider='fixture',model='sample' WHERE id='p0'");

  const edit = {
    description: "Forest",
    ocr: "Canopy",
    transcript: "",
    ai_tags: '"oak, elm", tree',
    revision: 0,
  };

  assert.equal(run("correct", "b", edit), 0);
  assert.equal(run("correct", "a", edit), 1);
  const post = run("meme")[0];
  assert.equal(post.corrected, 1);
  assert.equal(post.safety, "offensive");
  assert.equal(post.provider, "fixture");
  assert.equal(post.model, "sample");
  assert.equal(run("search", "", { q: 'tag:"oak, elm"' }).length, 1);
  assert.equal(run("search", "", { q: "tag:oak" }).length, 0);
  assert.equal(
    db.prepare("SELECT origin FROM registry WHERE name='oak, elm'").get().origin,
    "user",
  );
  const detail = (viewer) => browser("view", "meme", viewer, "0", JSON.stringify([post]), "", "");
  assert.match(detail("a"), /name="revision" value="0"/);
  assert.match(detail(""), /Index corrected by an owner/);
  assert.doesNotMatch(detail(""), /Save corrections/);
  run("retire", "", { key: "new" });
  run("crop-upload", "a", { revision: 0, key: "new", digest: "new", uuid: "ticket" });
  assert.equal(run("crop", "a", { revision: 0, submission: "ticket" }), 1);
  db.exec("UPDATE memes SET indexed=1 WHERE id='p0'");
  assert.equal(run("correct", "a", edit), 0);
  assert.equal(run("meme")[0].corrected, 0);
  assert.equal(run("search", "", { q: 'tag:"oak, elm"' }).length, 0);
  db.close();
});

await test("owner edits merge independent fields, reject conflicts and invalidate stale crops", () => {
  const { run, db } = setup();
  db.exec("UPDATE memes SET title='before',tags='red' WHERE id='p0'");
  const edit = { old_title: "before", old_tags: "red", title: "after", tags: "red" };
  assert.equal(run("edit", "a", edit), 1);
  assert.equal(run("edit", "a", { ...edit, title: "before", tags: "blue" }), 1);
  assert.equal(run("edit", "a", { ...edit, title: "conflict", tags: "green" }), 0);
  const post = run("meme")[0];
  assert.equal(post.title, "after");
  assert.equal(post.tags, "blue");
  const upload = { revision: 0, key: "updated", digest: "fresh", uuid: "ticket" };
  db.exec("UPDATE memes SET submission='initial',digest='original' WHERE id='p0'");
  const crop = { revision: 0, submission: "ticket" };
  assert.equal(run("crop-upload", "mod", upload), 0);
  assert.equal(run("crop-upload", "a", upload), 1);
  run("retire", "", { key: "updated" });
  assert.equal(run("meme")[0].revision, 0);
  assert.equal(run("crop", "a", { ...crop, id: "p1" }), 0);
  assert.equal(run("crop", "a", { ...crop, now: 1800001 }), 0);
  assert.equal(run("crop", "mod", crop), 0);
  assert.equal(run("crop", "a", crop), 1);
  assert.equal(run("crop", "a", crop), 0);
  assert.equal(run("crop-receipt", "a", crop)[0].state, "accepted");
  assert.equal(run("crop-receipt", "mod", crop).length, 0);
  assert.equal(run("expire-crops", "", { now: 1800001 }), 1);
  assert.equal(run("search", "", { q: "sunset" }).length, 0);
  assert.equal(run("meme")[0].revision, 1);
  assert.equal(run("receipt", "a", { submission: "initial" })[0].digest, "original");
  assert.equal(db.prepare("SELECT digest FROM memes WHERE id='p0'").get().digest, "fresh");
});

await test("expired, collected and competing crop uploads cannot replace a post", () => {
  const { run, db } = setup();

  for (const key of ["gone", "late", "winner", "loser"]) {
    run("retire", "", { key });
    run("crop-upload", "a", { key, uuid: key, digest: key, revision: 0 });
  }

  run("reclaimed", "", { key: "gone" });
  db.exec("UPDATE retired SET after_ms=1 WHERE media_key='late'");
  const attempt = (submission) => ({ submission, revision: 0 });

  for (const key of ["gone", "late"]) {
    assert.equal(run("crop", "a", attempt(key)), 0);
    assert.equal(run("crop-receipt", "a", attempt(key))[0].state, "expired");
  }

  assert.equal(run("crop", "a", attempt("winner")), 1);
  assert.equal(run("crop", "a", attempt("loser")), 0);
  assert.equal(run("crop-receipt", "a", attempt("loser"))[0].state, "stale");
  run("delete", "a");
  assert.equal(run("crop-receipt", "a", attempt("winner")).length, 0);
  db.close();
});

await test("hourly edit and template quotas are atomic and independent per account", () => {
  const { run } = setup();

  for (const [operation, count] of [
    ["limit-edit", 30],
    ["limit-template", 10],
  ]) {
    for (let i = 1; i <= count; i++) assert.equal(run(operation, "a")[0].used, i);
    assert.equal(run(operation, "a", { now: 3600000 }).length, 0);
    assert.equal(run(operation, "b")[0].used, 1);
    assert.equal(run(operation, "a", { now: 3600001 })[0].used, 1);
  }
});
