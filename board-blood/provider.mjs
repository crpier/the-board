// Private service-binding entry point only. Supply the credential here,
// separately from the browser-facing Worker and its media bindings.
import { forwardModel } from "./provider-fetch.mjs";
import module from "./server/worker.wasm";
import { bridge } from "./web/bridge.mjs";

export default {
  fetch(request, env) {
    return forwardModel(request, env, bridge(module), fetch);
  },
};
