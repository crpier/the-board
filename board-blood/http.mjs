import { bindD1, r2Response } from "./platform/cloudflare.mjs";
import boundary from "./server/boundary.json" with { type: "json" };

const respond = (response) => new Response(response.body, response);

export function statement(db, board, action, values) {
  const raw = board("statement", action, values.q ?? "", values.tags ?? "", values.ai_tags ?? "");

  if (!raw.startsWith("{")) throw Error(raw);

  return bind(db, JSON.parse(raw), values);
}

function bind(db, { sql, slots, ...plan }, values) {
  const bindings = { submission: null, ...values, ...plan, boundary };

  if (plan.action === "template") bindings.digest ??= null;

  return bindD1(db, { sql, slots }, bindings);
}

export async function handle(request, env, board, user, context) {
  const { pathname, searchParams, origin } = new URL(request.url);
  const viewer = user?.viewer || "";
  const admin = user?.admin || 0;

  const first = ({ statement, bindings }) =>
    bindD1(env.DB, statement, { ...bindings, viewer }).first();

  const route = board.plan(
    "http",
    JSON.stringify({
      method: request.method,
      path: pathname,
      viewer,
      admin,
      origin,
      legacy: env.LEGACY_SHARE_ORIGIN ?? "",
      app: URL.parse(env.APP_ORIGIN ?? "")?.origin ?? "",
      optimized: Boolean(env.OPTIMIZER),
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

  if (route.reply) return respond(route.reply.response);

  if (route.media) {
    const { lookup, access } = route.media;
    const row = await first(lookup);
    const step = board.plan("media-read", JSON.stringify(access), JSON.stringify(row ?? null));

    if (step.reply) return respond(step.reply.response);

    const { key, read } = step.fetch;
    const object = await env.MEDIA.get(key, read.partial ? { range: request.headers } : {});

    return r2Response(object ?? {}, () => {
      const metadata = object && {
        size: object.size,
        range: object.range,
        mime: object.httpMetadata?.contentType,
      };

      return board.plan("storage-delivery", JSON.stringify(read), JSON.stringify(metadata ?? null));
    });
  }

  if (route.preview) {
    const { lookup, page, response } = route.preview;

    const [row, html] = await Promise.all([
      lookup ? first(lookup) : null,
      page.shell ? env.ASSETS.fetch(new URL(page.shell, request.url).href) : null,
    ]);

    const meta = board("unfurl", JSON.stringify(page), JSON.stringify(row ?? null));
    const body = html ? (await html.text()).replace("<title>The Board</title>", () => meta) : meta;

    return new Response(body, response);
  }

  if (route.read) {
    const { response, payload, params, group } = route.read;

    const statements = route.read.statements.map((plan) =>
      bind(env.DB, plan, { ...params, viewer, now: Date.now() }),
    );

    const [posts, creators] =
      statements.length > 1 ? await env.DB.batch(statements) : [await statements[0]?.all()];

    const people = group
      ? board.plan("search-people", JSON.stringify(creators.results))
      : creators?.results;

    return Response.json({ ...payload, rows: posts?.results ?? [], people }, response);
  }

  const { plan, invalid } = route.write;
  let form;

  try {
    form = await request.formData();
  } catch {
    return respond(invalid);
  }

  const fields = [];
  let characters = 0;
  let files = 0;

  for (const [key, value] of form) {
    if (value instanceof File) {
      files++;
      continue;
    }

    characters += key.length + value.length;
    fields.push(key, value);

    if (fields.length > 2 * plan.fields || characters > plan.characters) return respond(invalid);
  }

  const file = form.get("file");

  let command = board.plan(
    "prepare-write",
    JSON.stringify(plan),
    viewer,
    files,
    file instanceof File,
    crypto.randomUUID(),
    ...fields,
  );

  const sql = ({ statement, flow, bindings }) =>
    bind(env.DB, statement, { ...flow.data, ...bindings, viewer, now: Date.now() });

  async function store({ flow: data }) {
    try {
      await env.MEDIA.put(data.key, file.stream(), {
        sha256: data.digest,
        httpMetadata: { contentType: data.mime },
      });
      const saved = await env.MEDIA.get(data.key);

      const verify = (digest) =>
        board("stored-bytes", data.digest, file.size, saved?.size ?? "", digest);

      let state = verify("");

      if (state === "hash") state = verify(await digestHex(saved.body));
      else await saved?.body?.cancel?.();

      if (state !== "verified") {
        await env.MEDIA.delete(data.key);
      }

      return [state];
    } catch {
      // The retirement record covers abandoned bytes. Never set this header
      // after attempting the SQL write: its outcome could be unknown.
      return ["failed"];
    }
  }

  const effects = {
    first: async (step) => [JSON.stringify((await sql(step).first()) ?? null), Date.now()],
    run: async (step) => [(await sql(step).run()).meta.changes],
    inspect: async () => {
      const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());

      return [file.type, file.size, bytes.toHex(), crypto.randomUUID(), crypto.randomUUID()];
    },
    hash: async ({ flow }) => {
      if (flow.still && board.still(new Uint8Array(await file.arrayBuffer())) !== file.type)
        return [""];

      return [await digestHex(file.stream())];
    },
    verify: async ({ flow }) => {
      const object = await env.MEDIA.get(flow.ticket.key);

      return [object ? await digestHex(object.body) : "", crypto.randomUUID()];
    },
    store,
    delete: async ({ flow }) => {
      await env.MEDIA.delete(flow.key);

      return ["ok"];
    },
  };

  while (command.effect) {
    const facts = await effects[command.effect](command);
    command = board.plan("write-event", JSON.stringify(command.flow), ...facts);
  }

  if (command.wake && env.OPTIMIZER && env.UPLOADS)
    context.waitUntil(env.UPLOADS.send(command.wake));

  return new Response(command.body, command);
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
