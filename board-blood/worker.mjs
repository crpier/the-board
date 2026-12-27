import { authenticate } from "./auth.mjs";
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
    const board = bridge(module);
    const user = await authenticate(request, env, board);

    return user instanceof Response ? user : handle(request, env, board, user, context);
  },
};
