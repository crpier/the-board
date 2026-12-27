import { DurableObject } from "cloudflare:workers";

// Private service binding only. Only the container receives the media stream.
export default {
  fetch(request, env) {
    const { pathname } = new URL(request.url);

    if (
      request.method !== "POST" ||
      !["/optimize", "/fingerprint", "/gif-frames"].includes(pathname)
    )
      return new Response(null, { status: 404 });

    return env.CODEC.getByName("media").fetch(request);
  },
};

export class BloodCodec extends DurableObject {
  starting;

  async fetch(request) {
    const container = this.ctx.container;

    try {
      this.starting ??= this.ready(container).finally(() => {
        this.starting = undefined;
      });
      const port = await this.starting;

      return await port.fetch(`http://codec${new URL(request.url).pathname}`, {
        method: "POST",
        headers: { "Content-Type": request.headers.get("Content-Type") ?? "" },
        body: request.body,
      });
    } catch {
      return new Response(null, { status: 503 });
    }
  }

  async ready(container) {
    if (!container.running)
      container.start({
        image: container.images.codec,
        instance: "standard-2",
        enableInternet: false,
      });
    await container.setInactivityTimeout(30000);
    const port = container.getTcpPort(8080);
    const deadline = Date.now() + 45000;

    while (Date.now() < deadline) {
      try {
        const response = await port.fetch("http://codec/health", {
          signal: AbortSignal.timeout(1000),
        });

        await response.body?.cancel();

        if (response.ok) return port;
      } catch {
        // Retry only readiness while the image starts, never a streamed upload.
      }

      await scheduler.wait(250);
    }

    throw Error("Codec startup timed out");
  }
}
