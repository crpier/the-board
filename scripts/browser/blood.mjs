import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { chromium } = await import(process.env.PLAYWRIGHT_CORE || "playwright-core");
const port = "18914";
const root = `http://127.0.0.1:${port}`;

const server = spawn(process.execPath, ["board-blood/preview.mjs"], {
  env: { BOARD_PREVIEW_PORT: port },
  stdio: ["ignore", "pipe", "inherit"],
});

const output = process.env.BOARD_CAPTURE;

try {
  await Promise.race([
    once(server.stdout, "data"),
    once(server, "exit").then(() => {
      throw Error("Preview unavailable");
    }),
  ]);

  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
    slowMo: output ? 240 : 0,
    chromiumSandbox: true,
    ignoreDefaultArgs: ["--enable-unsafe-swiftshader"],
    args: [
      "--use-angle=vulkan",
      "--disable-background-networking",
      "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
    ],
  });

  try {
    const viewport = { width: 980, height: 940 };
    const options = { viewport };

    if (output) options.recordVideo = { dir: output, size: viewport };
    const context = await browser.newContext(options);
    const page = await context.newPage();

    const renderer = await page.evaluate(() => {
      const gl = document.createElement("canvas").getContext("webgl");
      const info = gl?.getExtension("WEBGL_debug_renderer_info");

      return info && gl.getParameter(info.UNMASKED_RENDERER_WEBGL);
    });

    assert.ok(
      renderer && !/swiftshader|llvmpipe|softpipe/i.test(renderer),
      "Hardware WebGL required",
    );
    console.log("Hardware renderer verified");
    const inactive = await page.request.post(`${root}/share-target`, { data: "synthetic" });
    assert.equal(inactive.status(), 503);
    assert.match(inactive.headers()["content-type"], /^text\/plain/);
    assert.match(await inactive.text(), /No files were published/);
    page.setDefaultTimeout(5000);
    const errors = [];
    // Cold feed visits need neither island asset. Hold compilation across a
    // blur, then reuse the same download for a fresh editor and Settings.
    const cold = await browser.newPage({ viewport });
    cold.setDefaultTimeout(5000);
    cold.on("pageerror", (error) => errors.push(error.message));
    const assets = [];

    // A cold read paints the real authorized card while Wasm is held. The
    // same input, focus, scroll and decoded image must survive activation.
    async function holdActivation() {
      const gate = Promise.withResolvers();
      await cold.route(
        "**/board.wasm",
        async (route) => {
          await gate.promise;
          await route.continue();
        },
        { times: 1 },
      );

      return gate;
    }

    const startup = await holdActivation();
    let feedReads = 0;
    cold.on("request", (request) => {
      if (new URL(request.url()).pathname === "/api/feed") feedReads++;
    });
    const release = Promise.withResolvers();
    cold.on("request", (request) => {
      const path = new URL(request.url()).pathname;

      if (["/islands.wasm", "/blood-dom.mjs"].includes(path)) assets.push(path);
    });
    await cold.route("**/islands.wasm", async (route) => {
      await release.promise;
      await route.continue();
    });
    await cold.goto(`${root}/login?return=/`, { waitUntil: "commit" });
    const lead = cold.locator('article[data-post="first"] img');
    await lead.evaluate((image) => image.decode());
    const originalImage = await lead.elementHandle();
    const following = cold.locator('article[data-post="second"] img');
    assert.equal(await following.getAttribute("src"), null);
    assert.equal(await cold.locator("#app").getAttribute("aria-busy"), "true");
    assert.ok(
      await cold
        .locator(".post-actions .overflow")
        .first()
        .evaluate((button) => button.inert),
    );
    const editor = cold.getByRole("combobox");
    await editor.waitFor();
    assert.deepEqual(assets, []);
    const fetching = cold.waitForRequest("**/islands.wasm");
    await editor.fill("typ");

    const scroll = await cold.evaluate(() => {
      window.scrollTo(0, 100);

      return scrollY;
    });

    await cold.locator('article[data-post="second"] img[src]').waitFor({ state: "attached" });
    await following.evaluate((image) => image.decode());
    startup.resolve();
    await fetching;
    assert.equal(feedReads, 1);
    assert.ok(await originalImage.evaluate((image) => image.isConnected));
    assert.equal(await editor.inputValue(), "typ");
    assert.ok(await editor.evaluate((input) => input === document.activeElement));
    assert.equal(await cold.evaluate(() => scrollY), scroll);
    assert.ok(
      !(await cold
        .locator(".post-actions .overflow")
        .first()
        .evaluate((button) => button.inert)),
    );
    await editor.blur();
    const finished = cold.waitForResponse("**/islands.wasm");
    release.resolve();
    await finished;
    await cold.evaluate(() => new Promise(requestAnimationFrame));
    assert.equal(await editor.getAttribute("aria-expanded"), "false");
    await cold.getByRole("button", { name: "Menu", exact: true }).click();
    await cold.locator('#menu a[href="/settings"]').click();
    await cold.locator("#display-name").fill("Independent draft");
    assert.equal(await editor.getAttribute("aria-expanded"), "false");
    await editor.fill("typ");
    await cold.getByRole("option", { name: "type:image" }).waitFor();
    await editor.fill("type:v");
    await cold.getByRole("option", { name: "type:video" }).click();
    assert.equal(await editor.inputValue(), "type:video");
    // Exercise the island timer and a real aborted fetch, not just its reducer.
    const heldAuthor = Promise.withResolvers();
    const authors = "**/api/authors?*";
    await cold.route(
      authors,
      async (route) => {
        await heldAuthor.promise;
        await route.fulfill({ json: { rows: [{ value: "Example" }] } });
      },
      { times: 1 },
    );

    const aborted = cold.waitForEvent("requestfailed", {
      predicate: (request) => new URL(request.url()).pathname === "/api/authors",
      timeout: 5000,
    });

    await editor.fill("author:ex");
    await cold.getByText("Looking for suggestions…").waitFor();
    await editor.fill("type:i");
    heldAuthor.resolve();
    await aborted;
    await cold.getByRole("option", { name: "type:image" }).waitFor();
    assert.equal(await cold.locator("#search-note").textContent(), "");
    await cold.route(authors, (route) => route.fulfill({ status: 503 }), { times: 1 });
    await editor.fill("author:ex");
    await cold.getByText("Suggestions unavailable. You can still search.").waitFor();
    await editor.press("Escape");
    assert.equal(await cold.locator("#search-note").textContent(), "");
    assert.ok(await editor.evaluate((input) => input === document.activeElement));
    assert.equal(await cold.locator("#display-name").inputValue(), "Independent draft");
    assert.deepEqual(
      assets.sort((a, b) => a.localeCompare(b)),
      ["/blood-dom.mjs", "/islands.wasm"],
    );
    // Focus alone, before the editor subscribes, must open the empty palette.
    const palette = await holdActivation();
    await cold.goto(root, { waitUntil: "commit" });
    await cold.locator("#app[aria-busy] article").first().waitFor();
    await editor.focus();
    palette.resolve();
    await cold.getByRole("option").first().waitFor();
    assert.equal(await editor.inputValue(), "");
    await editor.blur();

    // A cross-document Back can read early but must not show the top of
    // the stream before the saved position is available.
    await cold.evaluate(() => scrollTo(0, 360));
    await cold.goto(`${root}/about`);
    const back = await holdActivation();
    const response = cold.waitForResponse("**/api/feed?*");
    await cold.goBack({ waitUntil: "commit" });
    await (await response).finished();
    await cold.evaluate(() => new Promise(requestAnimationFrame));
    assert.equal(await cold.locator("article").count(), 0);
    back.resolve();
    await cold.waitForFunction(() => scrollY > 300);

    // A fresh read may keep the same native search draft, never the old DOM.
    const switchTabs = await holdActivation();
    await cold.goto(root, { waitUntil: "commit" });
    await editor.fill("blue flowers");
    await editor.evaluate((input) => input.setSelectionRange(2, 7, "backward"));
    await cold.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    switchTabs.resolve();
    await cold.locator("#app:not([aria-busy]) article").first().waitFor();
    assert.deepEqual(
      await editor.evaluate((input) => [
        input.value,
        input.selectionStart,
        input.selectionEnd,
        input.selectionDirection,
        input === document.activeElement,
      ]),
      ["blue flowers", 2, 7, "backward", true],
    );

    // A focus or visibility change can hide a sign-out in another tab.
    // Never enable the discarded controls, even briefly during replacement.
    for (const event of ["focus", "visibilitychange"]) {
      const gate = await holdActivation();
      const before = feedReads;
      await cold.goto(`${root}/login?return=/`, { waitUntil: "commit" });

      const old = await cold
        .locator("#app[aria-busy] .post-actions .overflow")
        .first()
        .elementHandle();

      await editor.fill("private search");
      assert.equal(await cold.locator('a[href="/settings"]').count(), 1);
      assert.ok(
        (await cold.request.post(`${root}/api/logout`, { headers: { origin: root } })).ok(),
      );
      await cold.evaluate((type) => {
        const target = type === "focus" ? window : document;
        target.dispatchEvent(new Event(type));
      }, event);
      gate.resolve();
      await cold.locator("#app:not([aria-busy]) article").first().waitFor();
      assert.equal(feedReads - before, 2);
      assert.equal(await editor.inputValue(), "");
      assert.equal(await cold.locator('a[href="/settings"]').count(), 0);
      assert.ok(await old.evaluate((button) => !button.isConnected && button.inert));
    }

    // A native GET search has no card link. Both history entries still
    // need independent positions, including a later change before Forward.
    await cold.setViewportSize({ width: 900, height: 480 });
    await cold.goto(root);
    await cold.locator("#app:not([aria-busy]) article").first().waitFor();
    await cold.evaluate(() => scrollTo(0, 330));
    await editor.fill("example");
    await editor.press("Enter");
    await cold.waitForURL("**/search?*");
    await cold.locator(".search-heading").waitFor();
    await cold.locator("article").first().waitFor();
    await cold.keyboard.press("j");
    await cold.keyboard.press("j");
    await cold.locator("article a:focus").waitFor();
    const resultScroll = await cold.evaluate(() => scrollY);
    await cold.keyboard.press("/");
    assert.ok(await editor.evaluate((input) => input === document.activeElement));
    assert.equal(await editor.inputValue(), "example");
    assert.equal(await cold.evaluate(() => scrollY), resultScroll);
    await editor.blur();
    // Hold a mid-step translation through Back regardless of frame timing.
    // Forward must restore the layout, not this temporary visual offset.
    await cold.evaluate(() => {
      for (const card of document.querySelectorAll("article[data-post]")) {
        card.animate({ translate: ["0 80px", "0 0"] }, { duration: 200 }).pause();
      }

      scrollTo(0, 180);
    });
    assert.equal(await cold.evaluate(() => scrollY), 180);
    await cold.evaluate(async () => {
      await navigation.back().finished;
    });
    assert.equal(await cold.evaluate(() => scrollY), 330);
    await cold.mouse.wheel(0, -120);
    await cold.waitForFunction(() => scrollY < 320);
    const revised = await cold.evaluate(() => scrollY);
    await cold.evaluate(async () => {
      await navigation.forward().finished;
    });
    assert.equal(await cold.evaluate(() => scrollY), 180);
    await cold.evaluate(async () => {
      await navigation.back().finished;
    });
    assert.equal(await cold.evaluate(() => scrollY), revised);

    // A late append from an obsolete replay must not unlock its successor.
    assert.deepEqual(
      await cold.evaluate(async () => {
        const { readingRestoration } = await import("/navigation.mjs");
        const root = document.createElement("main");
        root.innerHTML = '<button value="next" data-id="next"></button>';
        const history = readingRestoration(root, () => {});
        const place = { anchor: "missing", pages: 2 };
        const options = { interrupt: ["wheel"], delay: 5000, deadline: 10000 };
        const read = { signal: new AbortController().signal, pages: () => 1, stale: () => false };
        const first = Promise.withResolvers();
        history.start(place, options);
        const obsolete = history.replay({ ...read, append: () => first.promise });
        history.start(place, options);

        const current = history.replay({
          ...read,
          append: (_, signal) =>
            new Promise((_, reject) => {
              signal.addEventListener("abort", () => reject(signal.reason), { once: true });
            }),
        });

        first.resolve(true);
        const skipped = (await obsolete) === undefined;
        const locked = history.pending && root.hasAttribute("data-restoring");
        window.dispatchEvent(new WheelEvent("wheel"));
        const interrupted = await current;
        const released = !history.pending && !root.hasAttribute("data-restoring");
        history.cancel();

        return { skipped, locked, interrupted, released };
      }),
      { skipped: true, locked: true, interrupted: {}, released: true },
    );

    await cold.close();
    page.on("pageerror", (error) => errors.push(error.message));
    const loading = Promise.withResolvers();
    await page.route(
      "**/board.wasm",
      async (route) => {
        await loading.promise;
        await route.continue();
      },
      { times: 1 },
    );
    await page.route("**/api/feed?*", (route) => route.fulfill({ status: 503, body: "" }), {
      times: 1,
    });
    await page.goto(`${root}/?type=gif&sort=old&keep=yes`, { waitUntil: "commit" });
    await page.getByRole("heading", { name: "Latest memes" }).waitFor();
    assert.equal(await page.getByRole("status").textContent(), "Loading latest memes…");
    assert.equal(await page.locator(".placeholder").count(), 2);

    if (output) await page.screenshot({ path: join(output, "feed-loading.png") });
    loading.resolve();
    await page.getByRole("button", { name: "Retry loading page" }).waitFor();
    await page.evaluate(() => {
      const timeout = AbortSignal.timeout.bind(AbortSignal);
      AbortSignal.timeout = (ms) => {
        if (ms !== 15000) return timeout(ms);
        AbortSignal.timeout = timeout;

        return AbortSignal.abort(new DOMException("Stalled read", "TimeoutError"));
      };
    });
    const firstRetry = page.getByRole("button", { name: "Retry loading page" });
    const failed = await firstRetry.elementHandle();
    await firstRetry.click();
    await failed.waitForElementState("hidden");
    await page.getByRole("button", { name: "Retry loading page" }).click();
    await page.getByText("A quiet afternoon").waitFor();
    assert.equal(new URL(page.url()).search, "?keep=yes");
    const artwork = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="16" viewBox="0 0 32 16">${"<g/>".repeat(300)}<rect width="32" height="16" fill="red"/></svg>`;
    await page.route(
      "**/sample.svg",
      (r) => r.fulfill({ contentType: "image/svg+xml", body: artwork }),
      { times: 1 },
    );
    assert.deepEqual(
      await page.evaluate(async () => {
        const { bridge } = await import("/bridge.mjs");
        const { readStill } = await import("/still.mjs");
        const board = bridge(await WebAssembly.compileStreaming(fetch("/board.wasm")));

        const source = await readStill(
          board,
          { src: "/sample.svg", naturalWidth: 32, naturalHeight: 16 },
          new AbortController().signal,
        );

        return [source.naturalWidth, source.naturalHeight];
      }),
      [32, 16],
    );

    // A burst of posts pushes the opened card three pages deeper (#340, #341).
    // The card above it is also visible. Its new image stalls across Back.
    const reading = await context.newPage();
    reading.setDefaultTimeout(5000);
    // A blank title must not take up space or add an invisible Tab stop.
    await reading.route(
      "**/api/feed?*",
      async (route) => {
        const payload = await (await route.fetch()).json();
        delete payload.view;
        payload.rows[0].title = "";
        await route.fulfill({ json: payload });
      },
      { times: 1 },
    );
    await reading.goto(root);
    const untitled = reading.locator("article[data-post]").first();
    await untitled.locator(".post-head").waitFor();
    assert.equal(await untitled.locator("h2 a").getAttribute("tabindex"), "-1");
    assert.equal((await untitled.locator("h2").boundingBox()).height, 1);
    assert.equal(
      await untitled.locator(".timestamp").getAttribute("href"),
      "/meme/first?returnTo=%2F",
    );
    await reading.keyboard.press("j");
    await untitled.locator("h2 a:focus").waitFor();
    await reading.keyboard.press("Enter");
    await reading.locator("#return").waitFor();
    let inserted = false;
    const resume = Promise.withResolvers();
    await reading.route("**/media/post/mock*", (r) => r.fulfill({ path: "public/pwa-512.png" }));
    const stalledImage = Promise.withResolvers();
    await reading.route("**/media/post/mock60?*", async (route) => {
      await stalledImage.promise;
      await route.fulfill({ path: "public/pwa-512.png" });
    });
    // Never mix the server-rendered view with different synthetic rows.
    await reading.route("**/api/feed?*", async (r) => {
      const payload = await (await r.fetch({ url: `${root}/api/feed` })).json();
      delete payload.view;
      const [first, second] = payload.rows;

      const before = Array.from({ length: inserted ? 61 : 18 }, (_, i) => ({
        ...second,
        id: `mock${i}`,
      }));

      const rows = [
        ...before,
        first,
        second,
        ...before.slice(0, 3).map((p, i) => ({ ...p, id: `mockTail${i}` })),
      ];

      const cursor = new URL(r.request().url()).searchParams.get("cursor");
      const start = cursor ? rows.findIndex((p) => p.id === cursor) + 1 : 0;

      if (cursor) {
        await resume.promise;
      }

      await r.fulfill({ json: { ...payload, rows: rows.slice(start, start + 21) } });
    });
    await reading.goto(root);
    const anchor = reading.locator('article[data-post="first"]');
    await anchor.waitFor();

    const top = await anchor.evaluate(async (card) => {
      await Promise.all(
        [...document.images].map((img) => {
          img.loading = "eager";

          return img.decode();
        }),
      );
      window.scrollBy(0, card.getBoundingClientRect().top - 243);

      return card.getBoundingClientRect().top;
    });

    await anchor.locator("h2 a").evaluate((a) => a.click());
    await reading.locator("#return").waitFor();
    inserted = true;
    const holdReturn = Promise.withResolvers();
    await reading.route(
      "**/api/feed?*",
      async (request) => {
        await holdReturn.promise;
        await request.fallback();
      },
      { times: 1 },
    );
    await reading.locator("#return").click({ noWaitAfter: true });
    await reading.locator("main.returning[inert]").waitFor();
    assert.ok(Math.abs((await anchor.boundingBox()).y - top) < 2);
    assert.ok(await reading.locator("#return").isHidden());
    // A scroll during the first read moves the live stand-in, not a stale
    // bookmark. It must not strand the reader at the start of the feed.
    await reading.mouse.wheel(0, 80);
    await reading.waitForFunction(
      (y) => document.querySelector("main.returning article").getBoundingClientRect().top < y - 50,
      top,
    );
    const movedTop = (await anchor.boundingBox()).y;
    const extra = reading.waitForRequest(/\/api\/feed\?.*cursor=mock19/);
    holdReturn.resolve();
    await reading.getByText("Restoring your place…").waitFor({ state: "attached" });
    assert.equal(await reading.locator(".opening").count(), 0);
    assert.equal((await reading.locator("#status").boundingBox()).height, 0);
    await reading.locator("article").first().waitFor({ state: "attached" });
    await extra;
    assert.equal(await reading.locator("article").first().isVisible(), false);
    assert.equal(await reading.locator("nav").isVisible(), true);
    resume.resolve();
    await anchor.waitFor();
    // No unrelated decode should block the first visible frame. No shared
    // transition should pull the opened card away from its saved location.
    assert.ok(Math.abs((await anchor.boundingBox()).y - movedTop) < 2);
    stalledImage.resolve();
    await reading.locator('[data-post="mock60"] img').evaluate((image) => image.decode());
    await anchor.evaluate(async (card) => {
      document.body.style.overflowAnchor = "none";
      card.previousElementSibling.style.paddingBottom = "145px";
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    assert.ok(Math.abs((await anchor.boundingBox()).y - movedTop) < 2);
    await anchor.locator("h2 a:focus").waitFor();
    await reading.mouse.wheel(0, 100);
    await reading.waitForFunction(
      (y) => document.querySelector('[data-post="first"]').getBoundingClientRect().top < y - 50,
      movedTop,
    );
    const afterScroll = await reading.evaluate(() => scrollY);
    await anchor.evaluate(async (card) => {
      card.previousElementSibling.style.paddingBottom = "200px";
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    assert.equal(await reading.evaluate(() => scrollY), afterScroll);

    // Real keystrokes trigger native caret scrolling; fill() alone misses it.
    const pinnedSearch = reading.getByRole("combobox");
    assert.ok(afterScroll > 500);
    await pinnedSearch.focus();
    await reading.keyboard.type("quiet afternoon");
    await reading.keyboard.press("Backspace");
    await reading.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    assert.equal(await pinnedSearch.inputValue(), "quiet afternoo");
    assert.equal(await reading.evaluate(() => scrollY), afterScroll);
    await pinnedSearch.blur();
    await reading.emulateMedia({ reducedMotion: "reduce" });
    await reading.route("**/api/feed?*", async (route) => {
      const payload = await (await route.fetch({ url: `${root}/api/feed` })).json();
      delete payload.view;
      const cursor = new URL(route.request().url()).searchParams.get("cursor");

      const rows = Array.from({ length: 21 }, (_, i) => ({
        ...payload.rows[0],
        id: `mock${i}`,
        kind: i === 0 ? "gif" : "image",
      }));

      await route.fulfill({ json: { ...payload, rows: cursor ? rows.slice(20) : rows } });
    });
    await reading.goto(root);
    const gif = reading.locator(".gif");
    await gif.locator("canvas").waitFor();
    const gifSource = gif.locator("img");
    assert.equal(
      await gifSource.evaluate((img) => {
        const { x, y, width, height } = img.getBoundingClientRect();

        return (
          document.elementFromPoint(x + width / 2, y + height / 2) === img &&
          getComputedStyle(img).opacity === "0"
        );
      }),
      true,
    );
    await gif.click();
    await gif.locator("canvas").waitFor({ state: "hidden" });
    await reading.getByText("Next page", { exact: true }).click();
    await reading.locator('[data-post="mock20"]').waitFor();
    assert.equal(await gifSource.getAttribute("aria-hidden"), "false");
    await gif.click();
    await gif.locator("canvas").waitFor();
    // A changed feed must preserve a valid keyboard target, but never
    // reactivate a destructive shortcut after the user scrolls away (#283).
    await reading.goto(`${root}/login?return=/`);
    const refreshedCard = reading.locator('article[data-post="mock1"]');
    const refreshedTitle = refreshedCard.locator("h2 a");
    await refreshedTitle.focus();

    async function changeNeighbor(title) {
      await reading.route(
        "**/api/feed?*",
        async (r) => {
          const payload = await (await r.fetch({ url: `${root}/api/feed` })).json();
          delete payload.view;

          const rows = [
            { ...payload.rows[0], id: "mock0", title },
            { ...payload.rows[0], id: "mock1" },
            { ...payload.rows[0], id: "mock2" },
          ];

          await r.fulfill({ json: { ...payload, rows } });
        },
        { times: 1 },
      );
      await reading.evaluate(() => window.dispatchEvent(new Event("focus")));
      await reading.getByText(title, { exact: true }).waitFor();
    }

    await changeNeighbor("Neighbor changed");
    await refreshedCard.locator("h2 a:focus").waitFor();
    await reading.keyboard.press("d");
    await reading.locator("dialog[data-confirmation][open]").waitFor();
    await reading.keyboard.press("Escape");
    await refreshedCard.locator(".overflow").focus();
    await changeNeighbor("Neighbor updated again");
    await refreshedCard.locator(".overflow:focus").waitFor();

    // The compact header can already be visible at scrollY=0.
    const scrolled = await reading.evaluate(() => {
      const start = scrollY;
      scrollBy(0, start >= 50 ? -50 : 50);

      return scrollY !== start;
    });

    assert.ok(scrolled);
    await changeNeighbor("Newer neighbor");
    await reading.keyboard.press("d");
    assert.equal(await reading.locator("dialog[open]").count(), 0);
    await reading.request.post(`${root}/api/logout`);
    await reading.close();

    async function drag(type) {
      await page.evaluate(async (type) => {
        const dataTransfer = new DataTransfer();
        const blob = await (await fetch("/pwa-192.png")).blob();
        dataTransfer.items.add(new File([blob], "drop.png", { type: "image/png" }));
        document.dispatchEvent(
          new DragEvent(type, { dataTransfer, bubbles: true, cancelable: true }),
        );
      }, type);
    }

    await drag("dragover");
    assert.match(await page.locator("#drop-cue").innerText(), /Sign in/);
    await page.evaluate(() => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File(["guest"], "guest.png", { type: "image/png" }));
      // Chromium resets synthetic dropEffect outside native drag dispatch.
      Object.defineProperty(dataTransfer, "dropEffect", { writable: true, value: "none" });
      Object.defineProperty(dataTransfer, "files", {
        get() {
          throw Error("Guest payload read");
        },
      });

      for (const type of ["dragover", "drop"]) {
        document.dispatchEvent(
          new DragEvent(type, { dataTransfer, bubbles: true, cancelable: true }),
        );

        if (type === "dragover" && dataTransfer.dropEffect !== "copy")
          throw Error("Guest drop not enabled");
      }
    });
    await page.getByRole("link", { name: "Sign in to upload" }).waitFor();
    assert.equal(await page.locator("article").count(), 2);
    await page.keyboard.press("j");
    assert.equal(await page.locator(":focus").textContent(), "A quiet afternoon");
    assert.deepEqual(
      await page.locator(":focus").evaluate((el) => {
        const style = getComputedStyle(el);

        return [style.outlineStyle, style.textDecorationLine];
      }),
      ["none", "none"],
    );
    await page.keyboard.press("r");
    assert.equal(page.url(), `${root}/?keep=yes`);

    assert.equal(await page.locator(".arrows").count(), 0);
    await page.keyboard.press("j");
    assert.equal(await page.locator(":focus").textContent(), "A second example");
    await page.keyboard.press("k");
    assert.equal(await page.locator(":focus").textContent(), "A quiet afternoon");

    const swipe = async (secondTouch) =>
      page
        .locator('article[data-post="first"] img')
        .first()
        .evaluate((image, multi) => {
          function touch(type, pointerId, clientX) {
            image.dispatchEvent(
              new PointerEvent(type, {
                bubbles: true,
                pointerType: "touch",
                pointerId,
                isPrimary: pointerId === 1,
                clientX,
                clientY: 100,
              }),
            );
          }

          touch("pointerdown", 1, 210);

          if (multi) touch("pointerdown", 2, 220);
          touch("pointerup", 1, 90);

          if (multi) touch("pointerup", 2, 200);
        }, secondTouch);

    await swipe(true);
    assert.equal(await page.locator(":focus").textContent(), "A quiet afternoon");
    await swipe(false);
    assert.equal(await page.locator(":focus").textContent(), "A second example");
    await page.keyboard.press("k");
    assert.equal(await page.locator(":focus").textContent(), "A quiet afternoon");
    await swipe(false);
    assert.equal(await page.locator(":focus").textContent(), "A second example");
    await page.keyboard.press("k");
    await page.keyboard.press("?");
    await page.getByRole("dialog").waitFor();
    await page.keyboard.press("Escape");
    await page.locator("#keys").waitFor({ state: "detached" });
    await page.evaluate(() => document.activeElement.blur());
    await page.keyboard.press("?");
    await page.getByRole("dialog").waitFor();

    for (const size of [
      { width: 320, height: 640 },
      { width: 844, height: 390 },
    ]) {
      await page.setViewportSize(size);
      assert.ok(
        await page.locator("#keys").evaluate((dialog) => {
          const list = dialog.querySelector("div");

          return (
            dialog.scrollTop === 0 &&
            list.scrollTop === 0 &&
            dialog.querySelector("h2").getBoundingClientRect().top >= 0 &&
            dialog.querySelector("button").getBoundingClientRect().bottom <= innerHeight
          );
        }),
      );
    }

    await page.setViewportSize(viewport);

    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Menu", exact: true }).click();
    await page.getByText("Sign in to post").click();
    await page.getByText("Signed in only", { exact: true }).waitFor();
    const first = page.locator('article[data-post="first"]');

    // A wrapping signed-in toolbar can double the sticky header's height
    // without causing horizontal overflow. Check both sides of the breakpoint.
    for (const width of [320, 390, 639, 640, 724, viewport.width]) {
      await page.setViewportSize({ ...viewport, width });
      const nav = await page.locator("nav").boundingBox();
      const menu = await page.locator('nav [aria-label="Menu"]').boundingBox();
      const trigger = first.locator(".post-head .overflow");
      assert.equal((await trigger.boundingBox()).width, 44);
      assert.equal((await trigger.locator("svg").boundingBox()).width, 18);
      assert.ok(nav.height <= 70 && menu.x + menu.width <= width, `Header at ${width}px`);
      assert.equal(
        (await first.boundingBox()).width,
        width < 640 ? width : width < 768 ? 500 : 560,
      );
      assert.equal(
        (await first.locator("img").first().boundingBox()).width,
        width < 640 ? width : width < 768 ? 498 : 558,
      );
    }

    const sample = readFileSync("public/pwa-512.png");

    for (const [range, start, end] of [
      ["bytes=5-12", 5, 13],
      ["bytes=-17", sample.length - 17, sample.length],
      ["bytes=20-", 20, sample.length],
    ]) {
      const partial = await page.request.get(`${root}/media/post/first?v=0`, {
        headers: { Range: range },
      });

      assert.equal(partial.status(), 206);
      assert.deepEqual(await partial.body(), sample.subarray(start, end));
    }

    await page.evaluate(() => {
      Object.defineProperty(navigator, "clipboard", {
        value: {
          async write([item]) {
            const blob = await item.getType("image/png");
            window.copied = new Uint8Array(await blob.arrayBuffer()).toBase64();
          },
          async writeText(text) {
            window.copied = text;
          },
        },
      });
    });
    assert.equal(await page.locator('article [value="share"]').count(), 0);
    assert.equal(await first.getAttribute("aria-keyshortcuts"), "y Shift+y");
    const titleLink = first.locator("h2 a");
    await first.locator("h2 a").focus();
    await page.keyboard.press("Shift+y");
    await page.getByText("Link copied", { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.copied), `${root}/media/post/first?v=0`);
    await page.keyboard.press("y");
    await page.getByText("Image copied", { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.copied), sample.toString("base64"));
    await first.locator("h2 a:focus").waitFor();
    await page.evaluate(() => {
      window.copied = "";
      window.scrollBy(0, 60);
    });
    await page.keyboard.press("Shift+y");
    assert.equal(await page.evaluate(() => window.copied), "");
    await titleLink.blur();
    await titleLink.focus();
    await page.keyboard.press("y");
    await page.waitForFunction(() => window.copied !== "");
    await page.getByText("Image copied").waitFor();
    assert.equal(
      await page.evaluate(() => window.copied),
      readFileSync("public/pwa-512.png").toString("base64"),
    );
    await page.evaluate(() => {
      navigator.clipboard.write = async () => {
        throw Error("Unavailable");
      };
    });
    await page.keyboard.press("y");
    await page.getByText("Link copied").waitFor();
    assert.equal(await page.evaluate(() => window.copied), `${root}/media/post/first?v=0`);
    await page.evaluate(() => {
      const original = navigator.clipboard.writeText.bind(navigator.clipboard);
      navigator.clipboard.writeText = async () => {
        navigator.clipboard.writeText = original;
        throw Error("Denied");
      };
    });
    await page.keyboard.press("y");
    const manual = page.locator("dialog.manual-link textarea:focus");
    await manual.waitFor();
    assert.equal(await manual.inputValue(), `${root}/media/post/first?v=0`);
    assert.equal(
      await manual.evaluate((e) => e.selectionStart === 0 && e.selectionEnd === e.value.length),
      true,
    );
    await page.keyboard.press("Escape");
    assert.equal(await titleLink.evaluate((e) => e === document.activeElement), true);
    await first.evaluate((card) => {
      window.copied = "";
      navigator.clipboard.write = async () => {
        card.querySelector("img").src = "/pwa-192.png";
        document.querySelector("#status").textContent = "Updated media";
        throw Error("Rejected after update");
      };
    });
    await page.keyboard.press("y");
    await page.waitForFunction(
      () => document.querySelector("#status").textContent === "Updated media",
    );
    assert.equal(await titleLink.evaluate((e) => e === document.activeElement), true);
    assert.equal(await page.evaluate(() => window.copied), "");
    await first.evaluate((card) => {
      card.querySelector("img").src = "/media/post/first?v=0";
    });
    await page.setViewportSize({ width: 427, height: 949 });
    const menu = page.getByRole("button", { name: "Menu", exact: true });
    assert.ok((await menu.boundingBox()).width >= 44);
    assert.equal(await page.locator("#shortcuts").isVisible(), false);
    await first.getByRole("button", { name: "Post actions" }).click();
    await first.getByText("Edit image").waitFor();
    // Scrolling the feed must not leave the previous post's commands over another card.
    await page.evaluate(() => window.scrollBy(0, 100));
    await first.locator(".commands:popover-open").waitFor({ state: "detached" });
    await first.getByRole("button", { name: "Post actions" }).click();
    await first.getByText("Edit image").waitFor();
    await page.keyboard.press("Escape");
    await first.getByText("Edit image").waitFor({ state: "hidden" });
    await first.getByRole("button", { name: "Post actions" }).click();
    await first.getByText("Edit details").click();
    await first.getByLabel("Title").waitFor();
    await page.keyboard.press("Escape");
    await first.locator(".overflow:focus").waitFor();
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      true,
    );

    if (output) await page.screenshot({ path: join(output, "mobile.png") });
    await page.setViewportSize(viewport);
    await first.locator(".overflow:focus").waitFor();
    await first.getByRole("button", { name: "Post actions" }).click();
    await first.getByText("Edit image").click();

    const cropSize = () =>
      page
        .locator("#crop input")
        .evaluateAll((fields) =>
          Object.fromEntries(fields.map((input) => [input.name, input.valueAsNumber])),
        );

    await page.getByLabel("Width", { exact: true }).fill("90");
    await page.getByLabel("Height", { exact: true }).fill("160");
    await page.getByText("Apply coordinates", { exact: true }).click();
    await page.getByLabel("Aspect ratio").selectOption("9:16");
    const corner = page.getByRole("button", { name: "Resize bottom right" });
    await corner.press("ArrowDown");
    assert.deepEqual(await cropSize(), { left: 0, top: 0, width: 91, height: 161 });
    await corner.press("ArrowUp");
    assert.deepEqual(await cropSize(), { left: 0, top: 0, width: 90, height: 160 });
    await page.locator('#crop [value="reset"]').click();
    await page.getByLabel("Width", { exact: true }).fill("513");
    await page.getByText("Apply coordinates", { exact: true }).click();
    assert.deepEqual(
      await page
        .locator('#crop [aria-invalid="true"]')
        .evaluateAll((fields) => fields.map((field) => field.name)),
      ["left", "width"],
    );
    assert.equal(await page.locator("#selection").evaluate((node) => node.inert), true);
    await page.getByLabel("Width", { exact: true }).fill("320");
    await page.getByLabel("Height", { exact: true }).fill("240");
    await page.getByLabel("Left", { exact: true }).fill("96");
    await page.getByLabel("Top", { exact: true }).fill("136");
    assert.equal(await page.getByText("Review crop").isDisabled(), true);
    await page.getByText("Apply coordinates", { exact: true }).click();
    await page.getByText("Zoom in", { exact: true }).click();
    await page.getByText("Zoom in", { exact: true }).click();
    await page.getByText("Zoom in", { exact: true }).click();
    assert.equal(await page.locator("#crop output").innerText(), "8× · Zoom limit");
    assert.equal(await page.getByText("Zoom in", { exact: true }).isDisabled(), true);
    await page.getByRole("button", { name: "Pan view", exact: true }).click();
    assert.equal(await page.locator("#selection").evaluate((node) => node.inert), true);
    await page.getByRole("button", { name: "Pan view", exact: true }).click();
    // Every one-CSS-pixel drag is below half a source pixel at this zoom.
    const scale = (await page.locator("#surface").boundingBox()).width / 512;
    assert.ok(scale > 2);
    const view = await page.locator("#viewport").boundingBox();
    const x = Math.floor(view.x + view.width / 2);
    const y = Math.floor(view.y + view.height / 2);

    for (const direction of [1, -1]) {
      for (let i = 0; i < Math.round(scale); i++) {
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + direction, y);
        await page.mouse.up();
      }

      assert.deepEqual(await cropSize(), {
        left: direction === 1 ? 97 : 96,
        top: 136,
        width: 320,
        height: 240,
      });
    }

    await page.getByText("Fit image").click();
    const west = page.getByRole("button", { name: "Resize left", exact: true });
    await west.press("Shift+ArrowRight");
    assert.equal(await page.getByLabel("Width", { exact: true }).inputValue(), "310");
    await west.press("Shift+ArrowLeft");
    await west.press("ArrowRight");
    assert.equal(await page.getByLabel("Width", { exact: true }).inputValue(), "319");
    await west.press("ArrowLeft");

    if (output) await page.screenshot({ path: join(output, "crop.png") });
    await page.getByText("Review crop").click();
    // Compare the reviewed PNG to an independent draw from source pixels,
    // not just its dimensions: a one-pixel origin drift must fail too.
    const proof = page.locator('#crop canvas[aria-label="Cropped image"]');
    await proof.waitFor();

    const expectedCrop = await first.locator("img").evaluate((source) => {
      const expected = document.createElement("canvas");
      expected.width = 320;
      expected.height = 240;
      expected.getContext("2d").drawImage(source, 96, 136, 320, 240, 0, 0, 320, 240);

      return expected.toDataURL();
    });

    assert.ok(
      await proof.evaluate((canvas, expected) => canvas.toDataURL() === expected, expectedCrop),
    );
    const staged = Promise.withResolvers();
    const releaseUpload = Promise.withResolvers();
    let cropUploads = 0;
    page.on("request", (request) => {
      if (request.url() === `${root}/api/crop-upload`) cropUploads++;
    });
    await page
      .locator("#crop canvas")
      .last()
      .evaluate((canvas) => {
        canvas.toBlob = (callback) => {
          delete canvas.toBlob;
          window.lateCrop = () => callback(new Blob(["late"], { type: "image/png" }));
        };
      });
    await page.getByText("Save crop").click();
    await page.getByText("Cancel upload").click();
    await page.getByText(/Upload canceled/).waitFor();
    await page.evaluate(() => window.lateCrop());
    assert.equal(cropUploads, 0);
    let replacements = 0;
    page.on("request", (request) => {
      if (request.url() === `${root}/api/crop`) replacements++;
    });
    await page.route("**/api/crop-upload", (r) => r.fulfill({ json: {} }), { times: 1 });
    await page.getByText("Save crop").click();
    await page.getByText(/Crop upload not confirmed/).waitFor();
    assert.equal(replacements, 0);
    await page.getByText("Adjust crop").click();
    await page.getByText("Review crop").click();
    await page.route(
      "**/api/crop-upload",
      async (route) => {
        const response = await route.fetch();
        staged.resolve(response.status());
        await releaseUpload.promise;
        await route.fulfill({ response }).catch(() => {});
      },
      { times: 1 },
    );
    await page.getByText("Save crop").click();
    assert.equal(await staged.promise, 200);
    await page.getByText("Cancel upload").waitFor();

    if (output) await page.screenshot({ path: join(output, "cancel-crop.png") });
    await page.keyboard.press("Escape");
    releaseUpload.resolve();
    await page.getByText(/Upload canceled/).waitFor();
    await page.route("**/api/crop", (r) => r.fulfill({ status: 410, body: "" }), { times: 1 });
    await page.getByText("Save crop").click();
    await page.getByText(/Crop upload expired/).waitFor();
    assert.equal(await page.getByText("Adjust crop").isEnabled(), true);
    assert.equal(
      (await (await page.request.get(`${root}/api/meme?id=first`)).json()).rows[0].revision,
      0,
    );
    await page.route(
      "**/api/crop",
      async (route) => {
        const response = await route.fetch();

        if (response.status() !== 200) return route.fulfill({ response });
        await route.fulfill({ status: 503, body: "" });
      },
      { times: 1 },
    );
    await page.getByText("Save crop").click();
    await page.getByText(/Save not confirmed/).waitFor();
    assert.equal(await page.getByText("Adjust crop").isVisible(), false);
    await page.locator("#crop .crop-check:focus").waitFor();
    const checkPost = page.waitForEvent("popup");
    await page.keyboard.press("Enter");
    const verifiedPost = await checkPost;
    await verifiedPost.locator('article[data-post="first"][data-revision="1"] img').waitFor();
    assert.equal(await verifiedPost.evaluate(() => window.opener), null);
    await verifiedPost.close();
    await page.bringToFront();
    assert.equal(await page.locator("#crop[open]").count(), 1);
    assert.equal(replacements, 2);
    await page.getByText("Retry save", { exact: true }).click();
    await page.locator('[data-revision="1"] img').evaluate((img) => img.decode());
    assert.equal(cropUploads, 4);
    assert.equal(replacements, 3);
    await first.locator(".overflow:focus").waitFor();
    await page.getByText("Crop saved", { exact: true }).waitFor();
    assert.deepEqual(
      await first.locator("img").evaluate((img) => [img.naturalWidth, img.naturalHeight]),
      [320, 240],
    );
    await first.getByRole("button", { name: "Post actions" }).click();
    await first.getByText("Edit details").click();
    await first.getByLabel("Title").fill("Updated");
    await first.getByLabel("Tags", { exact: true }).fill("local");
    await page.keyboard.press("Escape");
    await page.getByText("Keep editing").click();
    assert.equal(await first.getByLabel("Title").inputValue(), "Updated");
    assert.equal(
      await page.evaluate(async () => {
        const body = new FormData();
        body.set("id", "first");
        body.set("old_title", "A quiet afternoon");
        body.set("title", "Other window");
        body.set("tags", "remote");

        return (await fetch("/api/edit", { method: "POST", body })).status;
      }),
      200,
    );
    await first.getByRole("button", { name: "Save", exact: true }).click();
    await first.getByText("Keep my title").waitFor();

    if (output) await page.screenshot({ path: join(output, "title-conflict.png") });
    await first.getByText("Keep my title").click();
    await first.getByText("Use latest tags").waitFor();

    if (output) await page.screenshot({ path: join(output, "tags-conflict.png") });
    await first.getByText("Use latest tags").click();
    assert.equal(await first.getByLabel("Title").inputValue(), "Updated");
    await first.getByText("Other window", { exact: true }).waitFor();
    assert.match(
      await first.locator(".timestamp").getAttribute("aria-label"),
      /^Open Other window by /,
    );
    assert.match(await first.locator(":scope > .tags a").getAttribute("href"), /remote/);
    assert.equal(await first.getByLabel("Tags", { exact: true }).inputValue(), "remote");
    await page.route("**/api/edit", (r) => r.fulfill({ status: 503, body: "" }), { times: 1 });
    await first.getByRole("button", { name: "Save", exact: true }).click();
    await first.getByText(/Save not confirmed/).waitFor();
    assert.equal(await first.getByLabel("Title").isEditable(), false);
    await page.route("**/api/edit", (r) => r.fulfill({ status: 400, body: "" }), { times: 1 });
    await first.getByRole("button", { name: "Retry save" }).click();
    await first.getByRole("button", { name: "Retry save", disabled: false }).waitFor();
    assert.equal(await first.getByLabel("Title").isEditable(), false);
    assert.equal(await first.getByLabel("Title").inputValue(), "Updated");
    // Accelerate only the confirmation deadline and withhold the first
    // reply. The late response must not refresh the page after retry.
    await page.evaluate(() => {
      const schedule = window.setTimeout.bind(window);
      window.restoreTimer = () => (window.setTimeout = schedule);
      window.setTimeout = (fn, ms, ...args) => schedule(fn, ms === 30000 ? 40 : ms, ...args);
      const send = window.fetch;
      window.fetch = (url, ...options) => {
        if (url !== "/api/edit") return send(url, ...options);
        window.fetch = send;

        return new Promise((resolve) => {
          window.finishLate = () => resolve(Response.json({ id: "first" }));
        });
      };
    });
    await first.getByRole("button", { name: "Retry save" }).click();
    await first.getByText(/Save not confirmed/).waitFor();
    assert.equal(await first.getByLabel("Title").isEditable(), false);
    await first.getByRole("button", { name: "Retry save" }).click();
    await first.getByText("Updated").waitFor();
    await first.locator(".overflow:focus").waitFor();
    await page.evaluate(() => window.finishLate());
    await page.evaluate(() => {
      const send = window.fetch;
      window.fetch = (url, ...options) => {
        if (url !== "/api/delete") return send(url, ...options);
        window.fetch = send;

        return new Promise((resolve) => {
          window.releaseDelete = () => resolve(Response.json({ id: "first", processing: false }));
        });
      };
    });
    await first.getByRole("button", { name: "Post actions" }).click();
    await first.getByRole("button", { name: "Delete", exact: true }).click();
    await page.locator("dialog[data-confirmation] [value=no]:focus").waitFor();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await page.getByText(/Change not confirmed/).waitFor();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    await page.evaluate(() => {
      window.restoreTimer();
      window.releaseDelete();
    });
    assert.equal(await page.getByText("Undo", { exact: true }).count(), 0);
    await page.evaluate(() => {
      const original = window.fetch;
      window.fetch = (url, ...options) => {
        if (new URL(url instanceof Request ? url.url : url, location.href).pathname !== "/api/feed")
          return original(url, ...options);
        window.fetch = original;

        return new Promise((resolve) => {
          window.missingRefresh = () => resolve(new Response(null, { status: 404 }));
        });
      };

      window.dispatchEvent(new Event("focus"));
    });
    await page.waitForFunction(() => Boolean(window.missingRefresh));
    const finishDelete = Promise.withResolvers();
    await page.route(
      "**/api/delete",
      async (route) => {
        await finishDelete.promise;
        await route.continue();
      },
      { times: 1 },
    );
    await first.getByRole("button", { name: "Post actions" }).click();
    await first.getByRole("button", { name: "Delete", exact: true }).click();
    const deleting = page.getByRole("dialog");
    await page.keyboard.press("Shift+Enter");
    assert.equal(await deleting.locator("button:enabled").count(), 2);
    await page.locator("dialog[data-confirmation] [value=no]:focus").waitFor();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await deleting.getByText("Deleting…").waitFor();
    await page.evaluate(() => window.missingRefresh());
    assert.equal(await first.isVisible(), true);
    assert.equal(await page.getByText("Page unavailable.").count(), 0);
    await page.keyboard.press("Escape");
    assert.equal(await deleting.locator("button[aria-disabled=true]").count(), 2);

    if (output) await page.screenshot({ path: join(output, "deleting.png") });
    finishDelete.resolve();
    await page.getByText("Undo", { exact: true }).waitFor();
    const restore = page.locator("#undo-notice [value=restore]:focus");
    await restore.waitFor();
    // Implicit focus must not hold the timer; a press does, until canceled.
    const touchPress = { pointerType: "touch", pointerId: 7, isPrimary: true, button: 0 };
    const countdown = page.locator("#undo-notice i");
    const timerState = () => countdown.evaluate((line) => line.getAnimations()[0].playState);
    assert.equal(await timerState(), "running");
    await restore.dispatchEvent("pointerdown", touchPress);
    assert.equal(await timerState(), "paused");
    await restore.dispatchEvent("pointercancel", touchPress);
    assert.equal(await timerState(), "running");
    await page.keyboard.press("Tab");
    await page.locator('#undo-notice [aria-label="Dismiss"]:focus').waitFor();
    await page.waitForFunction(() =>
      document
        .querySelector("#undo-notice i")
        .getAnimations()
        .every((animation) => animation.playState === "paused"),
    );
    await page.getByRole("link", { name: "Create", exact: true }).click();
    await page.locator("#creator").waitFor();
    await page.goBack();
    await page.getByRole("heading", { name: "Latest memes" }).waitFor();
    await page.route("**/api/undo", (route) => route.fulfill({ status: 503 }), { times: 1 });
    await page.getByText("Undo").click();
    await page.locator("#undo-notice").getByText("Couldn’t restore. Try Undo again.").waitFor();
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await page.locator("#undo-notice").waitFor({ state: "hidden" });
    await first.getByText("Updated").waitFor();
    await first.locator("h2 a:focus").waitFor();
    assert.equal((await page.locator("nav").boundingBox()).y, 0);
    const search = page.getByRole("combobox", { name: "Search memes and creators" });
    const currentPage = page.url();
    await search.focus();
    await search.dispatchEvent("compositionstart");
    await search.fill("typ");
    assert.equal(await search.getAttribute("aria-expanded"), "false");
    await search.dispatchEvent("compositionend");
    await page.getByRole("option", { name: "type:image" }).waitFor();
    assert.equal(await search.getAttribute("aria-expanded"), "true");
    await search.dispatchEvent("keydown", { key: "ArrowDown", isComposing: true });
    await search.dispatchEvent("keydown", { key: "ArrowDown", ctrlKey: true });
    assert.equal(await search.getAttribute("aria-activedescendant"), null);
    await search.press("ArrowDown");
    assert.equal(
      await search.getAttribute("aria-activedescendant"),
      await page.getByRole("listbox").getByRole("option", { selected: true }).getAttribute("id"),
    );
    await search.press("Escape");
    assert.equal(await search.getAttribute("aria-expanded"), "false");
    assert.equal(await search.inputValue(), "typ");
    await search.fill('title:"open');
    await search.press("Enter");
    assert.match(
      await search.evaluate((input) => input.validationMessage),
      /Close the quoted phrase/,
    );
    assert.equal(page.url(), currentPage);
    await search.fill('🌲 author:"Exa mple" type:image');
    await search.evaluate((input) => input.setSelectionRange(13, 13));
    await page.getByRole("option", { name: "🌲 author:Example type:image" }).waitFor();
    await search.press("ArrowDown");

    if (output)
      await page.screenshot({
        path: join(output, "completion.png"),
        clip: { x: 0, y: 0, width: 980, height: 230 },
      });
    await search.press("Tab");
    assert.equal(await search.inputValue(), "🌲 author:Example type:image");
    assert.equal(
      await search.evaluate((input) => input.selectionStart),
      "🌲 author:Example".length,
    );
    await search.fill("type:image author:exa");
    await page.getByRole("option", { name: "type:image author:Example" }).waitFor();
    await search.press("ArrowDown");
    await search.press("Tab");
    assert.equal(await search.inputValue(), "type:image author:Example");
    await search.press("Enter");
    await page.getByRole("heading", { level: 2, name: "From matching creators" }).waitFor();
    await page.getByRole("heading", { level: 3, name: "Updated" }).waitFor();
    await search.fill("author:Example type:video");
    await search.press("Enter");
    await page
      .getByRole("heading", { name: "From matching creators" })
      .waitFor({ state: "detached" });
    await page.locator(".search-people").getByRole("link", { name: "Example" }).waitFor();
    assert.equal(await page.locator("article").count(), 0);

    await page.getByText("No matching videos.", { exact: false }).waitFor();

    if (output) await page.screenshot({ path: join(output, "people-only.png") });
    await page.locator(".search-people").getByRole("link", { name: "Example" }).click();
    await page.locator(".account-profile").waitFor();
    await page.goBack();
    await page.getByRole("link", { name: "Show all formats" }).click();
    await page.getByRole("heading", { level: 2, name: "From matching creators" }).waitFor();
    assert.equal(await search.inputValue(), "author:Example");
    await page.goto(`${root}/search?type=image`);
    await page.getByRole("heading", { level: 1, name: "Browse images" }).waitFor();
    await page.getByRole("heading", { level: 2, name: "Latest images" }).waitFor();
    await page.getByRole("heading", { level: 3, name: "Updated" }).waitFor();
    await search.fill("type:image title:updated");
    await search.press("Enter");
    await page.locator("mark").waitFor();
    const reasons = page.getByRole("switch", { name: "Match reasons" });
    const reason = page.getByText("Matched in title", { exact: true });
    assert.equal(await reasons.isChecked(), false);
    assert.ok(await reason.isHidden());
    await page.keyboard.press("i");
    await reason.waitFor();
    assert.ok(await first.locator(".post-head ~ .match").isVisible());
    const group = page.getByRole("heading", { level: 2, name: "Content matches" });
    assert.equal(await group.getAttribute("class"), "sr-only");
    await page.getByRole("heading", { level: 3, name: "Updated" }).getByRole("link").click();
    await page.getByText("Back to results").waitFor();
    await first.locator("img").evaluate((img) => img.decode());
    await page.locator("#return").click();
    await reason.waitFor();
    assert.ok(await reasons.isChecked());
    await page.getByRole("heading", { level: 3, name: "Updated" }).getByRole("link").click();
    await page.getByText("Back to results").waitFor();
    // A same-document transition can reuse the decoded search image.
    // Force a fresh request before simulating a delivery failure.
    await page.route("**/media/post/first?*", (route) => route.fulfill({ status: 503, body: "" }), {
      times: 1,
    });
    await page.reload();
    await page.getByText("Retry media").click();
    await first.locator("img").evaluate((img) => img.decode());
    await page.route("**/api/random?*", (route) => route.fulfill({ json: { rows: [] } }), {
      times: 1,
    });
    const beforeRandom = page.url();
    await page.locator("#shortcuts").focus();
    await page.keyboard.press("/");
    assert.equal(await page.evaluate(() => document.activeElement.id), "shortcuts");
    await page.evaluate(() => document.activeElement.blur());
    await page.keyboard.press("g");
    await page.keyboard.press("Shift+r");
    assert.equal(page.url(), beforeRandom);
    assert.equal(await page.getByText("No next meme.").count(), 0);
    await page.keyboard.press("g");
    await page.keyboard.press("r");
    await page.getByText("No next meme.").waitFor();
    assert.equal(page.url(), beforeRandom);
    let releaseNext;

    const hold = new Promise((resolve) => {
      releaseNext = resolve;
    });

    await page.route(
      "**/api/next?*",
      async (route) => {
        await hold;
        await route.fulfill({ json: { rows: [{ id: "second" }] } }).catch(() => {});
      },
      { times: 1 },
    );

    for (const key of ["ArrowRight", "ArrowLeft", "ArrowUp", "ArrowDown"]) {
      assert.equal(
        await page.evaluate(
          (key) =>
            document.body.dispatchEvent(
              new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
            ),
          key,
        ),
        true,
      );
    }

    await page.keyboard.press("g");
    await page.keyboard.press("d");
    assert.equal(await page.locator("dialog[open]").count(), 0);
    const started = page.waitForRequest("**/api/next?*");
    await page.keyboard.press("j");
    await started;
    await page.getByText("Loading next meme…").waitFor();
    assert.equal(await page.locator(".arrows button:enabled").count(), 0);
    await page.keyboard.press("d");
    assert.equal(await page.locator("dialog[open]").count(), 0);
    await page.keyboard.press("e");
    await page.getByRole("dialog", { name: "Edit details" }).waitFor();
    releaseNext();
    await page.keyboard.press("Escape");
    assert.equal(page.url(), beforeRandom);
    await page.getByRole("link", { name: "Example", exact: true }).click();
    await page.getByText("Edit profile", { exact: true }).waitFor();
    await page.getByText(/^Joined /).waitFor();
    assert.equal(await page.locator("#post-count").textContent(), "1");

    if (output) await page.screenshot({ path: join(output, "profile.png") });
    assert.ok(new URL(page.url()).searchParams.get("returnTo").startsWith("/meme/first?returnTo="));
    const profileUrl = page.url();
    await page.route("**/api/random?*", (route) => route.fulfill({ status: 503, body: "" }), {
      times: 1,
    });
    await page.getByRole("button", { name: "Menu", exact: true }).click();
    await page.getByRole("link", { name: "Random", exact: true }).click();
    await page.getByText("Couldn’t load the next meme.").waitFor();
    assert.equal(page.url(), profileUrl);
    await page.getByRole("button", { name: "Menu", exact: true }).click();
    await page.getByRole("link", { name: "Random", exact: true }).click();
    await page.getByText("Back to profile").click();
    await page.waitForURL(profileUrl);
    await page.getByText("Back to post").click();
    await page.getByText("Back to results").click();
    await page.locator("mark").waitFor();
    await page.goto(
      `${root}/meme/first?returnTo=${encodeURIComponent("/search?q=tree&type=image")}`,
    );
    await page.getByText("Back to results").waitFor();
    await page.goto(`${root}/meme/first?returnTo=%2Fsearch%3Fq%3Dtree&from=%2Fprofile%2Fsample`);
    await page.getByText("Back to latest memes").waitFor();
    await page.goto(
      `${root}/meme/first?returnTo=${encodeURIComponent("/profile/sample?returnTo=/profile/other")}`,
    );
    await page.getByText("Back to latest memes").waitFor();
    const randomStart = `${root}/meme/first?mode=random&returnTo=%2Fsearch%3Fq%3Dupdated`;
    const previousPost = page.locator('[data-step="previous"]');
    let draws = 0;

    const draw = async (route) => {
      const current = new URL(route.request().url()).searchParams.get("id");

      if (current === "first") draws++;
      const rows = current === "first" ? [{ id: "second", kind: "image", revision: 0 }] : [];
      await route.fulfill({ json: { rows } });
    };

    await page.route("**/api/random?*", draw);
    const warmed = page.waitForRequest("**/media/post/second?*");
    await page.goto(randomStart);
    await warmed;
    assert.equal(await page.locator(".arrows button").count(), 2);

    for (const arrow of await page.locator(".arrows button").all()) {
      const { width, height } = await arrow.boundingBox();
      assert.equal(width, height);
      assert.ok(width >= 44);
    }

    assert.equal(await previousPost.isDisabled(), true);
    const detailRead = Promise.withResolvers();

    await page.route(
      "**/api/meme?*",
      async (route) => {
        await detailRead.promise;
        await route.continue();
      },
      { times: 1 },
    );

    try {
      await page.locator('[data-step="next"]').click();
      await page.waitForURL(`${root}/meme/second?mode=random&returnTo=%2Fsearch%3Fq%3Dupdated`);
      await page.getByText("Loading meme…", { exact: true }).waitFor();
      assert.equal(await page.locator("main[aria-busy] .placeholder").count(), 1);
      assert.equal(await page.locator("article[data-post]").count(), 0);
    } finally {
      detailRead.resolve();
    }

    assert.equal(draws, 1);
    await previousPost.click();
    await page.waitForURL(randomStart);
    await first.locator("h1").waitFor();
    await page.unroute("**/api/random?*", draw);
    await page.goto(`${root}/meme/second`);
    await page.locator('article[data-post="second"] h1').waitFor();
    assert.equal(await previousPost.isDisabled(), true);
    await page.goto(`${root}/meme/first?random=1&returnTo=%2Fsearch%3Fq%3Dupdated`);
    await first.locator(".overflow").waitFor();
    await page.route(
      "**/api/random?*",
      (route) => route.fulfill({ status: 503, json: { rows: [{ id: "unavailable" }] } }),
      { times: 1 },
    );
    await first.getByRole("button", { name: "Post actions" }).click();
    await first.getByRole("button", { name: "Delete", exact: true }).click();
    await page.locator("dialog[data-confirmation] [value=no]:focus").waitFor();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await page.waitForURL(`${root}/search?q=updated`);
    await page.getByText("Post deleted.", { exact: false }).waitFor();
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await first.getByText("Updated", { exact: true }).first().waitFor();
    await first
      .locator("img")
      .first()
      .evaluate((image) => image.decode());
    await page.setViewportSize({ width: 980, height: 420 });
    await first.locator("h3 a").evaluate((link) => {
      window.scrollTo(0, 0);
      link.focus({ preventScroll: true });
      window.scrollBy(0, 1);

      if (scrollY !== 1) throw Error("Expected one pixel of movement");
      link.dispatchEvent(
        new KeyboardEvent("keydown", { key: "d", bubbles: true, cancelable: true }),
      );
    });
    assert.equal(await page.locator("dialog[open]").count(), 0);
    // Two scroll positions can be observed before the next animation frame.
    await first.locator("h3 a").evaluate((link) => {
      link.blur();
      window.scrollTo(0, 0);
      link.focus({ preventScroll: true });
      window.scrollBy(0, 1);
      window.dispatchEvent(new Event("scroll"));
      window.scrollTo(0, 0);
      link.dispatchEvent(
        new KeyboardEvent("keydown", { key: "d", bubbles: true, cancelable: true }),
      );
    });
    assert.equal(await page.locator("dialog[open]").count(), 0);
    await first.getByRole("link", { name: "Open Updated", exact: true }).waitFor();

    for (const [action, key] of Object.entries({
      edit: "e",
      hide: "x",
      delete: "d",
      remove: "Shift+d",
    })) {
      assert.equal(
        await first.locator(`button[value="${action}"]`).getAttribute("aria-keyshortcuts"),
        key,
      );
    }

    await first.locator(".overflow").evaluate((button) => button.focus({ preventScroll: true }));
    await page.keyboard.press("d");
    await page.locator("dialog[open]").waitFor();
    await page.keyboard.press("Escape");
    await page.setViewportSize(viewport);
    await page.route(
      "**/uploads.wasm",
      (route) => route.fulfill({ status: 503, body: "Unavailable" }),
      { times: 1 },
    );
    await page.goto(`${root}/upload`);
    await page.getByText("Retry loading page").click();
    const draft = page.locator("#draft");
    await page.locator("#manual summary").click();
    await draft.getByLabel("Title").fill("Still here");
    await draft.locator("input[type=file]").setInputFiles("public/pwa-192.png");
    await page.getByText("Draft saved", { exact: true }).waitFor();
    await page.reload();
    await page.getByText("pwa-192.png", { exact: true }).waitFor();
    assert.equal(await draft.getByLabel("Title").inputValue(), "Still here");
    await draft.locator("input[type=file]").setInputFiles({
      name: "unsupported.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("unsupported"),
    });
    await page.getByText("Unsupported media format.").waitFor();
    assert.equal(await draft.locator("output").textContent(), "pwa-192.png");
    await page.evaluate(() => {
      const put = Object.getOwnPropertyDescriptor(IDBObjectStore.prototype, "put").value;
      window.blobWrites = 0;
      IDBObjectStore.prototype.put = function (...args) {
        if (this.name === "files") window.blobWrites++;

        return put.apply(this, args);
      };
    });
    await draft.getByLabel("Audience").selectOption("hidden");
    await page.getByText("Draft saved", { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.blobWrites), 0);
    const other = await page.context().newPage();
    // Hold the first saved draft while the independent quick queue is in use.
    await other.addInitScript(() => {
      const proto = IDBTransaction.prototype;
      const complete = Object.getOwnPropertyDescriptor(proto, "oncomplete");

      Object.defineProperty(proto, "oncomplete", {
        ...complete,
        set(callback) {
          if (!this.objectStoreNames.contains("drafts")) {
            complete.set.call(this, callback);

            return;
          }

          Object.defineProperty(proto, "oncomplete", complete);
          complete.set.call(this, () => {
            window.finishDraftRead = callback;
          });
        },
      });
    });
    await other.goto(`${root}/upload`);
    await other.waitForFunction(() => Boolean(window.finishDraftRead));
    await other.locator("#pick input").setInputFiles("public/pwa-192.png");
    await other.locator("#items input").fill("While loading");
    await other.getByRole("link", { name: "The Board", exact: true }).click();
    await other.waitForURL(`${root}/`);
    await other.locator("article[data-post]").first().waitFor();
    await other.evaluate(async () => {
      await navigation.back().finished;
    });
    assert.equal(await other.locator("#items input").inputValue(), "While loading");
    assert.equal(await other.locator("#draft fieldset:disabled").count(), 1);
    await other.evaluate(() => window.finishDraftRead());
    await other.locator("#items").getByText("Remove", { exact: true }).click();
    await other.locator("#draft fieldset:enabled").waitFor();
    assert.equal(await other.locator("#draft").getByLabel("Audience").inputValue(), "hidden");
    await other.locator("#draft").getByLabel("Audience").selectOption("public");
    await other.locator("#draft").getByLabel("Title").fill("Saved elsewhere");
    await other.getByText("Draft saved", { exact: true }).waitFor();

    // Count title reads directly so this catches accidental per-receipt
    // replanning without relying on machine-specific timing thresholds.
    const largeBatch = await other.evaluate(async () => {
      const blob = await (await fetch("/pwa-192.png")).blob();
      const files = new DataTransfer();

      for (let i = 0; i < 257; i++)
        files.items.add(new File([blob], `${i}.png`, { type: blob.type }));
      const input = document.querySelector("#pick input");
      input.files = files.files;
      input.dispatchEvent(new Event("change"));
      let reads = 0;
      let posts = 0;
      const value = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");

      for (const field of document.querySelectorAll("#items input")) {
        Object.defineProperty(field, "value", {
          get() {
            reads++;

            return value.get.call(this);
          },
        });
      }

      XMLHttpRequest.prototype.send = function (fields) {
        if (fields.get("file").name !== `${posts}.png`) throw Error("Out of order");
        posts++;
        Object.defineProperties(this, {
          status: { value: 200 },
          responseText: { value: JSON.stringify({ id: `receipt-${posts}`, processing: false }) },
        });
        this.getAllResponseHeaders = () => "Content-Type: application/json\r\n";
        this.onload();
      };

      await document.querySelector("#submit-queue").onclick();

      return { reads, posts, receipts: document.querySelectorAll("#items a").length };
    });

    assert.deepEqual(largeBatch, { reads: 257, posts: 257, receipts: 257 });
    await other.close();
    await draft.getByLabel("Title").fill("Stale edit");
    await page.getByText("Reload saved draft").click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Drop unsaved edits and reload" })
      .click();
    await page.waitForFunction(
      () => document.querySelector("#draft input[name=title]").value === "Saved elsewhere",
    );
    await draft.getByLabel("Title").fill("Still here");
    await page.getByText("Draft saved", { exact: true }).waitFor();
    await drag("dragover");
    await page.getByText("Drop files to review before publishing").waitFor();

    if (output) await page.screenshot({ path: join(output, "drag.png") });
    await drag("drop");
    await page.locator("#pick input").setInputFiles("public/pwa-512.png");
    await page.getByText("2 ready · 2 public").waitFor();
    await page.locator("#items select").first().selectOption("hidden");
    await page.getByText("2 ready · 1 public").waitFor();
    await page.locator("#items input").first().fill("Kept in tab");
    await page.getByRole("link", { name: "The Board", exact: true }).click();
    await page.getByText("Updated", { exact: true }).waitFor();
    // Simulate the same account losing admin rights during a focus refresh.
    let demotions = 0;
    await page.route(
      "**/api/feed?*",
      async (route) => {
        const response = await route.fetch();
        const payload = await response.json();
        demotions++;
        await route.fulfill({ json: { ...payload, admin: 0 } });
      },
      { times: 2 },
    );
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.locator('nav a[href="/admin"]').waitFor({ state: "detached" });
    await page.getByText("Updated", { exact: true }).waitFor();
    assert.equal(demotions, 2);
    await page.evaluate(async () => {
      await navigation.back().finished;
    });
    await page.getByText("2 ready · 1 public").waitFor();
    assert.equal(await page.locator("#items input").first().inputValue(), "Kept in tab");
    assert.equal(await page.locator("#items select").first().inputValue(), "hidden");
    await page.evaluate(async () => {
      await navigation.forward().finished;
    });
    await first.getByRole("button", { name: "Post actions" }).click();
    await first.getByText("Edit image").click();
    await page.locator("#crop[open]").waitFor();
    await page.evaluate(async () => {
      await navigation.back().finished;
    });
    await page.getByText("2 ready · 1 public").waitFor();
    assert.equal(await page.locator("dialog[open]").count(), 0);
    await page.evaluate(async () => {
      await navigation.forward().finished;
    });
    await first.getByRole("button", { name: "Post actions" }).click();
    await first.getByText("Edit details").click();
    await first.getByLabel("Title").fill("Unsaved on this visit");
    const returnHistory = () => page.evaluate(() => history.back());
    await returnHistory();
    await first.getByText("Keep editing").waitFor();
    await returnHistory();
    await first.getByText("Discard changes").click();
    await page.getByText("2 ready · 1 public").waitFor();
    await page.evaluate(async () => {
      await navigation.forward().finished;
    });
    await page.getByText("Updated", { exact: true }).waitFor();
    await first.getByRole("button", { name: "Post actions" }).click();
    await first.getByText("Edit details").click();
    await first.getByLabel("Tags", { exact: true }).fill("remote, edited");
    const saveReply = Promise.withResolvers();
    await page.route(
      "**/api/edit",
      async (route) => {
        const response = await route.fetch();
        await saveReply.promise;
        await route.fulfill({ response });
      },
      { times: 1 },
    );
    await first.getByRole("button", { name: "Save", exact: true }).click();
    await first.getByText("Saving…").waitFor();
    assert.equal(
      await page.evaluate(async () => {
        try {
          const back = navigation.back();
          await Promise.all([back.committed, back.finished]);

          return "left";
        } catch (error) {
          return error.name;
        }
      }),
      "AbortError",
    );
    saveReply.resolve();
    await page.getByText("Details saved", { exact: true }).waitFor();
    await first.getByRole("button", { name: "Post actions" }).click();
    await first.getByRole("button", { name: "Delete", exact: true }).click();
    await page.locator("dialog[data-confirmation][open]").waitFor();
    await page.evaluate(async () => {
      await navigation.back().finished;
    });
    await page.getByText("2 ready · 1 public").waitFor();
    assert.equal(await page.locator("dialog[open]").count(), 0);
    await page.evaluate(async () => {
      await navigation.forward().finished;
    });
    await page.getByRole("link", { name: "Upload", exact: true }).click();
    await page.getByText("2 ready · 1 public").waitFor();
    assert.equal(await page.locator("#items input").first().inputValue(), "Kept in tab");
    await page.goBack();
    await page.getByText("Updated", { exact: true }).waitFor();
    await page.goForward();
    await page.getByText("2 ready · 1 public").waitFor();
    assert.equal(await page.locator("#items input").first().inputValue(), "Kept in tab");

    await page.route("**/api/profile?*", (r) => r.fulfill({ status: 404 }), { times: 1 });
    await page.evaluate(async () => {
      await navigation.navigate("/profile/absent").finished;
    });
    await page.getByText("Page unavailable.", { exact: true }).waitFor();
    await page.goBack();
    await page.getByText("2 ready · 1 public").waitFor();
    assert.equal(await page.locator("#items input").first().inputValue(), "Kept in tab");

    const firstTitle = page.locator("#items input").first();
    await firstTitle.fill("🌲".repeat(76));
    await page.locator("#items [data-title-error]").first().waitFor();
    await page.getByText("1 ready · 1 public").waitFor();
    const secondTitle = page.locator("#items input").last();
    await secondTitle.fill("🌲".repeat(76));
    assert.equal(await page.locator("#submit-queue").isVisible(), false);
    await page.locator("#queue fieldset [value=hidden]").click();
    await secondTitle.fill("");
    await page.getByText("1 ready · 1 signed-in only").waitFor();
    await page.locator("#items select").last().selectOption("public");
    await firstTitle.fill("Kept in tab");
    await page.getByText("2 ready · 1 public").waitFor();

    if (output) await page.screenshot({ path: join(output, "queue.png") });
    const sent = [];
    const firstUpload = Promise.withResolvers();
    const allowFailure = Promise.withResolvers();
    await page.route(
      "**/api/publish",
      async (route) => {
        const body = route.request().postDataBuffer().toString("latin1");
        sent.push([body.includes("Kept in tab"), body.includes("\r\nhidden\r\n")]);

        if (sent.length === 1) {
          firstUpload.resolve();
          await allowFailure.promise;

          return route.fulfill({ status: 503, body: "" });
        }

        await route.continue();
      },
      { times: 3 },
    );
    await page.locator("#submit-queue").click();
    await firstUpload.promise;
    await page.getByText("Uploading 1 of 2…").waitFor();
    assert.equal(await draft.getByText("Publish with details").isDisabled(), true);
    await draft.evaluate((form) => form.requestSubmit());
    allowFailure.resolve();
    const retryFile = page.getByRole("button", { name: "Retry file" });
    await retryFile.waitFor();
    await page.getByText("1 file needs attention").waitFor();
    await page.locator("#pick input").setInputFiles("public/pwa-192.png");
    await page.locator("#queue fieldset [value=public]").click();
    assert.equal(await page.locator("#items select").first().inputValue(), "hidden");
    assert.equal(await firstTitle.isDisabled(), true);
    await firstTitle.evaluate((input) => {
      input.value = "Unexpected autofill";
    });
    await retryFile.click();
    await page.getByText("View meme").nth(1).waitFor();
    await page.getByText("1 ready · 1 public").waitFor();
    await page.locator("#items article").first().locator(".upload-receipt a:focus").waitFor();
    await page.locator("#items button:visible").click();
    assert.deepEqual(sent, [
      [true, true],
      [false, false],
      [true, true],
    ]);
    assert.equal(await draft.getByLabel("Title").inputValue(), "Still here");
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
      const text = await fetch("/share-target", { method: "POST", body: "synthetic" });

      if (
        text.status !== 400 ||
        text.headers.get("x-content-type-options") !== "nosniff" ||
        !(await text.text()).includes("No files were published")
      )
        throw Error("Unexpected text share response");
      const file = await (await fetch("/pwa-192.png")).blob();
      const batch = new FormData();
      batch.append("files", file, "batch-one.png");
      batch.append("files", "invalid");
      const mixed = await fetch("/share-target", { method: "POST", body: batch });

      if (mixed.status !== 400 || !(await mixed.text()).includes("Pending phone shares"))
        throw Error("Unexpected mixed share receipt");
      batch.set("files", file, "batch-one.png");
      batch.append("files", file, "batch-two.png");
      const group = await fetch("/share-target", { method: "POST", body: batch });

      if (!group.redirected || !group.url.includes("shared=")) throw Error("Missing batch");
      const data = new FormData();
      data.append("files", file, "receipt.png");
      const received = await fetch("/share-target", { method: "POST", body: data });

      if (!received.redirected || !received.url.includes("share="))
        throw Error("Share receipt missing");
      location.assign(received.url);
    });
    await page.getByText("receipt.png", { exact: true }).waitFor();
    assert.equal(await page.locator("#items article").count(), 1);
    assert.equal(await draft.isVisible(), false);
    await page.locator("#items input").fill("Phone title");
    const receiptUrl = page.url();
    await page.evaluate((url) => location.assign(url), `${receiptUrl}&source=phone`);
    await page.waitForURL(/source=phone$/);
    await page.getByText("receipt.png", { exact: true }).waitFor();
    assert.equal(await page.locator("#items input").inputValue(), "Phone title");
    await page.evaluate((url) => location.assign(url), `${receiptUrl}&share=other`);
    await page.getByText(/No pending files in this share/).waitFor();
    assert.equal(await page.locator("#items article").count(), 0);
    await page.goBack();
    await page.getByText("receipt.png", { exact: true }).waitFor();
    assert.equal(await page.locator("#items input").inputValue(), "Phone title");
    let phoneUploads = 0;

    const countPhoneUpload = (request) => {
      if (request.url() === `${root}/api/publish`) phoneUploads++;
    };

    page.on("request", countPhoneUpload);

    function failDeletion(store) {
      const remove = Object.getOwnPropertyDescriptor(IDBObjectStore.prototype, "delete").value;
      IDBObjectStore.prototype.delete = function (key) {
        const request = remove.call(this, key);

        if (this.name === store) {
          IDBObjectStore.prototype.delete = remove;
          request.onsuccess = () => this.transaction.abort();
        }

        return request;
      };
    }

    await page.evaluate(failDeletion, "entries");
    await page.route("**/api/publish", (route) => route.fulfill({ json: {} }), { times: 1 });
    await page.locator("#submit-queue").click();
    await page.getByText(/Publication not confirmed/).waitFor();
    assert.equal(await page.locator("#items input").inputValue(), "Phone title");
    await page.route("**/api/publish", (route) => route.fulfill({ status: 204 }), { times: 1 });
    await page.getByRole("button", { name: "Retry file" }).click();
    await page.getByRole("button", { name: "Retry file" }).waitFor();
    await page.getByText(/Publication not confirmed/).waitFor();
    assert.equal(await page.locator("#items input").inputValue(), "Phone title");
    await page.getByRole("button", { name: "Retry file" }).click();
    const cleanPhone = page.locator("#items [data-cleanup]");
    await cleanPhone.waitFor();
    assert.equal(await page.locator("#items input,#items select,#items img").count(), 0);
    assert.equal(await page.locator("#submit-queue").isVisible(), false);
    const phoneLink = await page.getByText("View meme").getAttribute("href");

    if (output) await page.screenshot({ path: join(output, "phone-cleanup.png") });
    // A fresh document cannot turn an accepted file back into a pending one,
    // even if its own first cleanup attempt also fails.
    const recovered = await context.newPage();
    recovered.setDefaultTimeout(5000);
    await recovered.addInitScript(failDeletion, "entries");
    await recovered.goto(receiptUrl);
    await recovered.getByText("Retry shared file cleanup").waitFor();
    assert.equal(await recovered.locator("#items article").count(), 0);
    await recovered.getByText("Retry shared file cleanup").click();
    await recovered.getByText("Retry shared file cleanup").waitFor({ state: "hidden" });
    await recovered.close();
    await cleanPhone.click();
    await cleanPhone.waitFor({ state: "detached" });
    await page.getByText("View meme").waitFor();
    assert.equal(await page.getByText("View meme").getAttribute("href"), phoneLink);
    page.off("request", countPhoneUpload);
    assert.equal(phoneUploads, 3);
    await page.goto(`${root}/upload?shared=missing`);
    await page.getByText(/No pending files in this share/).waitFor();
    assert.equal(await page.locator("#items article").count(), 0);
    const manualUrl = `${root}/upload?src=one&src=two#review`;
    await page.goto(manualUrl);

    const changeBlob = async (type) => {
      const file = await (await fetch("/pwa-192.png")).blob();
      await new Promise((resolve, reject) => {
        const request = indexedDB.open("the-board-share-inbox-v1", 1);
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction(["entries", "files"], "readwrite");
          tx.oncomplete = () => {
            db.close();
            resolve();
          };

          tx.onabort = () => reject(tx.error);
          const entries = tx.objectStore("entries").getAll();
          entries.onsuccess = () => {
            const second = entries.result.find((row) => row.order === 1);
            tx.objectStore("files").put(new Blob([file], { type }), second.id);
          };
        };

        request.onerror = () => reject(request.error);
      });
    };

    await page.evaluate(changeBlob, "image/jpeg");
    await page.locator("#pending a").click();
    await page.getByText(/Shared file unavailable/).waitFor();
    assert.deepEqual(new URL(page.url()).searchParams.getAll("src"), ["one", "two"]);
    assert.equal(new URL(page.url()).hash, "#review");
    assert.equal(await page.locator("#manual-link").evaluate((link) => link.href), manualUrl);
    await page.getByText("1 ready · 1 public").waitFor();
    const damaged = page.locator("#items article").last();
    assert.match(await damaged.innerText(), /batch-two.png/);
    assert.equal(await damaged.locator("img,input,select").count(), 0);

    if (output) await page.screenshot({ path: join(output, "damaged-share.png") });
    await page.evaluate(failDeletion, "entries");
    await damaged.getByRole("button", { name: "Remove" }).click();
    await page.getByText("Couldn’t remove the local file. Try again.").waitFor();
    await damaged.getByRole("button", { name: "Remove" }).click();
    await page.getByText("batch-two.png", { exact: true }).waitFor({ state: "detached" });
    await page.getByText("batch-one.png", { exact: true }).waitFor();
    const clearing = await context.newPage();
    clearing.setDefaultTimeout(5000);
    await clearing.goto(page.url());
    await clearing.locator("#items button:visible").click();
    await clearing.getByText("No pending files in this share.").waitFor();
    await clearing.close();
    page.on("request", countPhoneUpload);
    await page.locator("#submit-queue").click();
    await page.getByText("No pending files in this share.").waitFor();
    page.off("request", countPhoneUpload);
    assert.equal(phoneUploads, 3);
    await page.goto(`${root}/upload`);
    await page.getByText("pwa-192.png", { exact: true }).waitFor();
    assert.equal(await page.locator("#pending").isVisible(), false);
    assert.equal(await draft.getByLabel("Title").inputValue(), "Still here");
    let detailedPosts = 0;
    page.on("request", (request) => {
      if (request.url() === `${root}/api/publish`) detailedPosts++;
    });
    const audience = draft.getByLabel("Audience");
    const savedAudience = await audience.inputValue();
    await audience.evaluate((input) => {
      input.value = input.value === "public" ? "hidden" : "public";
    });
    await draft.getByText("Publish with details").click();
    await page.getByText(/Draft has unsaved changes/).waitFor();
    assert.equal(detailedPosts, 0);
    await audience.selectOption(savedAudience);
    await page.getByText("Draft saved", { exact: true }).waitFor();
    const draftTags = draft.getByLabel("Tags", { exact: true });
    await draftTags.fill('"open');
    await draft.getByText("Publish with details").click();
    await page.getByText("Close quoted tags before saving.").waitFor();
    assert.equal(detailedPosts, 0);
    await draftTags.fill('example, "two, three", example');
    await draftTags.press("Enter");
    await draft.getByRole("button", { name: "Remove tag two, three" }).click();
    await draft.getByRole("button", { name: "Remove tag example" }).waitFor();
    assert.equal(await draftTags.inputValue(), "");
    await draftTags.fill("example, example");
    await page.evaluate(failDeletion, "files");
    await draft.getByText("Publish with details").click();
    await page.getByText("Accepted, but local cleanup failed.", { exact: false }).waitFor();
    const acceptedLink = await page.getByText("View meme").getAttribute("href");
    await page.getByText("Retry local cleanup").click();
    await page.getByText("Published.", { exact: false }).waitFor();
    assert.equal(await page.getByText("View meme").getAttribute("href"), acceptedLink);
    assert.equal(detailedPosts, 1);
    // Accepted files settle independently in the upload list, without another POST.
    let submissions = 0;
    await page.route(
      "**/api/publish",
      (r) => r.fulfill({ json: { id: `queued${++submissions}`, processing: true } }),
      { times: 2 },
    );
    let firstCheck = true;

    const checkQueue = async (r) => {
      const id = new URL(r.request().url()).searchParams.get("id");

      if (id === "queued1" && firstCheck) {
        firstCheck = false;

        return r.fulfill({ status: 503 });
      }

      return r.fulfill({
        json: {
          viewer: "sample",
          admin: 1,
          rows: [{ id, status: id === "queued1" ? "ready" : "failed" }],
        },
      });
    };

    await page.route("**/api/progress?*", checkQueue);
    await page.locator("#pick input").setInputFiles(["public/pwa-192.png", "public/pwa-512.png"]);
    await page.locator("#submit-queue").click();
    await page
      .locator('#items a[href="/progress/queued2"]')
      .filter({ hasText: "Review and retry" })
      .waitFor();
    await page.locator('#items a[href="/meme/queued1"]').filter({ hasText: "View meme" }).waitFor();
    assert.equal(submissions, 2);
    await page.unroute("**/api/progress?*", checkQueue);
    // Adding a batch must not take the reader back to an earlier receipt.
    await page.route(
      "**/api/publish",
      (r) => r.fulfill({ json: { id: "fresh", processing: false } }),
      { times: 1 },
    );
    await page.locator("#pick input").setInputFiles("public/pwa-192.png");
    await page.locator("#submit-queue").press("Enter");
    await page.locator('#items a[href="/meme/fresh"]:focus').waitFor();
    const stages = ["processing", "offline", "failed", "processing", "ready"];
    await page.route(
      "**/api/progress?*",
      async (r) => {
        const current = stages.shift();

        if (current === "offline") return r.fulfill({ status: 503 });
        const payload = await (await r.fetch()).json();
        payload.rows = [{ id: "first", status: current }];
        await r.fulfill({ json: payload });
      },
      { times: 5 },
    );
    await page.route(
      "**/api/retry-optimization",
      (r) => r.fulfill({ json: { id: "first", processing: true } }),
      { times: 1 },
    );
    // A terminal status replaces the processing view within the same visit.
    // Its poll must be gone before the next tick, not only after navigating.
    await page.addInitScript(() => {
      if (location.pathname !== "/progress/first") return;
      const start = window.setInterval;
      const stop = window.clearInterval;
      const polls = new Set();
      window.processingPolls = polls;
      window.setInterval = (callback, ms, ...args) => {
        const timer = start(callback, ms, ...args);
        const target = document.querySelector("[data-poll-ms]");

        if (target && Number(target.dataset.pollMs) === ms) polls.add(timer);

        return timer;
      };

      window.clearInterval = (timer) => {
        polls.delete(timer);
        stop(timer);
      };
    });
    await page.goto(`${root}/progress/first`);
    const depth = await page.evaluate(() => history.length);
    await page.getByText("Couldn’t refresh. Retrying…").waitFor();
    assert.equal(await page.evaluate(() => window.processingPolls.size), 1);
    await page.getByRole("button", { name: "Retry processing" }).click();
    await page.getByText("Processing media").waitFor();
    await page.getByRole("link", { name: "View meme" }).waitFor();
    assert.equal(await page.evaluate(() => history.length), depth);
    assert.deepEqual(stages, []);
    assert.equal(await page.evaluate(() => window.processingPolls.size), 0);
    await page.route(
      "**/canvas.wasm",
      (route) => route.fulfill({ status: 503, body: "Unavailable" }),
      { times: 1 },
    );
    await page.goto(`${root}/create`);
    await page.getByText("Retry loading page").waitFor();
    await page.route(
      "**/anton.woff2",
      (route) => route.fulfill({ status: 503, body: "Unavailable" }),
      { times: 1 },
    );

    const fontFailure = page.waitForResponse(
      (response) => response.url().endsWith("/anton.woff2") && response.status() === 503,
    );

    await page.getByText("Retry loading page").click();
    await fontFailure;
    await page.getByText("Retry loading page").waitFor();
    assert.equal(await page.locator("#creator").count(), 0);
    await page.getByText("Retry loading page").click();
    const form = page.locator("#creator");
    await form.waitFor();

    async function pasteImage(size) {
      return page.evaluate(async (pixels) => {
        const png = await (await fetch(`/pwa-${pixels}.png`)).blob();
        const file = new File([png], "paste.png", { type: "image/png" });
        const data = new DataTransfer();
        data.items.add(new File(["text"], "note.txt", { type: "text/plain" }));

        function paste(target, clipboardData) {
          const event = new ClipboardEvent("paste", { bubbles: true, cancelable: true });
          Object.defineProperty(event, "clipboardData", { value: clipboardData });

          return target.dispatchEvent(event);
        }

        if (pixels === 192) {
          data.items.add(file);

          return paste(document.body, { files: data.files });
        }

        const results = { text: paste(document.body, data) };
        data.items.add(file);

        for (const role of ["textbox", "dialog", "alertdialog"]) {
          const node = document.createElement("div");
          node.role = role;
          document.body.append(node);
          results[role] = paste(node, data);
          node.remove();
        }

        const modal = document.createElement("dialog");
        document.body.append(modal);
        modal.showModal();
        results.modal = paste(document.body, data);
        modal.close();
        modal.remove();
        document.addEventListener("paste", (event) => event.preventDefault(), { once: true });
        paste(document.body, data);
        results.items = paste(document.body, { items: data.items });

        return results;
      }, size);
    }

    assert.deepEqual(await pasteImage(512), {
      text: true,
      textbox: true,
      dialog: true,
      alertdialog: true,
      modal: true,
      items: false,
    });
    await form.getByText("Add top + bottom").click();
    await form.getByLabel("Caption", { exact: true }).fill("BEFORE");
    const bottomLayer = form.getByRole("button", { name: "2. Bottom caption" });
    await bottomLayer.click();
    await bottomLayer.press("ArrowLeft");
    assert.equal(await bottomLayer.getAttribute("aria-pressed"), "false");
    await page.keyboard.press("ArrowRight");
    assert.equal(await bottomLayer.getAttribute("aria-pressed"), "true");
    const captionTop = form.locator('[name="y"]');
    const initialTop = Number(await captionTop.inputValue());
    await form.getByLabel("Caption", { exact: true }).fill("BEFOREANDMOREWITHOUTSPACES\nAFTER");
    assert.ok(Number(await captionTop.inputValue()) < initialTop);

    if (output) {
      await form
        .locator(".workspace canvas")
        .evaluate((canvas) => canvas.scrollIntoView({ block: "center" }));
      await form.locator(".workspace").screenshot({ path: join(output, "wrapped.png") });
    }

    await form.getByLabel("Caption", { exact: true }).fill("AFTER");
    await captionTop.fill(String(initialTop));
    await captionTop.press("Enter");
    assert.equal(await pasteImage(192), false);
    await form.getByText("3. Image", { exact: true }).waitFor({ state: "attached" });
    await form.getByText("Remove layer").click();
    await form.getByLabel("Add image").setInputFiles("public/pwa-192.png");
    await form.getByText("3. Image", { exact: true }).waitFor({ state: "attached" });
    await form.getByText("Duplicate").click();
    assert.equal(await form.locator(".outline span").isVisible(), false);
    await form.getByText("Remove layer").click();
    await form.locator(".outline span").waitFor();
    await form.locator(".workspace canvas").scrollIntoViewIfNeeded();
    const layerBox = await form.locator(".outline").boundingBox();
    const centerX = layerBox.x + layerBox.width / 2;
    const centerY = layerBox.y + layerBox.height / 2;
    const left = form.locator('[name="x"]');
    const originalX = await left.inputValue();
    await page.mouse.move(centerX, centerY);
    await page.mouse.down();
    await page.mouse.move(layerBox.x - 40, centerY);
    assert.equal(await left.inputValue(), "0");
    await page.mouse.move(centerX, centerY);
    await page.mouse.up();
    assert.equal(await left.inputValue(), originalX);
    const width = form.locator('[name="width"]');
    const natural = await width.inputValue();
    await width.fill("");
    await width.press("Enter");
    assert.equal(await width.inputValue(), natural);
    await left.fill("");
    await left.blur();
    assert.equal(await left.inputValue(), originalX);
    await width.fill("11.6");
    await width.press("Enter");
    assert.equal(await width.inputValue(), "12");
    assert.equal(await form.locator(".outline span").isVisible(), false);
    await width.fill(natural);
    await width.press("Enter");
    await form.locator(".outline span").waitFor();
    await form.getByText("Center horizontally").click();
    // Keep an export pending until the same form has been detached and remounted.
    await form.locator(".workspace canvas").evaluate((canvas) => {
      const encode = canvas.toBlob.bind(canvas);
      canvas.toBlob = (callback) => {
        delete canvas.toBlob;
        window.finishPreview = () =>
          new Promise((resolve) =>
            encode((blob) => {
              callback(blob);
              resolve();
            }),
          );
      };
    });
    await form.getByRole("button", { name: "Review & publish" }).click();
    assert.equal(await form.getByText("Add caption").isDisabled(), true);
    await page.getByRole("link", { name: "Upload", exact: true }).click();
    await draft.locator("fieldset:enabled").waitFor({ state: "attached" });
    assert.equal(await draft.locator("output").textContent(), "");
    await page.getByRole("link", { name: "Create", exact: true }).click();
    await form.getByText("3. Image", { exact: true }).waitFor({ state: "attached" });
    await page.evaluate(() => window.finishPreview());
    assert.equal(await form.getByText("Add caption").isEnabled(), true);
    assert.equal(await form.getByPlaceholder("Title").isVisible(), false);
    await form.getByRole("button", { name: "1. Top caption" }).click();
    assert.equal(await form.getByLabel("Caption", { exact: true }).inputValue(), "BEFORE");
    await form.locator(".workspace canvas").scrollIntoViewIfNeeded();

    if (output) await page.screenshot({ path: join(output, "creator.png") });
    await form.getByRole("button", { name: "Review & publish" }).click();
    await form.getByText("Back to composition").click();
    assert.equal(await form.getByLabel("Caption", { exact: true }).inputValue(), "BEFORE");
    await form.getByRole("button", { name: "Review & publish" }).click();
    await form.getByPlaceholder("Title").fill("Layered post");
    await form.getByLabel("Save this image as a template").check();
    await form.getByLabel("Template name").fill("Plain base");
    await page.route(
      "**/api/publish",
      (route) =>
        route.fulfill({
          status: 502,
          headers: { "X-Board-Upload": "uncommitted" },
        }),
      { times: 1 },
    );
    await form.getByText("Publish meme", { exact: true }).last().click();
    await page.getByText(/composition is still editable/).waitFor();
    await form.getByText("Back to composition").click();
    await form.getByRole("button", { name: "Review & publish" }).click();
    assert.equal(await form.getByPlaceholder("Title").inputValue(), "Layered post");
    let attempts = 0;
    let resumes = 0;
    let posts = 0;
    page.on("request", (request) => {
      if (request.url() === `${root}/api/publish`) posts++;

      if (request.url() === `${root}/api/template`) attempts++;

      if (request.url() === `${root}/api/resume-template`) resumes++;
    });
    await page.evaluate(() => {
      const original = window.fetch;
      const timeout = AbortSignal.timeout.bind(AbortSignal);
      let expire;
      AbortSignal.timeout = (ms) => {
        if (ms !== 30000) return timeout(ms);
        const controller = new AbortController();
        expire = () => controller.abort(new DOMException("Simulated timeout", "TimeoutError"));

        return controller.signal;
      };

      window.fetch = async (...args) => {
        const response = await original(...args);

        if (args[0] === "/api/resume-template" && response.ok) {
          window.fetch = original;
          AbortSignal.timeout = timeout;
          expire();
          args[1].signal.throwIfAborted();
        }

        return response;
      };
    });
    await form.getByText("Publish meme", { exact: true }).last().click();
    await form.getByText(/Confirmation timed out/).waitFor();
    // Hold the first delivery so a fast local response cannot hide a jump
    // from a generic 4:3 placeholder to the submitted square composition.
    const delivery = Promise.withResolvers();
    await page.route(
      "**/media/post/**",
      async (route) => {
        await delivery.promise;
        await route.continue();
      },
      { times: 1 },
    );
    await form.getByText("Retry template").click();
    await page.getByRole("heading", { name: "Layered post" }).waitFor();
    const publishedImage = page.locator("article[data-post] > img");

    // Measure layout, not the horizontal transform of the arriving article.
    const footprint = () =>
      publishedImage.evaluate((image) => ({
        width: image.offsetWidth,
        height: image.offsetHeight,
        actions: image.closest("article").querySelector(".post-actions").offsetTop,
      }));

    const beforeDelivery = await footprint();
    delivery.resolve();
    // The card adds a one-pixel divider below the image.
    assert.equal(beforeDelivery.width + 1, beforeDelivery.height);
    await publishedImage.evaluate((image) => image.decode());
    assert.deepEqual(await footprint(), beforeDelivery);
    assert.equal(posts, 1);
    assert.equal(attempts, 1);
    assert.equal(resumes, 2);
    await page.goBack();
    await form.getByLabel("Base image").waitFor();
    assert.equal(await form.locator("#publish-details").isVisible(), false);
    await page.goForward();
    await page.getByRole("heading", { name: "Layered post" }).waitFor();
    await page.evaluate(async () => {
      const file = await (await fetch("/pwa-192.png")).blob();

      for (const name of ["Small square", "Another square"]) {
        const fields = new FormData();
        fields.set("file", file, "base.png");
        fields.set("name", name);
        const response = await fetch("/api/template", { method: "POST", body: fields });

        if (!response.ok) throw Error("Template unavailable");
      }
    });
    await page.goto(`${root}/create`);
    const template = page.getByRole("link", { name: /Use Plain base/ });
    await template.waitFor();
    assert.equal(await page.locator(".templates article").count(), 3);

    if (output) await page.screenshot({ path: join(output, "templates.png") });
    await page.getByPlaceholder("Search templates").fill("plain");
    await page.getByRole("button", { name: "Search templates" }).click();
    await page.waitForURL(/q=plain/);
    await template.waitFor();
    assert.equal(await page.locator(".templates article").count(), 1);
    assert.equal(await template.count(), 1);
    const templateCard = page.locator(".templates article");
    const actions = templateCard.getByRole("button", { name: /^Template actions:/ });
    await actions.click();
    await templateCard.getByText("Report template").click();
    await templateCard.getByLabel("Reason").selectOption("other");
    const templateDetails = templateCard.getByLabel("Details (optional)");
    await templateDetails.fill("Synthetic template report");
    await templateDetails.press("Enter");
    await templateCard.getByText("Report submitted").waitFor();
    assert.equal(await page.getByRole("dialog").count(), 0);
    await templateCard.locator(".template-trigger:focus").waitFor();
    await actions.press("Enter");
    await templateCard.getByText("Delete template").waitFor();
    await page.keyboard.press("Escape");
    const base = await template.locator("img").getAttribute("src");
    assert.deepEqual(
      await (await page.request.get(root + base)).body(),
      (await import("node:fs")).readFileSync("public/pwa-512.png"),
    );
    await page.evaluate((path) => {
      const original = window.fetch;
      window.fetch = (url, options) => {
        if (url !== path) return original(url, options);
        window.fetch = original;
        document.body.dataset.templateRead = "waiting";

        return new Promise((_, reject) =>
          options.signal.addEventListener(
            "abort",
            () => {
              document.body.dataset.templateRead = "aborted";
              reject(options.signal.reason);
            },
            { once: true },
          ),
        );
      };
    }, base);
    await template.click();
    await page.locator('body[data-template-read="waiting"]').waitFor();
    await page.getByRole("link", { name: "Upload", exact: true }).click();
    await page.locator("#draft").waitFor({ state: "attached" });
    assert.equal(await page.locator("body").getAttribute("data-template-read"), "aborted");
    await page.goBack();
    await form.getByText("Add caption").waitFor();
    const selectedTemplate = page.url();
    assert.ok(new URL(selectedTemplate).searchParams.has("template"));
    await form.getByText("Discard", { exact: true }).click();
    await page.locator('dialog [value="no"]').click();
    assert.equal(page.url(), selectedTemplate);
    await form.getByLabel("Base image").setInputFiles("public/pwa-192.png");
    await page.locator('dialog [value="yes"]').click();
    await page.waitForURL(`${root}/create`);
    await page.getByRole("link", { name: "Upload", exact: true }).click();
    await page.locator("#draft").waitFor({ state: "attached" });
    await page.evaluate(async () => {
      await navigation.transition?.finished;
      await navigation.back().finished;
    });
    await form.getByText("Add caption").waitFor();
    assert.equal(await form.locator(".workspace canvas").getAttribute("width"), "192");
    await form.getByText("Discard", { exact: true }).click();
    await page.locator('dialog [value="yes"]').click();
    await form.getByText("Add caption").waitFor({ state: "hidden" });

    await template.click();
    await form.getByRole("button", { name: "Review & publish" }).click();
    await form.getByPlaceholder("Title").fill("Template publication");
    await form.locator('[value="publish"]').click();
    await page.getByRole("heading", { name: "Template publication" }).waitFor();
    await page.goBack();
    await form.getByLabel("Base image").waitFor();
    assert.equal(new URL(page.url()).searchParams.has("template"), false);
    assert.equal(await form.getByText("Add caption").isVisible(), false);

    // Return to the same retained form before the server confirms the post.
    await page.getByRole("link", { name: "Upload", exact: true }).click();
    await page.locator("#draft").waitFor({ state: "attached" });
    await page.evaluate(async (url) => {
      await navigation.navigate(url).finished;
    }, selectedTemplate);
    const releaseReceipt = Promise.withResolvers();
    await page.route(
      "**/api/resume-meme",
      async (route) => {
        const response = await route.fetch();
        await releaseReceipt.promise;
        await route.fulfill({ response });
      },
      { times: 1 },
    );
    await form.getByRole("button", { name: "Review & publish" }).click();
    await form.getByPlaceholder("Title").fill("Delayed receipt");
    await Promise.all([
      page.waitForRequest("**/api/resume-meme", { timeout: 5000 }),
      form.locator('[value="publish"]').click(),
    ]);
    // Chromium normally allows the write lock to cancel Back. Exercise
    // traversal where the browser has already committed the history move.
    await page.evaluate(async () => {
      Object.defineProperty(NavigateEvent.prototype, "cancelable", {
        value: false,
        configurable: true,
      });

      try {
        await navigation.back().finished;
      } finally {
        delete NavigateEvent.prototype.cancelable;
      }
    });
    await page.locator("#draft").waitFor({ state: "attached" });
    await page.evaluate(() => navigation.forward().finished.then(() => {}));
    await form.locator("#publish-details:disabled").waitFor();
    releaseReceipt.resolve();
    await page.locator(".creator-receipt").getByRole("link", { name: "View meme" }).waitFor();
    assert.equal(new URL(page.url()).pathname, "/create");
    assert.equal(new URL(page.url()).searchParams.has("template"), false);

    if (output) await page.screenshot({ path: join(output, "creator-receipt.png") });
    await form.getByLabel("Base image").setInputFiles("public/pwa-512.png");
    await form.getByText("Add caption").click();
    await form.getByLabel("Caption", { exact: true }).fill("New composition");
    await form.getByRole("button", { name: "Review & publish" }).click();
    await page.route("**/api/publish", (route) => route.fulfill({ status: 503 }), { times: 1 });
    await form.getByRole("button", { name: "Publish meme", exact: true }).click();
    const discardDraft = form.getByRole("button", { name: "Discard local draft" });
    await discardDraft.click();
    await page.getByText(/already accepted stays published/).waitFor();
    await page.keyboard.press("Escape");
    await discardDraft.click();

    if (output) await page.screenshot({ path: join(output, "discard-local.png") });
    await page.locator("dialog[data-confirmation] [value=no]:focus").waitFor();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await form.locator("#publish-details").waitFor({ state: "hidden" });
    assert.equal(await form.locator(".workspace canvas").getAttribute("width"), "0");
    assert.equal(await form.getByLabel("Base image").isEnabled(), true);

    // A pipe produces a live WebM without a duration or seek index.
    const scratch = mkdtempSync(join(tmpdir(), "board-video-"));
    const clipPath = join(scratch, "motion.webm");
    let clip;

    try {
      execFileSync("ffmpeg", [
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "testsrc2=size=240x160:rate=12",
        "-t",
        "3",
        "-an",
        "-c:v",
        "libvpx",
        clipPath,
      ]);
      clip = readFileSync(clipPath);
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }

    const accepted = await page.request.post(`${root}/api/publish`, {
      headers: { Origin: root },
      multipart: {
        visibility: "public",
        title: "Playback test",
        file: { name: "motion.webm", mimeType: "video/webm", buffer: clip },
      },
    });

    assert.equal(accepted.status(), 200);
    const movie = (await accepted.json()).id;
    const spoken = await (await page.request.get(`${root}/api/meme?id=${movie}`)).json();
    Object.assign(spoken.rows[0], {
      indexed: 1,
      transcript: "Before the U.S.R. test & after.",
    });
    const spokenReply = (route) => route.fulfill({ json: spoken });
    await page.route("**/api/meme?*", spokenReply, { times: 3 });
    const from = new URLSearchParams({ from: "/search?q=transcript%3Ausr" });
    await page.goto(`${root}/meme/${movie}?${from}`);
    assert.equal(await page.locator("article mark").innerText(), "U.S.R");
    const origin = new URLSearchParams({ returnTo: from.get("from") });
    await page.goto(`${root}/meme/${movie}?${origin}`);
    await page.getByText("Before the U.S.R. test & after.", { exact: true }).first().waitFor();
    assert.equal(await page.locator("article mark").count(), 0);
    await page.route("**/api/search?*", spokenReply, { times: 1 });
    await page.goto(`${root}${from.get("from")}`);
    await page.locator("article .timestamp").click();
    await page.waitForURL(`${root}/meme/${movie}?focus=transcript&${origin}`);
    // While the detail read runs the source card is still visible and inert.
    await page.locator("article h1").waitFor();
    assert.equal(await page.locator("article mark").innerText(), "U.S.R");

    await page.getByRole("region", { name: "Video transcript" }).locator("mark").waitFor();
    await page.getByText("Description, text in video & tags", { exact: true }).click();
    await page.getByRole("textbox", { name: "Text in video" }).waitFor();
    await page.getByText("Description, text in video & tags", { exact: true }).click();

    if (output) await page.screenshot({ path: join(output, "transcript.png") });
    assert.equal(
      await page.locator("article p:has(mark)").innerText(),
      "Before the U.S.R. test & after.",
    );
    const video = page.locator("video");
    await page.waitForFunction(() => document.querySelector("video")?.paused === false);
    const playbackState = (player) => player.evaluate((v) => [v.paused, v.muted]);
    assert.deepEqual(await playbackState(video), [false, true]);
    await video.click();
    assert.deepEqual(await playbackState(video), [true, true]);
    await video.click();
    assert.deepEqual(await playbackState(video), [false, false]);
    await page.getByRole("button", { name: "Mute", exact: true }).click();
    await video.dblclick();
    assert.deepEqual(await playbackState(video), [false, true]);
    await page.getByRole("button", { name: "Pause", exact: true }).click();
    const seek = page.getByRole("slider", { name: "Seek" });
    await page.waitForFunction(() => {
      const player = document.querySelector("video");
      const slider = document.querySelector(".transport input");

      return player.paused && Math.abs(player.currentTime - slider.valueAsNumber) <= 0.025;
    });
    // Move off the minimum even if Chromium paused on the first frame.
    await seek.press("ArrowRight");
    await page.waitForFunction(() => !document.querySelector("video").seeking);
    await seek.press("Home");
    await page.waitForFunction(() => {
      const player = document.querySelector("video");

      return !player.seeking && player.currentTime === 0 && player.duration === 3;
    });
    await seek.press("ArrowRight");
    await page.waitForFunction(() => !document.querySelector("video").seeking);
    assert.ok(Math.abs((await video.evaluate((v) => v.currentTime)) - 0.05) < 0.001);
    assert.match(await page.locator(".transport output").innerText(), /^0:00 \/ \d+:\d\d$/);
    await page.getByRole("slider", { name: "Volume" }).focus();
    await video.evaluate((v) => {
      v.volume = 0;
    });
    await page.keyboard.press("m");
    assert.deepEqual(await video.evaluate((v) => [v.paused, v.muted, v.volume]), [
      true,
      false,
      0.75,
    ]);
    await page.getByRole("button", { name: "Enter fullscreen" }).click();
    const exit = page.getByRole("button", { name: "Exit fullscreen" });
    await exit.waitFor();
    assert.equal(
      await video.evaluate((v) => {
        let navigated = false;
        const next = document.querySelector('[value="continue"]');

        const record = () => {
          navigated = true;
        };

        next.addEventListener("click", record);

        for (const [phase, clientX] of [
          ["pointerdown", 220],
          ["pointermove", 130],
          ["pointerup", 110],
        ])
          v.dispatchEvent(
            new PointerEvent(phase, {
              bubbles: true,
              pointerId: 1,
              pointerType: "touch",
              isPrimary: true,
              clientX,
              clientY: 100,
            }),
          );
        next.removeEventListener("click", record);

        return !navigated && v.paused && document.fullscreenElement === v.closest(".player");
      }),
      true,
    );
    await exit.click();
    await page.getByRole("button", { name: "Play", exact: true }).click();
    await page.getByRole("button", { name: "Pause", exact: true }).waitFor();

    if (output) await page.screenshot({ path: join(output, "playback.png") });
    await page.route(
      "**/api/feed?*",
      async (route) => {
        const response = await route.fetch();
        const payload = await response.json();
        delete payload.view;
        const player = payload.rows.find((row) => row.id === movie);
        const still = payload.rows.find((row) => row.kind === "image");
        payload.rows = [
          player,
          { ...player, title: "Second player", indexed: 1, description: "Two blue birds", ocr: "" },
          ...Array.from({ length: 19 }, (_, i) => ({ ...still, title: `Photo ${i}` })),
        ];
        await route.fulfill({ json: payload });
      },
      { times: 1 },
    );
    // A real in-tab link preserves Chromium's user activation. A fresh
    // automation navigation may legitimately deny audible autoplay.
    await page.getByRole("link", { name: "The Board", exact: true }).click();
    await video.nth(1).waitFor({ state: "attached" });
    const levels = page.getByRole("slider", { name: "Volume" });
    await page.waitForFunction(() => document.querySelector("video")?.paused === false);
    assert.deepEqual(await playbackState(video.first()), [false, false]);
    await levels.first().focus();
    const playButtons = page.locator('.transport [value="play"]');
    assert.equal(await playButtons.last().getAttribute("aria-description"), "Two blue birds");
    assert.notEqual(await playButtons.first().getAttribute("aria-description"), "Two blue birds");
    await page.keyboard.press("ArrowLeft");
    await page.waitForFunction(() =>
      [...document.querySelectorAll("video")].every((v) => Math.abs(v.volume - 0.74) < 0.001),
    );
    assert.equal(await levels.last().inputValue(), "0.74");

    for (const muted of [true, false]) {
      await page.keyboard.press("m");
      assert.deepEqual(await video.evaluateAll((players) => players.map((v) => v.muted)), [
        muted,
        muted,
      ]);
    }

    await page
      .locator('article[data-kind="image"] h2 a')
      .first()
      .evaluate((link) => link.focus({ preventScroll: true }));
    assert.deepEqual(await video.evaluateAll((players) => players.map((v) => v.paused)), [
      true,
      true,
    ]);
    await levels.first().focus();
    await page.keyboard.press("j");
    assert.equal(await page.locator(":focus").textContent(), "Second player");

    const onlyPlaying = (index) =>
      page.waitForFunction(
        (wanted) =>
          [...document.querySelectorAll("video")].every((v, i) => v.paused === (i !== wanted)),
        index,
      );

    await onlyPlaying(1);
    // Resize without scrolling: selection still filters candidates, but
    // only manual playback may run with less than 60% of the frame visible.
    const secondFrame = page.locator(".player").nth(1);

    const visibleHeight = await secondFrame.evaluate(async (frame) => {
      // Resize cancels keyboard travel. Measure only after the parent card
      // settles, otherwise the synthetic offset includes transient movement.
      const card = frame.closest("article");
      await Promise.all(card.getAnimations().map((animation) => animation.finished));
      frame.style.transform = `translateY(${innerHeight - frame.getBoundingClientRect().top - 100}px)`;
      window.dispatchEvent(new Event("resize"));
      const { top, bottom } = frame.getBoundingClientRect();

      return Math.min(innerHeight, bottom) - Math.max(0, top);
    });

    assert.ok(Math.abs(visibleHeight - 100) < 1, `Visible player height: ${visibleHeight}`);
    await onlyPlaying(-1);
    await video.nth(1).evaluate((player) => {
      player.click();
      window.dispatchEvent(new Event("resize"));
    });
    await onlyPlaying(1);
    await secondFrame.evaluate((frame) => frame.style.removeProperty("transform"));
    await video.nth(1).evaluate((player) => player.click());
    await onlyPlaying(-1);
    await page.route(
      "**/api/feed?*",
      async (route) => {
        const payload = await (await page.request.get(`${root}/api/feed`)).json();
        const player = payload.rows.find((row) => row.id === movie);
        await route.fulfill({
          json: { ...payload, rows: [{ ...player, title: "Appended player" }] },
        });
      },
      { times: 1 },
    );
    // Click without scrolling away from the paused player.
    await page.getByText("Next page", { exact: true }).evaluate((button) => button.click());
    await page.getByRole("link", { name: /^Open Appended player/ }).waitFor();
    await page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    assert.deepEqual(await video.evaluateAll((players) => players.map((v) => v.paused)), [
      true,
      true,
      true,
    ]);
    assert.equal(await levels.last().inputValue(), "0.74");
    await video.nth(1).click();
    await onlyPlaying(1);
    await page.evaluate(() => window.scrollTo(0, 0));
    await onlyPlaying(0);
    await page
      .locator("video")
      .nth(1)
      .evaluate((video) => video.scrollIntoView({ block: "center" }));
    await onlyPlaying(1);
    assert.deepEqual(await playbackState(video.nth(1)), [false, false]);
    await page.goto(`${root}/upload`);
    await page.locator("#pick input").setInputFiles("public/pwa-192.png");
    await page.getByText("1 ready · 1 public").waitFor();
    await context.clearCookies();
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.getByText("Sign in to continue").waitFor();
    assert.equal(await page.locator("#items").count(), 0);
    await page.goto(`${root}/upload?shared=synthetic`);
    await page.getByText("Sign in to continue").waitFor();
    await page.getByRole("button", { name: "Menu", exact: true }).click();

    for (const name of ["Sign in to continue", "Sign in to post"]) {
      const link = await page.getByText(name, { exact: true }).getAttribute("href");
      assert.equal(new URL(link, root).searchParams.get("return"), "/upload?shared=synthetic");
    }

    await page.getByText("Sign in to post").click();
    await page.waitForURL(/shared=synthetic$/);
    await page.getByRole("link", { name: "Back to manual upload", exact: true }).click();
    await page.locator("#draft fieldset:enabled").waitFor({ state: "attached" });
    assert.equal(await page.locator("#items article").count(), 0);
    const seed = (await (await page.request.get(`${root}/api/feed`)).json()).rows[0];

    // One source appears on both pages. Back must find the exact comparison,
    // not the first card with that post ID.
    const sourcePost = {
      ...seed,
      id: "compare",
      kind: "image",
      title: "Harbor lights",
      visibility: "public",
    };

    let removed = false;
    await page.route("**/media/post/compare*", (route) =>
      route.fulfill({ path: "public/pwa-192.png" }),
    );
    await page.route("**/api/meme?*id=compare*", (route) =>
      route.fulfill({ json: { viewer: "sample", admin: 1, rows: [sourcePost] } }),
    );
    await page.route("**/api/duplicates?*", (route) => {
      const after = new URL(route.request().url()).searchParams.get("cursor");

      const rows = Array.from({ length: after ? (removed ? 1 : 2) : 21 }, (_, i) => {
        const n = i + (after ? 20 : 0);

        const peer = {
          ...sourcePost,
          id: `compare${n}`,
          title: `Evening sky ${n}`,
          author: "other",
          name: "Other",
          visibility: "hidden",
        };

        return {
          id: `compare/compare${n}`,
          caption_match: n % 2 ? 0 : 1,
          previews: JSON.stringify([sourcePost, peer]),
        };
      });

      return route.fulfill({ json: { viewer: "sample", admin: 1, rows } });
    });
    await page.route(
      "**/api/remove",
      (route) => {
        assert.match(route.request().postData(), /compare21/);
        removed = true;

        return route.fulfill({ json: { id: "compare21", processing: false } });
      },
      { times: 1 },
    );
    await page.goto(`${root}/admin?tab=duplicates`);
    const pairs = page.locator(".comparison");
    const firstPair = pairs.first();
    await firstPair.getByText("Indexed captions match").waitFor();
    await firstPair.getByRole("img", { name: "Signed-in only" }).waitFor();
    const columns = firstPair.locator("article");
    await page.setViewportSize(viewport);
    assert.ok((await columns.last().boundingBox()).x > (await columns.first().boundingBox()).x);

    if (output) await page.screenshot({ path: join(output, "comparison.png") });
    await page.setViewportSize({ width: 375, height: 812 });
    assert.ok((await columns.last().boundingBox()).y > (await columns.first().boundingBox()).y);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

    if (output) await page.screenshot({ path: join(output, "comparison-mobile.png") });
    await page.setViewportSize(viewport);
    await page.getByText("Next page", { exact: true }).click();
    const lastPair = pairs.nth(21);
    await lastPair.getByText("Caption comparison unavailable").waitFor();
    await lastPair.locator("h3 a").first().click();
    await page.getByText("Back to duplicate suggestions").waitFor();
    await page.goBack();
    await lastPair.locator("h3 a:focus").waitFor();
    await lastPair.locator("article").last().locator(".overflow").click();
    await lastPair.getByText("Remove permanently", { exact: true }).last().click();
    await page.locator("dialog[data-confirmation] [value=no]:focus").waitFor();
    await page.getByRole("dialog").getByText("Evening sky 21").waitFor();
    await page.locator('dialog [value="yes"]').click();
    await page.getByText("Post removed.").waitFor();
    assert.equal(await pairs.count(), 21);
    await pairs.last().getByText("Evening sky 20", { exact: true }).waitFor();
    await pairs.last().locator("h3 a:focus").waitFor();
    let changed = false;
    await page.route("**/api/safety?*", async (route) => {
      const params = new URL(route.request().url()).searchParams;
      const after = params.get("cursor");

      const rows = Array.from({ length: after ? 2 : 21 }, (_, i) => {
        const n = i + (after ? 20 : 0);

        return {
          ...seed,
          id: `example${n}`,
          author: "sample",
          kind: "image",
          title: changed && n === 21 ? "Changed on page two" : `Review ${n}`,
        };
      });

      await route.fulfill({ json: { viewer: "sample", admin: 1, rows } });
    });
    await page.goto(`${root}/admin?tab=safety`);
    await page.getByText("Next page", { exact: true }).click();
    await page.getByText("Review 21", { exact: true }).waitFor();
    const tail = page.locator('article[data-post="example21"]');
    const mounted = await tail.elementHandle();
    await page.route(
      "**/api/meme?id=example21",
      (route) =>
        route.fulfill({
          json: {
            viewer: "sample",
            admin: 1,
            rows: [
              {
                ...seed,
                id: "example21",
                author: "sample",
                kind: "image",
                title: "Fresh title",
                tags: "fresh",
              },
            ],
          },
        }),
      { times: 1 },
    );
    await tail.locator('[value="edit"]').evaluate((button) => button.click());
    await tail.getByText("Fresh title", { exact: true }).waitFor();
    assert.equal(await tail.getByLabel("Title", { exact: true }).inputValue(), "Fresh title");
    await page.keyboard.press("Escape");
    await tail.locator("dialog").waitFor({ state: "detached" });
    await tail.getByRole("link", { name: /^Open Fresh title by Example/ }).waitFor();
    assert.equal(await mounted.evaluate((card) => card.isConnected), true);
    assert.equal(await page.locator("article[data-post]").count(), 22);
    changed = true;
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.getByText("Changed on page two").waitFor();
    assert.equal(await page.locator("article[data-post]").count(), 22);
    await page.goto(`${root}/about`);
    await page.goBack();
    await page.getByText("Changed on page two").waitFor();
    await page.goto(`${root}/about`);
    const stalled = Promise.withResolvers();
    await page.route(
      /\/api\/safety\?.*cursor=example19$/,
      async (route) => {
        await stalled.promise;
        await route.abort().catch(() => {});
      },
      { times: 1 },
    );
    const waiting = page.waitForRequest(/\/api\/safety\?.*cursor=example19$/);
    await page.goBack();
    await waiting;
    await page.keyboard.press("Escape");

    try {
      await page.getByText("Next page", { exact: true }).waitFor({ timeout: 2000 });
      assert.equal(await page.locator("article[data-post]").count(), 20);
    } finally {
      stalled.resolve();
    }

    for (const tab of ["indexing", "failures"]) {
      await page.goto(`${root}/admin?tab=${tab}`);
      await page.getByRole("heading", { name: "Indexing failures" }).waitFor();
    }

    // Keep both real role changes on the second page of a synthetic roster.
    const roster = "**/api/users?*";
    await page.route(roster, async (route) => {
      const request = new URL(route.request().url());
      const response = await page.request.get(`${root}/api/users`);

      if (!response.ok()) return route.fulfill({ response });
      const payload = await response.json();

      if (!request.searchParams.get("cursor")) {
        const rows = Array.from({ length: 20 }, (_, i) => ({
          id: `row-${i}`,
          name: i < 2 ? "Same name" : `Member ${i}`,
          admin: 0,
        }));

        payload.rows = [...rows, payload.rows[0]];
      }

      await route.fulfill({ json: payload });
    });
    await page.goto(`${root}/admin/users`);
    const namesakes = page.locator(".member").filter({ hasText: "Same name" });
    await namesakes.nth(1).waitFor();

    for (const i of [0, 1]) {
      const row = namesakes.nth(i);
      await row.getByText(`row-${i}`, { exact: true }).waitFor();
      await row.getByRole("button", { name: new RegExp(`ID: row-${i}`) }).click();
      await page.getByRole("dialog", { name: new RegExp(`ID: row-${i}`) }).waitFor();
      await page.keyboard.press("Escape");
    }

    await page.getByText("More users").click();
    const ownRole = page.locator(".member").filter({ hasText: "(you)" });
    await ownRole.getByText("Remove admin").click();
    await page.locator("dialog h2").filter({ hasText: "(you)" }).waitFor();
    await page.locator('dialog [value="yes"]').click();
    await ownRole.getByText(/At least one admin must remain/).waitFor();
    await page.locator(".member").filter({ hasText: "Other" }).getByText("Make admin").click();
    await page.locator('dialog [value="yes"]').click();
    await page.waitForFunction(
      () => document.querySelectorAll('.member [value="demote"]').length === 2,
    );

    assert.equal(await page.locator(".member").count(), 22);
    await page.unroute(roster);

    if (output) await page.screenshot({ path: join(output, "roles.png") });
    await context.clearCookies();
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.getByText("Page unavailable.").waitFor();
    assert.equal(await page.locator("#app form").count(), 0);
    await page.goto(`${root}/search?q=second`);
    const reported = page.locator('article[data-post="second"]');
    await page.setViewportSize({ width: 427, height: 850 });
    await reported.getByRole("button", { name: "Post actions" }).click();
    await reported.getByRole("link", { name: /^Report / }).click();
    await reported.locator("[data-report][open]").waitFor();
    assert.equal(page.url(), `${root}/search?q=second`);
    assert.equal(
      await reported.locator("[data-report] summary").getAttribute("aria-keyshortcuts"),
      "r",
    );
    await reported.getByLabel("Reason").selectOption("harassment");
    const reportDetails = reported.getByLabel("Details (optional)");
    await reportDetails.fill("Synthetic report");
    await page.setViewportSize({ width: 427, height: 550 });
    await reported.locator(".commands:popover-open").waitFor();
    const reportInput = await reportDetails.elementHandle();
    await page.setViewportSize({ width: 844, height: 390 });
    await page.waitForFunction(() => {
      const menu = document.querySelector(".commands:popover-open");
      const action = menu?.querySelector("[value=report]");

      return (
        action &&
        action.getBoundingClientRect().bottom <=
          Math.min(innerHeight, menu.getBoundingClientRect().bottom) &&
        menu.querySelector("summary").getBoundingClientRect().top >= 0
      );
    });
    await page.setViewportSize(viewport);
    await reported.locator(".commands:popover-open input:focus").waitFor();
    await page.setViewportSize({ width: 427, height: 850 });
    await reported.locator(".commands:popover-open input:focus").waitFor();
    await reported.locator(".commands:popover-open").waitFor();
    await page.waitForFunction(() => {
      const menu = document.querySelector(".commands:popover-open");
      const trigger = menu?.previousElementSibling;

      return (
        trigger &&
        Math.abs(menu.getBoundingClientRect().right - trigger.getBoundingClientRect().right) < 1
      );
    });
    const menuBox = await reported.locator(".commands").boundingBox();
    const triggerBox = await reported.locator(".overflow").boundingBox();
    assert.ok(Math.abs(menuBox.x + menuBox.width - triggerBox.x - triggerBox.width) < 1);
    assert.equal(await reportInput.evaluate((input) => input.isConnected), true);
    assert.equal(await reportDetails.inputValue(), "Synthetic report");
    await page.route("**/api/report", (r) => r.fulfill({ status: 503 }), { times: 1 });
    await reportDetails.press("Enter");
    await reported.getByText("Couldn’t send the report. Try again.").waitFor();
    assert.equal(await reportDetails.inputValue(), "Synthetic report");
    await reportDetails.press("Enter");
    await reported.getByText("Report submitted").waitFor();
    await reported.locator(".overflow:focus").waitFor();
    await page.reload();
    await reported.getByText("Report submitted").waitFor();
    await reported.locator(".overflow").focus();
    await page.keyboard.press("r");
    assert.equal(await reported.locator("[data-report]").count(), 0);
    await reported.locator(".overflow").click();
    await reported.getByRole("button", { name: "Remove permanently" }).waitFor();
    await page.keyboard.press("Escape");
    await page.setViewportSize(viewport);
    assert.equal(page.url(), `${root}/search?q=second`);
    await page.goto(`${root}/admin`);
    await page.getByText(/Synthetic report/).waitFor();
    const reportRows = page.locator(".review-report");
    await reportRows.first().getByText("Plain base").waitFor();
    await reportRows.nth(1).getByText("A second example").waitFor();
    assert.match(await reportRows.nth(1).textContent(), /Reported by Example/);
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll(".review-report img")].filter((img) => img.naturalWidth)
          .length === 2,
    );

    if (output) await page.screenshot({ path: join(output, "reports.png") });
    await page.locator('[value="report-hide"]').click();
    await page.getByRole("dialog", { name: /A second example/ }).waitFor();
    await page.locator('dialog [value="yes"]').click();
    await page.getByText("Post hidden. Report resolved.", { exact: true }).waitFor();
    await page.getByText(/Synthetic template report/).waitFor();
    await page.locator('[value="dismiss"]').click();
    await page.getByText(/Synthetic template report/).waitFor({ state: "hidden" });
    assert.equal(await page.locator('[value="dismiss"]').count(), 0);
    const hidden = await (await page.request.get(`${root}/api/meme?id=second`)).json();
    assert.equal(hidden.rows[0].visibility, "hidden");
    await page.goto(`${root}/admin/users`);
    await ownRole.getByText("Remove admin").click();
    await page.locator('dialog [value="yes"]').click();
    await page.getByText("Page unavailable.").waitFor();
    assert.equal(await page.locator(".member").count(), 0);
    assert.equal((await page.request.get(`${root}/api/users`)).status(), 404);
    await page.getByRole("link", { name: "Browse latest memes" }).click();
    await page.getByRole("heading", { name: "Latest memes" }).waitFor();
    // Resolution restores Report. A member without other commands gets a
    // focused receipt instead of an empty overflow menu, even after reload.
    await page.goto(`${root}/meme/second`);
    await reported.locator(".overflow").click();
    await reported.locator("[data-report] summary").click();
    await reported.getByRole("button", { name: "Submit report" }).click();
    await reported.locator(".report-receipt:focus").waitFor();
    assert.equal(await reported.locator(".overflow").count(), 0);
    await page.reload();
    await reported.getByText("Report submitted").waitFor();
    await page.keyboard.press("r");
    assert.equal(await reported.locator(".overflow, [data-report]").count(), 0);
    // The island must handle non-bubbling invalid events,
    // then clear its error on the next valid edit without a server write.
    await page.goto(`${root}/settings`);
    const displayName = page.locator("#display-name");
    await page.setViewportSize({ width: 360, height: 720 });
    await menu.press("Enter");
    await page.keyboard.press("Tab");
    await page.locator("#menu button").focus();
    await page.keyboard.press("Tab");
    await page.locator(".account-id:focus").waitFor();
    assert.ok(await page.locator("#menu").isHidden());
    await page.setViewportSize({ width: 500, height: 600 });
    await displayName.fill("Coffee Break with Alex Parker");
    await page.setViewportSize({ width: 320, height: 600 });
    await page.locator(".name-preview:not([hidden]) strong").waitFor();
    await page.setViewportSize(viewport);
    await page.locator(".name-preview").waitFor({ state: "hidden" });
    await displayName.fill("   ");
    await page.locator('.account-settings [value="rename"]').click();
    await page.locator('#name-hint [role="alert"]').waitFor();
    assert.equal(await displayName.getAttribute("aria-invalid"), "true");
    assert.ok(await displayName.evaluate((field) => field === document.activeElement));
    await displayName.fill(" ");
    assert.equal(await displayName.getAttribute("aria-invalid"), "true");
    await displayName.fill("Sample");
    assert.equal(await displayName.getAttribute("aria-invalid"), "false");
    assert.equal(await page.locator("#name-hint small").textContent(), "6 / 80");
    await displayName.fill("W".repeat(80));
    await page.locator(".name-preview:not([hidden]) strong").waitFor();
    assert.equal(await page.locator(".name-preview strong").textContent(), "W".repeat(80));
    await displayName.fill("Example 🚲");
    assert.equal(await page.locator("#name-hint small").textContent(), "10 / 80");
    await page.route("**/api/rename", (r) => r.fulfill({ status: 503 }), { times: 1 });
    await displayName.press("Enter");
    await page.locator("#name-hint output:not([hidden])").waitFor();
    assert.equal(await displayName.inputValue(), "Example 🚲");
    await page.locator("#display-name:focus").waitFor();
    await displayName.fill("Example Updated");
    assert.ok(await page.locator("#name-hint output").isHidden());
    await displayName.press("Enter");
    await page.locator(".account-id strong").filter({ hasText: "Example Updated" }).waitFor();
    await page.locator("#display-name:focus").waitFor();
    assert.equal(await displayName.evaluate((field) => field.defaultValue), "Example Updated");
    assert.ok(await page.locator("#name-hint [data-dirty]").isHidden());
    // Sign-out bypasses the normal Worker mutation router but still uses
    // the same browser multipart binding. Check the real form, not a direct POST.
    await page.getByRole("button", { name: "Menu", exact: true }).click();
    await page.getByRole("button", { name: "Sign out", exact: true }).click();
    await page.locator('#menu a[href="/login"]').waitFor({ state: "attached" });
    assert.equal(page.url(), `${root}/`);
    await page.getByRole("button", { name: "Menu", exact: true }).click();
    await page.getByRole("link", { name: "Sign in to post" }).waitFor();
    assert.deepEqual(errors, []);
    await context.close();

    if (output) await page.video().saveAs(join(output, "review.webm"));
    console.log(
      "Guest, keyboard, crop, edit, undo, search, draft reload, batch, phone receipt and creator passed.",
    );
  } finally {
    await browser.close();
  }
} finally {
  server.kill();
}
