// Local by default. Staging uses a read-only service binding, never local seed commands.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";

import { exportD1 } from "./d1.mjs";
import { convert } from "./rehearse.mjs";
import { assets } from "./stage-probe.mjs";

const mode = process.argv[2] ?? "--local";

if (process.argv.length > 3 || !["--local", "--staging", "--fixture"].includes(mode))
  throw Error("Expected --local, --fixture or --staging");

const dir = mkdtempSync(join(tmpdir(), "board-worker-"));
const sql = join(dir, "import.sql");
const wrangler = ["dlx", "wrangler@4.118.0"];
const local = ["--local", "--persist-to", dir];

const options = {
  cwd: import.meta.dirname,
  env: { ...process.env, WRANGLER_SEND_METRICS: "false", NO_COLOR: "1" },
};

const title = "Today's example; ☀";
const image = "./fixtures/ceramics-cat.webp";

function seed(destination) {
  const db = new DatabaseSync(":memory:");

  const fixture = {
    users: [{ _id: "a", displayName: "Artist", isAdmin: false }],
    authAccounts: [{ provider: "google", userId: "a", providerAccountId: "subject" }],
    memes: ["public", "private"].map((visibility, i) => ({
      _id: `p${i}`,
      authorId: "a",
      visibility,
      tags: ["sun"],
      mediaType: "image",
      mediaKey: `images/${i}`,
      title,
      status: "ready",
      _creationTime: 123.5,
    })),
  };

  try {
    convert(db, (table) => fixture[table] ?? []);
    db.exec("INSERT INTO retired VALUES('images/0',0),('images/unused',0)");
    exportD1(db, destination);
  } finally {
    db.close();
  }

  return fixture.memes;
}

function seedLocal() {
  const posts = seed(sql);
  execFileSync("pnpm", [...wrangler, "d1", "execute", "DB", ...local, "--file", sql], options);

  for (const post of posts)
    execFileSync(
      "pnpm",
      [
        ...wrangler,
        "r2",
        "object",
        "put",
        `board-local/${post.mediaKey}`,
        ...local,
        "--file",
        image,
        "--content-type",
        "image/webp",
      ],
      options,
    );
}

async function check(origin) {
  const get = (path) => fetch(origin + path, { signal: AbortSignal.timeout(10000) });
  const search = await (await get("/api/search?q=example")).json();
  assert.deepEqual(
    search.rows.map((row) => row.id),
    ["p0"],
  );

  const opening = await fetch(origin + "/api/feed?id=&q=&cursor=", {
    headers: { "X-Board-View": "feed-v1" },
    signal: AbortSignal.timeout(10000),
  });

  assert.match(opening.headers.get("cache-control"), /no-store/);
  const feed = await opening.json();
  assert.equal(feed.viewer, "");
  assert.match(feed.view, /data-post="p0"/);
  assert.doesNotMatch(feed.view, /data-post="p1"/);

  for (const path of assets) {
    const asset = await get(path);
    assert.equal(asset.status, 200, path);
    const type = asset.headers.get("content-type");

    if (path.endsWith(".mjs")) assert.match(type, /javascript/);

    if (path.endsWith(".wasm")) assert.match(type, /application\/wasm/);

    if (path.endsWith(".css")) assert.match(type, /text\/css/);

    if (path.endsWith(".txt")) assert.match(type, /text\/plain/);
    const bytes = Buffer.from(await asset.arrayBuffer());
    const file = path === "/" ? "/index.html" : path;
    assert.ok(
      bytes.equals(readFileSync(new URL(`dist${file}`, import.meta.url))),
      `Asset mismatch: ${path}`,
    );

    if (path === "/islands.wasm" || path === "/creator.wasm")
      assert.deepEqual(WebAssembly.Module.imports(new WebAssembly.Module(bytes)), []);
  }

  if (mode === "--local") {
    const scheduled = await get("/__scheduled");
    assert.equal(scheduled.status, 200);
    assert.doesNotMatch(await scheduled.text(), /<!doctype/i);
  }

  const post = await (await get("/api/meme?id=p0")).json();
  assert.equal(post.rows[0].title, title);
  assert.deepEqual((await (await get("/api/meme?id=p1")).json()).rows, []);
  const media = await get("/media/post/p0?v=0");
  assert.equal(media.status, 200);
  assert.deepEqual(
    Buffer.from(await media.arrayBuffer()),
    readFileSync(new URL(image, import.meta.url)),
  );
  assert.equal((await get("/media/post/p1?v=0")).status, 404);
  assert.match(await (await get("/meme/p0")).text(), /og:title/);
}

async function serve() {
  const child = spawn(
    "pnpm",
    [
      ...wrangler,
      "dev",
      ...(mode === "--staging"
        ? ["--config", ".wrangler/stage/probe.json"]
        : ["--test-scheduled", ...local]),
      "--ip",
      "127.0.0.1",
      "--port",
      "0",
      "--inspector-port",
      "0",
    ],
    { ...options, detached: true, stdio: ["ignore", "pipe", "inherit"] },
  );

  const exited = once(child, "exit");
  const lines = createInterface({ input: child.stdout });
  const timer = setTimeout(() => lines.close(), 30000);

  try {
    for await (const line of lines) {
      const port = /Ready on http:\/\/(?:localhost|127\.0\.0\.1):(\d+)/.exec(line)?.[1];

      if (port) return await check(`http://127.0.0.1:${port}`);
    }

    throw Error("Local Worker did not start");
  } finally {
    clearTimeout(timer);

    if (child.pid && child.exitCode === null && child.signalCode === null)
      process.kill(-child.pid, "SIGTERM");
    await exited;
  }
}

async function checkLocal() {
  seedLocal();
  await serve();

  const result = execFileSync(
    "pnpm",
    [
      ...wrangler,
      "d1",
      "execute",
      "DB",
      ...local,
      "--json",
      "--command",
      "SELECT media_key FROM retired",
    ],
    options,
  );

  assert.deepEqual(JSON.parse(result)[0].results, [{ media_key: "images/0" }]);
  console.log("Local D1 import, search, preview, R2 and scheduled reclamation passed.");
}

try {
  if (mode === "--fixture") seed(".wrangler/stage/import.sql");
  else if (mode === "--staging") {
    await serve();
    console.log("Private staging search, visibility, preview, R2 and Wasm passed.");
  } else await checkLocal();
} finally {
  rmSync(dir, { recursive: true, force: true });
}
