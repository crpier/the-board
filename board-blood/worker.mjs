import { google, identity, logout } from "./auth.mjs";
import { handle } from "./http.mjs";
import { maintain } from "./jobs.mjs";
import module from "./server/worker.wasm";
import { bridge } from "./web/bridge.mjs";

export default {
  async scheduled(_event, env) {
    await maintain(env, bridge(module));
  },
  async queue(batch, env) {
    for (const message of batch.messages) {
      if (message.body === "upload") await maintain(env, bridge(module), Date.now, "upload");
    }
  },
  async fetch(request, env, context) {
    const url = new URL(request.url);
    const board = bridge(module);

    const operation = board(
      "worker",
      request.method,
      url.pathname,
      request.headers.get("Origin") === url.origin,
    );

    if (operation.startsWith("{")) {
      const { message, ...init } = JSON.parse(operation);

      return new Response(message, init);
    }

    if (operation === "google") return google(request, env, board);

    if (operation === "logout") return logout(request, env.DB, board);

    if (operation === "preview") return handle(request, env, board, null);

    if (operation !== "board") return new Response(null, { status: Number(operation) });

    const user = await identity(request, env.DB, board);

    return handle(request, env, board, user, context);
  },
};
