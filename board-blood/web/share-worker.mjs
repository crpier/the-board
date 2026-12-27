import { bridge } from "./bridge.mjs";
import { receive } from "./storage.mjs";

async function save(request) {
  let board;

  try {
    board = bridge(await WebAssembly.compileStreaming(fetch("/creator.wasm")));
    const mime = request.headers.get("content-type") ?? "";
    const raw = board("share-policy", mime, String(Boolean(request.body)));

    if (!raw.startsWith("{")) throw Error(raw);
    const policy = JSON.parse(raw);
    let bytes = 0;

    const stream = request.body.pipeThrough(
      new TransformStream({
        transform(chunk, controller) {
          bytes += chunk.byteLength;

          if (bytes > policy.limit) throw Error(policy.overflow);
          controller.enqueue(chunk);
        },
      }),
    );

    const form = await new Response(stream, { headers: { "Content-Type": mime } }).formData();
    const files = form.getAll(policy.field);

    if (!files.every((file) => file instanceof File)) throw Error(policy.invalid);
    const destination = await receive(files, board);

    return new Response(null, {
      status: 303,
      headers: { Location: destination, "Cache-Control": "no-store" },
    });
  } catch (error) {
    return new Response(
      board
        ? board("share-failure", error.message)
        : "Share receiver unavailable. Open The Board and share again. No files were published.",
      {
        status: 400,
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        },
      },
    );
  }
}

globalThis.addEventListener("activate", (event) => event.waitUntil(globalThis.clients.claim()));

globalThis.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);

  if (
    event.request.method === "POST" &&
    url.origin === globalThis.location.origin &&
    url.pathname === "/share-target"
  )
    event.respondWith(save(event.request));
});
