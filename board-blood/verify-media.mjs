import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { handle, statement } from "./http.mjs";
import { backfillSamples, maintain } from "./jobs.mjs";
import { bridge } from "./web/bridge.mjs";

const codec = fileURLToPath(new URL("../board-codec/board_codec", import.meta.url));

await test("codec distinguishes invalid arguments from processing failures", () => {
  assert.throws(() => execFileSync(codec, []), { status: 2 });
  assert.throws(() => execFileSync(codec, ["serve", "65536"]), { status: 2 });
  assert.throws(() => execFileSync(codec, ["unsupported", "image/png"]), { status: 1 });
});

await test("real loopback codec: unpublished failure, retry, separate delivery, index reuse and reclamation", async () => {
  const scratch = mkdtempSync(join(tmpdir(), "codec-test-"));

  const processor = spawn(codec, ["serve", "0"], {
    stdio: ["ignore", "pipe", "inherit"],
    env: { PATH: process.env.PATH, TMPDIR: scratch },
  });

  const stopped = once(processor, "exit");

  const db = new DatabaseSync(":memory:");

  try {
    const [line] = await Promise.race([
      once(processor.stdout, "data", { signal: AbortSignal.timeout(10000) }),
      stopped.then(() => []),
    ]);

    const port = Number(line);
    assert.ok(Number.isInteger(port) && port > 0 && port <= 65535, "Native codec did not start");

    const board = bridge(
      new WebAssembly.Module(readFileSync(new URL("server/worker.wasm", import.meta.url))),
    );

    db.exec(readFileSync(new URL("schema.sql", import.meta.url), "utf8"));
    db.exec("INSERT INTO users(id,name) VALUES('owner','Example')");
    const objects = new Map();
    let unavailable = true;
    let corrupt = true;

    const env = {
      DB: {
        prepare(sql) {
          const stmt = db.prepare(sql);

          return {
            bind(...values) {
              return {
                first: () => stmt.get(...values),
                run: () => ({ meta: stmt.run(...values) }),
                all: () => ({ results: stmt.all(...values) }),
              };
            },
          };
        },
      },
      MEDIA: {
        async put(key, stream, { httpMetadata }) {
          const blob = await new Response(stream).blob();
          objects.set(key, {
            blob: corrupt ? new Blob([blob.slice(0, -1), new Uint8Array([0])]) : blob,
            httpMetadata,
          });

          return { size: blob.size };
        },
        get(key, { range } = {}) {
          const entry = objects.get(key);

          if (!entry) return null;
          const { blob, httpMetadata } = entry;
          const slice = range ? blob.slice(range.offset, range.offset + range.length) : blob;

          return {
            body: slice.stream(),
            size: blob.size,
            httpMetadata,
            arrayBuffer: () => slice.arrayBuffer(),
          };
        },
        delete: (key) => objects.delete(key),
      },
      OPTIMIZER: {
        async fetch(url, options) {
          if (unavailable) return new Response(null, { status: 503 });
          const body = await new Response(options.body).blob();

          return fetch(`http://127.0.0.1:${Number(port)}${new URL(url).pathname}`, {
            ...options,
            body,
            redirect: "error",
          });
        },
      },
    };

    const png = readFileSync(new URL("../public/pwa-192.png", import.meta.url));

    const processFile = (body, mime) =>
      fetch(`http://127.0.0.1:${port}/optimize`, {
        method: "POST",
        headers: { "content-type": mime },
        body,
      });

    // Two incomplete bodies must leave capacity for the third worker.
    const stalled = Array.from({ length: 2 }, () => connect(port, "127.0.0.1"));

    try {
      await Promise.all(
        stalled.map(async (socket) => {
          await once(socket, "connect");
          socket.write(
            "POST /optimize HTTP/1.1\r\nContent-Type: image/png\r\nContent-Length: 42\r\n\r\nshort",
          );
        }),
      );
      const active = await processFile(png, "image/png");
      assert.equal(active.status, 200);
      await active.arrayBuffer();
      await Promise.all(
        stalled.map(async (socket) => {
          socket.end();
          let response = "";

          for await (const chunk of socket) response += chunk;
          assert.match(response, /^HTTP\/1\.1 422 /);
        }),
      );
      assert.deepEqual(readdirSync(scratch), []);
    } finally {
      for (const socket of stalled) socket.destroy();
    }

    for (const format of ["jpeg", "webp"]) {
      const source = execFileSync("magick", ["png:-", "-resize", "2000x2000", `${format}:-`], {
        input: png,
      });

      const response = await processFile(source, `image/${format}`);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("content-type"), `image/${format}`);
      const output = Buffer.from(await response.arrayBuffer());
      assert.equal(
        execFileSync("magick", ["identify", "-format", "%wx%h", `${format}:-`], {
          input: output,
        }).toString(),
        "1920x1920",
      );
    }

    assert.equal((await processFile(png, "image/jpeg")).status, 422);

    const wakes = [];
    const context = { waitUntil: (task) => wakes.push(task) };
    env.UPLOADS = { send: async (body) => body };

    async function publish(
      submission = crypto.randomUUID(),
      file = new Blob([png], { type: "image/png" }),
    ) {
      const fields = new FormData();
      fields.set("submission", submission);
      fields.set("file", file, "fixture");
      fields.set("visibility", "public");
      fields.set("tags", '"new york, ny", example');

      const request = new Request("https://board.invalid/api/publish", {
        method: "POST",
        body: fields,
      });

      request.headers.set(
        "content-length",
        String((await request.clone().arrayBuffer()).byteLength),
      );
      const response = await handle(request, env, board, { viewer: "owner" }, context);

      if (corrupt) {
        assert.equal(response.status, 502);
        assert.equal(response.headers.get("X-Board-Upload"), "uncommitted");

        return null;
      }

      assert.equal(response.status, 200);
      const result = await response.json();
      assert.ok(result.processing);

      return result.id;
    }

    for (const [field, value, status] of [
      ["expectedAccount", "other", 409],
      ["submission", "bad key", 400],
      ["tags", '"unclosed', 400],
      ["title", "x".repeat(301), 400],
    ]) {
      const body = new FormData();
      body.set(field, value);
      const request = new Request("https://board.invalid/api/publish", { method: "POST", body });
      request.headers.set(
        "content-length",
        String((await request.clone().arrayBuffer()).byteLength),
      );
      const response = await handle(request, env, board, { viewer: "owner" }, context);
      assert.equal(response.status, status);

      if (field === "tags" || field === "title")
        assert.match((await response.json()).error, /quoted tags|too long/);
    }

    for (const duplicate of ["visibility", "file"]) {
      const body = new FormData();
      const file = new Blob([png], { type: "image/png" });
      body.append("visibility", "hidden");
      body.append("file", file);
      body.append(duplicate, duplicate === "file" ? file : "public");
      const request = new Request("https://board.invalid/api/publish", { method: "POST", body });
      request.headers.set(
        "content-length",
        String((await request.clone().arrayBuffer()).byteLength),
      );
      assert.equal((await handle(request, env, board, { viewer: "owner" }, context)).status, 400);
      assert.equal(objects.size, 0);
    }

    assert.equal(await publish("same-submission"), null);
    assert.equal(db.prepare("SELECT count(*) AS n FROM memes").get().n, 0);
    assert.equal(objects.size, 0);
    corrupt = false;
    db.exec("SAVEPOINT staged");

    const creatorRequest = async (action, visibility, bytes = png, status = 200) => {
      const body = new FormData();
      body.set("submission", "damaged");

      if (visibility) {
        body.set("creator", "1");
        body.set("visibility", visibility);
        body.set("name", "Synthetic template");
        body.set("file", new Blob([bytes], { type: "image/png" }), "fixture.png");
      }

      const request = new Request(`https://board.invalid/api/${action}`, { method: "POST", body });
      request.headers.set(
        "content-length",
        String((await request.clone().arrayBuffer()).byteLength),
      );
      const response = await handle(request, env, board, { viewer: "owner" }, context);
      assert.equal(response.status, status);

      if (response.ok) return response.json();
    };

    const other = readFileSync(new URL("../public/pwa-512.png", import.meta.url));
    assert.deepEqual(await creatorRequest("template", "public"), { staged: true });
    assert.deepEqual(await creatorRequest("template", "public"), { staged: true });
    await creatorRequest("template", "public", other, 409);
    assert.equal(objects.size, 1);
    assert.equal(db.prepare("SELECT used FROM limits WHERE operation='template'").get().used, 1);
    db.exec("ROLLBACK TO staged");
    objects.clear();
    assert.deepEqual(await creatorRequest("publish", "hidden"), { staged: true });
    assert.deepEqual(await creatorRequest("publish", "public"), { staged: true });
    assert.equal(objects.size, 1);
    const [damaged] = objects.values();
    damaged.blob = new Blob(["corrupt"]);
    assert.deepEqual(await creatorRequest("resume-meme"), { missing: true });
    await creatorRequest("publish", "public", other, 409);
    assert.equal(objects.size, 1);
    assert.equal(db.prepare("SELECT count(*) AS n FROM memes").get().n, 0);
    assert.deepEqual(await creatorRequest("publish", "public"), { staged: true });
    assert.equal(wakes.length, 0);
    const accepted = await creatorRequest("resume-meme");
    assert.equal(
      db.prepare("SELECT visibility FROM memes WHERE id=?").get(accepted.id).visibility,
      "hidden",
    );
    assert.deepEqual(await creatorRequest("resume-meme"), accepted);
    assert.deepEqual(await Promise.all(wakes.splice(0)), ["upload"]);
    db.exec("ROLLBACK TO staged");
    objects.clear();
    const producer = env.UPLOADS;
    env.UPLOADS = {
      async send() {
        throw Error("Queue offline");
      },
    };
    const queued = await publish("missed-wake");
    await assert.rejects(wakes.shift(), /Queue offline/);
    assert.equal(await publish("missed-wake"), queued);
    assert.equal(wakes.length, 0);
    env.UPLOADS = producer;

    // Separate pending rows exercise the shared cap, not just same-row exclusion.
    for (let i = 0; i < 3; i++) await publish(`slot-${i}`);
    assert.deepEqual(await Promise.all(wakes.splice(0)), ["upload", "upload", "upload"]);

    const claim = (lease, now) =>
      statement(env.DB, board, "lease-optimization", { lease, now }).first();

    const now = Date.now();

    for (const lease of ["one", "two", "three"]) assert.ok(await claim(lease, now));
    assert.ok(!(await claim("four", now)));
    assert.ok(await claim("four", now + 300000));
    db.exec("ROLLBACK TO staged; RELEASE staged");
    objects.clear();
    const id = await publish("same-submission");
    assert.equal(await publish("same-submission"), id);
    assert.deepEqual(await Promise.all(wakes.splice(0)), ["upload"]);
    const post = () => db.prepare("SELECT * FROM memes WHERE id=?").get(id);
    const key = post().media_key;
    assert.equal(post().status, "processing");
    await maintain(env, board);
    assert.equal(post().status, "failed");
    assert.equal(objects.size, 1);

    const retry = (viewer) =>
      statement(env.DB, board, "retry-optimization", { id, viewer }).run().meta.changes;

    assert.equal(retry("other"), 0);
    assert.equal(retry("owner"), 1);
    await maintain(
      {
        ...env,
        OPTIMIZER: {
          fetch: () =>
            new Response(png, {
              headers: { "Content-Type": "video/mp4", "Content-Length": String(png.length) },
            }),
        },
      },
      board,
    );
    assert.equal(post().status, "failed");
    assert.equal(objects.size, 1);
    const retryFields = new FormData();
    retryFields.set("id", id);

    const retryRequest = new Request("https://board.invalid/api/retry-optimization", {
      method: "POST",
      body: retryFields,
    });

    retryRequest.headers.set(
      "content-length",
      String((await retryRequest.clone().arrayBuffer()).byteLength),
    );
    const retried = await handle(retryRequest, env, board, { viewer: "owner" }, context);
    assert.equal(retried.status, 200);
    assert.deepEqual(await Promise.all(wakes.splice(0)), ["upload"]);
    unavailable = false;
    let starts = 0;
    const codecBinding = env.OPTIMIZER;
    env.OPTIMIZER = {
      fetch(...args) {
        starts++;

        return codecBinding.fetch(...args);
      },
    };
    await Promise.all([
      maintain(env, board, Date.now, "upload"),
      maintain(env, board, Date.now, "upload"),
      maintain(env, board),
    ]);
    assert.equal(starts, 1);
    env.OPTIMIZER = codecBinding;
    delete env.UPLOADS;
    assert.equal(post().status, "ready");
    assert.notEqual(post().media_key, key);
    assert.ok(post().fingerprint);
    assert.equal(objects.size, 2);

    const search = (q) =>
      statement(env.DB, board, "search", { q, viewer: "", cursor: "" }).all().results;

    assert.equal(search('tag:"new york, ny"').length, 1);
    assert.equal(search('tag:"new york"').length, 0);
    db.prepare("UPDATE memes SET indexed=1,description='sample' WHERE id=?").run(id);
    db.prepare("UPDATE memes SET fingerprint=NULL WHERE id=?").run(id);
    const before = post();
    await maintain(env, board);
    assert.deepEqual(post(), before);
    unavailable = true;
    assert.deepEqual(await backfillSamples(env, board), { attached: 0, failed: 1, next: id });
    let cancelled = false;

    const oversized = {
      fetch: () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new Uint8Array(1025));
            },
            cancel() {
              cancelled = true;
            },
          }),
        ),
    };

    assert.deepEqual(await backfillSamples({ ...env, OPTIMIZER: oversized }, board), {
      attached: 0,
      failed: 1,
      next: id,
    });
    assert.equal(cancelled, true);
    assert.deepEqual(post(), before);
    unavailable = false;
    assert.deepEqual(await backfillSamples(env, board), { attached: 1, failed: 0, next: id });
    assert.ok(post().fingerprint);
    assert.deepEqual({ ...post(), fingerprint: null }, { ...before });
    assert.deepEqual(await backfillSamples(env, board), { attached: 0, failed: 0, next: null });
    const copy = await publish();
    await maintain(env, board);
    assert.equal(
      db.prepare("SELECT description FROM memes WHERE id=?").get(copy).description,
      "sample",
    );
    await maintain(env, board, () => Date.now() + 7200000);
    assert.equal(objects.has(key), false);
    assert.equal(objects.size, 2);

    const video = execFileSync("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=128x96:rate=12",
      "-t",
      "2",
      "-an",
      "-c:v",
      "libx264",
      "-movflags",
      "frag_keyframe+empty_moov",
      "-f",
      "mp4",
      "pipe:1",
    ]);

    const clip = await publish("motion", new Blob([video], { type: "video/mp4" }));

    const malformedSample = {
      async fetch(url, options) {
        const response = await env.OPTIMIZER.fetch(url, options);

        if (!url.endsWith("/optimize")) return response;
        const headers = new Headers(response.headers);
        headers.set("X-Board-Media-Fingerprint", "broken");

        return new Response(response.body, { headers, status: response.status });
      },
    };

    await maintain({ ...env, OPTIMIZER: malformedSample }, board);
    const row = db.prepare("SELECT status,fingerprint FROM memes WHERE id=?").get(clip);
    assert.equal(row.status, "ready");
    assert.equal(JSON.parse(row.fingerprint).hashes.length, 6);
    const calls = [];

    const model = {
      async fetch(url, options = { method: "GET" }) {
        const path = new URL(url).pathname;
        calls.push([path, options.method]);

        if (options.method === "DELETE") return new Response(null, { status: 204 });

        if (options.method === "GET") {
          assert.equal(path, "/v1beta/files/test");

          return Response.json({
            name: "files/test",
            state: "ACTIVE",
            uri: "https://model.invalid/v1beta/files/test",
          });
        }

        if (options.headers["X-Goog-Upload-Command"] === "start") {
          assert.equal(options.headers["X-Goog-Upload-Header-Content-Type"], "video/mp4");
          assert.equal(options.headers["X-Goog-Upload-Header-Content-Length"], "20000000");
          assert.equal(JSON.parse(options.body).file.display_name, "Board indexing");

          return new Response(null, {
            headers: {
              "x-goog-upload-url": "https://model.invalid/upload/v1beta/files?upload_id=fixture",
            },
          });
        }

        if (path.startsWith("/upload/")) {
          assert.equal(options.headers["X-Goog-Upload-Command"], "upload, finalize");
          assert.ok(options.body instanceof ReadableStream);
          await options.body.cancel();

          return Response.json({
            file: {
              name: "files/test",
              state: "PROCESSING",
            },
          });
        }

        assert.equal(JSON.parse(options.body).contents[0].parts[1].fileData.mimeType, "video/mp4");

        return new Response(null, { status: 503 });
      },
    };

    const large = {
      ...env,
      MODEL: "test",
      GEMINI: model,
      MEDIA: {
        ...env.MEDIA,
        get: () => ({
          httpMetadata: { contentType: "video/mp4" },
          size: 20000000,
          body: new Blob([video]).stream(),
        }),
      },
    };

    await maintain(large, board);
    assert.deepEqual(
      calls.map((call) => call[1]),
      ["POST", "POST", "GET", "POST", "DELETE"],
    );
    assert.equal(db.prepare("SELECT attempts FROM memes WHERE id=?").get(clip).attempts, 1);

    const gif = execFileSync("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=128x96:rate=8",
      "-t",
      "2",
      "-an",
      "-f",
      "gif",
      "pipe:1",
    ]);

    db.exec("UPDATE memes SET indexed=1");

    // A removable comment makes the lossless optimization measurable.
    const padded = Buffer.concat([
      gif.subarray(0, -1),
      Buffer.from([33, 254]),
      ...Array(512).fill(Buffer.concat([Buffer.from([255]), Buffer.alloc(255, 65)])),
      Buffer.from([0, 59]),
    ]);

    const animation = await publish("animation", new Blob([padded], { type: "image/gif" }));
    await maintain(env, board);

    const animated = db
      .prepare("SELECT status,fingerprint,media_key FROM memes WHERE id=?")
      .get(animation);

    assert.equal(animated.status, "ready");
    const delivered = objects.get(animated.media_key).blob;
    assert.ok(delivered.size < padded.length);

    const decoded = (input) =>
      execFileSync("magick", ["gif:-", "-coalesce", "-format", "%T:%#\\n", "info:"], { input });

    assert.deepEqual(decoded(Buffer.from(await delivered.arrayBuffer())), decoded(gif));
    assert.equal(JSON.parse(animated.fingerprint).hashes.length, 6);
    let frames;
    await maintain(
      {
        ...env,
        MODEL: "test",
        GEMINI: {
          async fetch(url, options) {
            assert.ok(options.signal instanceof AbortSignal);
            frames = JSON.parse(options.body).contents[0].parts.slice(1);

            const text = JSON.stringify({
              description: "Test pattern",
              ocr: "",
              tags: [],
              transcript: "Invented speech",
              offensive: false,
            });

            return Response.json({
              candidates: [{ content: { role: "model", parts: [{ text }] }, finishReason: "STOP" }],
              usageMetadata: { totalTokenCount: 123 },
            });
          },
        },
      },
      board,
    );
    assert.equal(frames.length, 6);
    assert.notEqual(frames[0].inlineData.data, frames[5].inlineData.data);

    for (const { inlineData } of frames) {
      assert.equal(inlineData.mimeType, "image/jpeg");
      assert.equal(Buffer.from(inlineData.data, "base64").readUInt16BE(), 0xffd8);
    }

    assert.equal(db.prepare("SELECT indexed FROM memes WHERE id=?").get(animation).indexed, 1);
    assert.equal(
      db.prepare("SELECT transcript FROM memes WHERE id=?").get(animation).transcript,
      "",
    );
    // Both containers carry the existing keyboard fixture's audio. Use a
    // seekable file so the WebM muxer writes duration metadata.
    const workspace = mkdtempSync(join(tmpdir(), "board-video-"));

    try {
      const fixture = fileURLToPath(
        new URL("../scripts/browser/fixtures/keyboard-video.mp4", import.meta.url),
      );

      const clips = [];

      for (const [suffix, type, vcodec, acodec] of [
        ["mov", "video/quicktime", "copy", "copy"],
        ["webm", "video/webm", "libvpx", "libopus"],
      ]) {
        const path = join(workspace, `example.${suffix}`);
        execFileSync("ffmpeg", [
          "-v",
          "error",
          "-i",
          fixture,
          "-c:v",
          vcodec,
          "-c:a",
          acodec,
          path,
        ]);
        clips.push(await publish(suffix, new Blob([readFileSync(path)], { type })));
      }

      const broken = await publish(
        "truncated",
        new Blob([video.subarray(0, 12)], { type: "video/mp4" }),
      );

      await maintain(env, board);
      const state = db.prepare("SELECT status,media_key,mime FROM memes WHERE id=?");
      assert.equal(state.get(broken).status, "failed");

      for (const id of clips) {
        const row = state.get(id);
        assert.equal(row.status, "ready");
        assert.equal(row.mime, "video/mp4");
        const input = Buffer.from(await objects.get(row.media_key).blob.arrayBuffer());

        const { streams } = JSON.parse(
          execFileSync(
            "ffprobe",
            ["-v", "error", "-show_entries", "stream=codec_name,duration", "-of", "json", "pipe:0"],
            { input },
          ),
        );

        assert.deepEqual(
          streams.map((track) => track.codec_name),
          ["h264", "aac"],
        );

        for (const track of streams) assert.ok(Math.abs(Number(track.duration) - 2) < 0.15);
      }
    } finally {
      rmSync(workspace, { recursive: true, force: true });
    }
  } finally {
    processor.kill();
    db.close();
    rmSync(scratch, { recursive: true, force: true });
    await stopped;
  }
});
