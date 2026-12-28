import { bindD1, r2Response } from "./platform/cloudflare.mjs";
import boundary from "./server/boundary.json" with { type: "json" };

export function statement(db, board, action, values) {
  const { Prepared, Rejected } = board.message("statement", {
    action,
    q: values.q ?? "",
    tags: values.tags ?? "",
    ai_tags: values.ai_tags ?? "",
  });

  if (Rejected) throw Error(Rejected.reason);
  const { plan } = Prepared;

  return bindD1(db, plan, { ...values, ...plan, boundary });
}

export async function handle(request, env, board, user, context) {
  const { pathname, searchParams, origin } = new URL(request.url);
  const viewer = user?.viewer || "";

  const bind = ({ statement, bindings }) =>
    bindD1(env.DB, statement, { ...bindings, viewer, boundary, now: Date.now() });

  let command = board.message("http", {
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
  });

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

          if (text.length >= fields || characters < 0) return "oversized";
          text.push({ key, value });
        }
      }

      file = form.get("file");

      return {
        form: { files, named: file instanceof File, uuid: crypto.randomUUID(), fields: text },
      };
    },
    first: async ({ query }) => ({
      first: { rowJson: JSON.stringify((await bind(query).first()) ?? null), now: Date.now() },
    }),
    run: async ({ query }) => ({ run: { changes: (await bind(query).run()).meta.changes } }),
    inspect: async () => {
      const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());

      return {
        inspect: {
          mime: file.type,
          size: file.size,
          prefix: bytes.toHex(),
          key: crypto.randomUUID(),
        },
      };
    },
    classify: async () => ({
      classify: { mime: board.still(new Uint8Array(await file.arrayBuffer())) },
    }),
    hash: async () => ({ hash: { digest: await digestHex(file.stream()) } }),
    verify: async ({ key, size }) => {
      const object = await env.MEDIA.get(key);

      if (!object || (size !== null && object.size !== size)) {
        await object?.body?.cancel?.();

        return { verify: { digest: "" } };
      }

      return { verify: { digest: await digestHex(object.body) } };
    },
    store: async ({ key, options }) => {
      await env.MEDIA.put(key, file.stream(), options);

      return "stored";
    },
    delete: async ({ key }) => {
      await env.MEDIA.delete(key);

      return "deleted";
    },
    fetch: async ({ key, read }) => {
      const object = await env.MEDIA.get(key, read.partial ? { range: request.headers } : {});

      return r2Response(object ?? {}, () => {
        const metadata = object && {
          size: object.size,
          range: object.range,
          mime: object.httpMetadata?.contentType,
        };

        return board.message("storage-delivery", { read, object: metadata ?? null });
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

      const view = opening ? board.page(JSON.stringify({ ...payload, rows })) : undefined;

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
    let result;

    try {
      result = await effects[effect](step);
    } catch (error) {
      if (!step.failure) throw error;

      return new Response(step.failure.body, step.failure);
    }

    command = board.message("http-event", { next: step.next, result });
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
