// A fresh Chromium profile per sample, with a gzip loopback proxy so Wasm
// transfers are comparable even when the preview serves uncompressed files.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { gzipSync } from "node:zlib";

import { chromium } from "playwright-core";

const slow = process.argv.includes("slow");
const immediate = process.argv.includes("immediate");

const preview = spawn(process.execPath, ["board-blood/preview.mjs"], {
  env: { BOARD_PREVIEW_PORT: "18934", BOARD_PREVIEW_FULL_FEED: immediate ? "1" : "0" },
  stdio: ["ignore", "pipe", "inherit"],
});

const proxy = createServer((req, res) => {
  void serve(req, res).catch(() => res.writeHead(502).end());
});

async function serve(req, res) {
  const response = await fetch(`http://127.0.0.1:18934${req.url}`, {
    headers: { "X-Board-View": req.headers["x-board-view"] ?? "" },
  });

  const type = response.headers.get("content-type") ?? "";
  const bytes = new Uint8Array(await response.arrayBuffer());
  const compress = /text|wasm|json|javascript/.test(type);
  const body = compress ? gzipSync(bytes) : bytes;

  if (compress) res.setHeader("Content-Encoding", "gzip");
  res
    .writeHead(response.status, {
      "Content-Type": type,
      "Cache-Control": "no-store",
      "Content-Length": body.length,
    })
    .end(body);
}

async function sample(port) {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
    chromiumSandbox: true,
    ignoreDefaultArgs: ["--enable-unsafe-swiftshader"],
    args: [
      "--use-angle=vulkan",
      "--disable-background-networking",
      "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
    ],
  });

  try {
    const viewport = { width: 412, height: 850 };
    const output = process.env.BOARD_CAPTURE;

    const context = await browser.newContext({
      viewport,
      hasTouch: immediate,
      serviceWorkers: "block",
      recordVideo: output ? { dir: output, size: viewport } : undefined,
    });

    const page = await context.newPage();

    let media = 0;
    page.on("request", (request) => {
      if (request.url().includes("/media/post/first?")) media++;
    });

    const renderer = await page.evaluate(() => {
      const gl = document.createElement("canvas").getContext("webgl");
      const info = gl?.getExtension("WEBGL_debug_renderer_info");

      return info && gl.getParameter(info.UNMASKED_RENDERER_WEBGL);
    });

    assert.ok(
      renderer && !/swiftshader|llvmpipe|softpipe/i.test(renderer),
      "Hardware WebGL required",
    );
    const cdp = await context.newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: slow ? 400 : 150,
      downloadThroughput: slow ? 50000 : 125000,
      uploadThroughput: slow ? 25000 : 62500,
    });
    await page.addInitScript(() => {
      window.timings = {};
      document.addEventListener("input", () => (window.timings.input = performance.now()), true);
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries())
          if (entry.url.includes("/media/post/first?")) window.timings.image ??= entry.startTime;
      }).observe({ type: "largest-contentful-paint", buffered: true });

      const ready = new MutationObserver(() => {
        if (!document.querySelector("#app:not([aria-busy]) [role=combobox]")) return;
        window.timings.ready = performance.now();
        ready.disconnect();
      });

      ready.observe(document, { subtree: true, childList: true, attributeFilter: ["aria-busy"] });

      const observer = new MutationObserver(() => {
        const title = document.querySelector('article[data-post="first"] h2');

        if (!title) return;
        observer.disconnect();
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            if (title.getBoundingClientRect().height) window.timings.title = performance.now();
          }),
        );
      });

      observer.observe(document, { subtree: true, childList: true });
    });
    await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "commit" });

    if (output) {
      await page.waitForTimeout(3000);
      await page.screenshot({ path: `${output}/three.png` });
    }

    const input = page.getByRole("combobox");

    if (immediate) {
      // Do not wait for image paint: the reader can type while it downloads.
      await page.waitForFunction(
        () => window.timings.ready && performance.now() >= window.timings.ready + 150,
      );
      await input.tap();
      await page.keyboard.insertText("typ");
    } else {
      await page.waitForFunction(
        () => window.timings.ready && window.timings.image && window.timings.title,
      );
      await input.fill("typ");
    }

    await page.getByRole("option", { name: "type:image" }).waitFor({ timeout: 15000 });

    const result = await page.evaluate(() => {
      const resources = performance.getEntriesByType("resource");

      return {
        ...window.timings,
        wasm: resources.find((r) => r.name.endsWith("/board.wasm")).responseEnd,
        feeds: resources.filter((r) => r.name.includes("/api/feed")).length,
        suggestions: performance.now(),
      };
    });

    assert.equal(result.feeds, 1);
    result.media = media;
    assert.equal(media, 1);

    if (immediate) {
      const far = page.locator('article[data-post="card20"] img');
      assert.equal(await far.getAttribute("src"), null);
      await far.scrollIntoViewIfNeeded();
      await page.locator('article[data-post="card20"] img[src]').waitFor({ state: "attached" });
    }

    await context.close();

    if (output) await page.video().saveAs(`${output}/cold.webm`);
    console.log(JSON.stringify(result));
  } finally {
    await browser.close();
  }
}

try {
  await Promise.race([
    once(preview.stdout, "data"),
    once(preview, "exit").then(() => {
      throw Error("Preview unavailable");
    }),
  ]);
  proxy.listen(0, "127.0.0.1");
  await once(proxy, "listening");

  for (let i = 0; i < Number(process.argv[2] ?? 3); i++) await sample(proxy.address().port);
} finally {
  proxy.close();
  preview.kill();
}
