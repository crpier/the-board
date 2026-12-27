import { bindD1, r2Response } from "./platform/cloudflare.mjs";
import boundary from "./server/boundary.json" with { type: "json" };

export function statement(db, board, action, values) {
  const raw = board("statement", action, values.q ?? "", values.tags ?? "", values.ai_tags ?? "");

  if (!raw.startsWith("{")) throw Error(raw);

  const plan = JSON.parse(raw);

  return bindD1(db, plan, { ...values, ...plan, boundary });
}

export async function handle(request, env, board, user, context) {
  const { pathname, searchParams, origin } = new URL(request.url);
  const viewer = user?.viewer || "";

  const bind = ({ statement, bindings }) =>
    bindD1(env.DB, statement, { ...bindings, viewer, boundary, now: Date.now() });

  let command = board.plan(
    "http",
    JSON.stringify({
      method: request.method,
      path: pathname,
      viewer,
      admin: user?.admin || 0,
      origin,
      legacy: env.LEGACY_SHARE_ORIGIN ?? "",
      app: URL.parse(env.APP_ORIGIN ?? "")?.origin ?? "",
      optimized: Boolean(env.OPTIMIZER),
      opening: request.headers.get("X-Board-View") === "feed-v1",
      length: request.headers.get("Content-Length") ?? "",
      versions: searchParams.getAll("v"),
      range: request.headers.get("Range") ?? "",
      scope: env.DRAFT_SCOPE,
      params: {
        q: searchParams.get("q") ?? "",
        format: searchParams.get("type") ?? "",
        cursor: searchParams.get("cursor") ?? "",
        id: searchParams.get("id") ?? "",
      },
    }),
  );

  let file;

  const effects = {
    form: async ({ fields, characters }) => {
      const form = await request.formData();
      const text = [];
      let files = 0;

      for (const [key, value] of form) {
        if (value instanceof File) files++;
        else {
          characters -= key.length + value.length;

          if (text.length >= 2 * fields || characters < 0) return [null];
          text.push(key, value);
        }
      }

      file = form.get("file");

      return [files, file instanceof File, crypto.randomUUID(), ...text];
    },
    first: async ({ query }) => [JSON.stringify((await bind(query).first()) ?? null), Date.now()],
    run: async ({ query }) => [(await bind(query).run()).meta.changes],
    inspect: async () => {
      const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());

      return [file.type, file.size, bytes.toHex(), crypto.randomUUID()];
    },
    classify: async () => [board.still(new Uint8Array(await file.arrayBuffer()))],
    hash: async () => [await digestHex(file.stream())],
    verify: async ({ key, size }) => {
      const object = await env.MEDIA.get(key);

      if (!object || (size !== null && object.size !== size)) {
        await object?.body?.cancel?.();

        return [""];
      }

      return [await digestHex(object.body)];
    },
    store: async ({ key, options }) => {
      await env.MEDIA.put(key, file.stream(), options);

      return [null];
    },
    delete: async ({ key }) => {
      await env.MEDIA.delete(key);

      return [null];
    },
    fetch: async ({ key, read }) => {
      const object = await env.MEDIA.get(key, read.partial ? { range: request.headers } : {});

      return r2Response(object ?? {}, () => {
        const metadata = object && {
          size: object.size,
          range: object.range,
          mime: object.httpMetadata?.contentType,
        };

        return board.plan(
          "storage-delivery",
          JSON.stringify(read),
          JSON.stringify(metadata ?? null),
        );
      });
    },
    preview: async ({ lookup, page, response }) => {
      const [row, html] = await Promise.all([
        lookup ? bind(lookup).first() : null,
        page.shell ? env.ASSETS.fetch(new URL(page.shell, request.url).href) : null,
      ]);

      const meta = board("unfurl", JSON.stringify(page), JSON.stringify(row ?? null));

      const body = html
        ? (await html.text()).replace("<title>The Board</title>", () => meta)
        : meta;

      return new Response(body, response);
    },
    read: async ({ statements, payload, response, group, opening }) => {
      const batch = statements.map(bind);

      const [posts, creators] =
        batch.length > 1 ? await env.DB.batch(batch) : [await batch[0]?.all()];

      const people = group
        ? board.plan("search-people", JSON.stringify(creators.results))
        : creators?.results;

      const rows = posts?.results ?? [];

      const view = opening
        ? board("opening", viewer, payload.admin, JSON.stringify(rows))
        : undefined;

      return Response.json({ ...payload, rows, people, view }, response);
    },
    reply: ({ response }) => {
      if (response.wake && env.OPTIMIZER && env.UPLOADS)
        context.waitUntil(env.UPLOADS.send(response.wake));

      return new Response(response.body, response);
    },
  };

  for (;;) {
    const [[effect, step]] = Object.entries(command);

    if (!step.next) return effects[effect](step);
    let facts;

    try {
      facts = await effects[effect](step);
    } catch (error) {
      if (!step.failure) throw error;

      return new Response(step.failure.body, step.failure);
    }

    command = board.plan("http-event", JSON.stringify(step.next), ...facts);
  }
}

async function digestHex(body) {
  let digest;

  if (globalThis.crypto.DigestStream) {
    const stream = new globalThis.crypto.DigestStream("SHA-256");
    await body.pipeTo(stream);
    digest = await stream.digest;
  } else digest = await crypto.subtle.digest("SHA-256", await new Response(body).arrayBuffer());

  return new Uint8Array(digest).toHex();
}
