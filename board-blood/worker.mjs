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

    const plan = board.plan(
      "entry",
      request.method,
      url.pathname,
      request.headers.get("Origin") === url.origin,
    );

    if (plan.status) return new Response(plan.message, plan);

    if (plan.effect === "google") return google(request, env, board);

    if (plan.effect === "logout") return logout(request, env.DB, board);
    const user = plan.identity ? await identity(request, env.DB, board) : null;

    return handle(request, env, board, user, context);
  },
};
