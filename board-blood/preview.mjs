// Loopback-only test harness. No production bindings, secrets or persistent state.
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { DatabaseSync } from "node:sqlite";

import { handle } from "./http.mjs";
import { bridge } from "./web/bridge.mjs";

const db = new DatabaseSync(":memory:");

db.exec(readFileSync(new URL("schema.sql", import.meta.url), "utf8"));

db.exec(`INSERT INTO users(id,name,admin) VALUES('sample','Example',1),('other','Other',0);
INSERT INTO memes(id,author,title,created,visibility,status,kind,media_key) VALUES
('first','sample','A quiet afternoon',1767355200000,'public','ready','image','sample'),
('second','other','A second example',1767351600000,'public','ready','image','sample'),
('third','other','Signed in only',1767348000000,'hidden','ready','image','sample')`);

const objects = new Map([
  [
    "sample",
    {
      bytes: readFileSync(new URL("../public/pwa-512.png", import.meta.url)),
      httpMetadata: { contentType: "image/png" },
    },
  ],
]);

// Exercise a full feed with large transfers without keeping large fixtures.
if (process.env.BOARD_PREVIEW_FULL_FEED === "1") {
  const sample = objects.get("sample");
  sample.bytes = Buffer.concat([sample.bytes], 801 * 1024);

  const insert =
    db.prepare(`INSERT INTO memes(id,author,title,created,visibility,status,kind,media_key)
    VALUES(?,'sample',?,?,'public','ready','image','sample')`);

  for (let i = 3; i <= 20; i++) insert.run(`card${i}`, `Example ${i}`, 1767351600000 - i);
}

const env = {
  ASSETS: { fetch: () => new Response(readFileSync(new URL("dist/index.html", import.meta.url))) },
  DB: {
    prepare(sql) {
      const stmt = db.prepare(sql);

      return {
        bind(...values) {
          return {
            first: () => stmt.get(...values),
            all: () => ({ results: stmt.all(...values) }),
            run: () => ({ meta: stmt.run(...values) }),
          };
        },
      };
    },
    batch: (queries) => queries.map((q) => q.all()),
  },
  MEDIA: {
    async put(key, stream, { httpMetadata }) {
      objects.set(key, {
        bytes: new Uint8Array(await new Response(stream).arrayBuffer()),
        httpMetadata,
      });
    },
    get(key, options = {}) {
      const obj = objects.get(key);

      if (!obj) return null;

      const size = obj.bytes.length;

      const range = options.range
        ? JSON.parse(previewBoard("requested-bytes", String(size), options.range.get("Range")))
        : undefined;

      const body = range
        ? obj.bytes.subarray(range.offset, range.offset + range.length)
        : obj.bytes;

      return { body, size, range, httpMetadata: obj.httpMetadata };
    },
    delete: (key) => objects.delete(key),
  },
};

const types = {
  mjs: "text/javascript",
  wasm: "application/wasm",
  css: "text/css",
  html: "text/html",
  webmanifest: "application/manifest+json",
  png: "image/png",
  woff2: "font/woff2",
};

const port = Number(process.env.BOARD_PREVIEW_PORT || 8911);

const previewBoard = bridge(
  new WebAssembly.Module(readFileSync(new URL("server/worker.wasm", import.meta.url))),
);

const origin = `http://127.0.0.1:${port}`;

async function serve(req, res) {
  try {
    const url = new URL(req.url, origin);

    const operation = previewBoard(
      "worker",
      req.method,
      url.pathname,
      String(req.headers.origin === origin),
    );

    if (url.origin !== origin || req.headers.host !== url.host || operation === "403") {
      res.writeHead(403).end();

      return;
    }

    if (operation.startsWith("{")) {
      const { status, message } = JSON.parse(operation);
      res
        .writeHead(status, {
          "Content-Type": "text/plain; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        })
        .end(message);

      return;
    }

    if (url.pathname === "/login" || url.pathname === "/api/logout") {
      const login = url.pathname === "/login";
      const target = new URL(url.searchParams.get("return") || "/", origin);
      res.writeHead(login ? 303 : 200, {
        "Set-Cookie": `preview=${login ? "sample" : ""}; HttpOnly; SameSite=Strict; Path=/`,
        Location: target.origin === origin ? target.href : "/",
      });
      res.end("{}");

      return;
    }

    if (/^\/(api|source|base|media|meme)\//.test(url.pathname)) {
      const options = { method: req.method, headers: req.headers };

      if (req.method === "POST") {
        options.body = req;
        options.duplex = "half";
      }

      const request = new Request(url, options);

      const board = bridge(
        new WebAssembly.Module(readFileSync(new URL("server/worker.wasm", import.meta.url))),
      );

      const user = req.headers.cookie?.split("; ").includes("preview=sample")
        ? db.prepare("SELECT id AS viewer,admin FROM users WHERE id='sample'").get()
        : null;

      const response = await handle(request, env, board, user);
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(new Uint8Array(await response.arrayBuffer()));

      return;
    }

    const filename = /^\/(?:platform\/)?[\w-]+\.[\w]+$/.test(url.pathname)
      ? url.pathname.slice(1)
      : "index.html";

    const ext = filename.split(".").at(-1);

    if (!Object.hasOwn(types, ext)) {
      res.writeHead(404).end();

      return;
    }

    const bytes = readFileSync(new URL(`dist/${filename}`, import.meta.url));
    res.writeHead(200, { "Content-Type": types[ext], "Cache-Control": "no-store" }).end(bytes);
  } catch (error) {
    console.error(error.message);
    res.writeHead(500).end();
  }
}

const server = createServer((req, res) => {
  void serve(req, res);
});

server.listen(port, "127.0.0.1", () => console.log("Synthetic preview", origin));
