import { DurableObject } from "cloudflare:workers";

import module from "./server/worker.wasm";
import { bridge } from "./web/bridge.mjs";

function route(request) {
  return JSON.parse(bridge(module)("codec", request.method, new URL(request.url).pathname));
}

// Private service binding only. Only the container receives the media stream.
export default {
  fetch(request, env) {
    const plan = route(request);

    if (!plan.name) return new Response(null, { status: plan });

    return env.CODEC.getByName(plan.name).fetch(request);
  },
};

export class BloodCodec extends DurableObject {
  starting;

  async fetch(request) {
    const container = this.ctx.container;

    try {
      const plan = route(request);

      if (!plan.name) return new Response(null, { status: plan });
      this.starting ??= this.ready(container, plan).finally(() => {
        this.starting = undefined;
      });
      const port = await this.starting;

      return await port.fetch(plan.target, {
        method: plan.method,
        headers: { "Content-Type": request.headers.get("Content-Type") ?? "" },
        body: request.body,
      });
    } catch {
      return new Response(null, { status: 503 });
    }
  }

  async ready(container, plan) {
    if (!container.running)
      container.start({
        image: container.images.codec,
        ...plan.start,
      });
    await container.setInactivityTimeout(plan.idle);
    const port = container.getTcpPort(plan.port);
    const deadline = Date.now() + plan.startup;

    while (Date.now() < deadline) {
      try {
        const response = await port.fetch(plan.probe, {
          signal: AbortSignal.timeout(plan.timeout),
        });

        await response.body?.cancel();

        if (response.ok) return port;
      } catch {
        // Retry only readiness while the image starts, never a streamed upload.
      }

      await scheduler.wait(plan.delay);
    }

    throw Error("Codec startup timed out");
  }
}
