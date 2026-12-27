import { bindD1, r2Response } from "./platform/cloudflare.mjs";
import boundary from "./server/boundary.json" with { type: "json" };

const fail = (status) => new Response(null, { status });

const json = (data) => Response.json(data, { headers: { "Cache-Control": "private, no-store" } });

class SearchError extends Error {}

export function statement(db, board, action, values) {
  const raw = board("statement", action, values.q ?? "", values.tags ?? "", values.ai_tags ?? "");

  if (!raw.startsWith("{")) throw new SearchError(raw);
  const { sql, slots, ...plan } = JSON.parse(raw);
  const bindings = { submission: null, ...values, ...plan, boundary };

  if (plan.action === "template") bindings.digest ??= null;

  return bindD1(db, { sql, slots }, bindings);
}

async function media(request, env, query, board, resource) {
  let key;
  const versions = new URL(request.url).searchParams.getAll("v");

  try {
    key = decodeURIComponent(resource.key);
  } catch {
    return fail(400);
  }

  const row = await query(resource.operation, { key, id: key }).first();

  const requested = request.headers.get("Range") ?? "";

  const read = board(
    "media-read",
    request.method,
    Boolean(row),
    resource.versioned,
    versions.length === 1 ? versions[0] : "",
    row?.revision ?? "",
    requested,
  );

  if (read === "missing") return fail(404);
  const range = read === "range" ? requested : "";

  const object = await env.MEDIA.get(row.media_key, range ? { range: request.headers } : {});

  if (!object) return fail(404);

  return r2Response(object, () => {
    const plan = board(
      "storage-delivery",
      object.size,
      range,
      object.range ? JSON.stringify(object.range) : "",
      read,
      object.httpMetadata?.contentType ?? "",
    );

    return plan === "invalid" ? { status: 502, body: false } : JSON.parse(plan);
  });
}

export async function handle(request, env, board, user, context) {
  const { pathname, searchParams, origin } = new URL(request.url);
  const viewer = user?.viewer || "";
  const admin = user?.admin || 0;

  const query = (action, data) =>
    statement(env.DB, board, action, { ...data, viewer, now: Date.now() });

  const route = board("resource", request.method, pathname, searchParams.has("v"));

  if (route === "missing") return fail(404);
  const resource = JSON.parse(route);
  const action = resource.key;

  if (resource.operation === "meme" || resource.operation === "preview-head") {
    const headers = { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" };
    const app = URL.parse(env.APP_ORIGIN ?? "")?.origin ?? "";
    const target = board("preview-target", origin, env.LEGACY_SHARE_ORIGIN ?? "", app);

    if (target === "invalid") return fail(503);

    if (resource.operation === "preview-head") return new Response(null, { headers });
    const id = resource.key;

    const [row, html] = await Promise.all([
      id ? query("unfurl", { id }).first() : null,
      target === "shell" ? env.ASSETS.fetch(new URL("/", request.url).href) : null,
    ]);

    const meta = board(
      "unfurl",
      row?.title || "",
      row?.kind || "",
      target === "shell" ? origin : app,
      id,
      row?.revision ?? "",
      target,
    );

    if (!html) return new Response(meta, { headers });
    const body = (await html.text()).replace("<title>The Board</title>", () => meta);

    return new Response(body, { headers });
  }

  if (resource.operation !== "api") return media(request, env, query, board, resource);
  const policy = board("policy", request.method, action, viewer, admin);

  if (/^4\d\d$/.test(policy)) return fail(Number(policy));

  if (policy === "static")
    return json({
      viewer,
      admin,
      rows: [],
      draftScope: action === "upload" ? env.DRAFT_SCOPE : undefined,
    });

  if (policy === "read") {
    const { secondary, ...requestData } = board.plan(
      "read-plan",
      action,
      ...["q", "type", "cursor", "id"].map((name) => searchParams.get(name) || ""),
    );

    try {
      const primary = query(action, requestData);

      if (secondary) {
        const [posts, creators] = await env.DB.batch([primary, query(secondary, requestData)]);

        const people =
          secondary === "people"
            ? board.plan("search-people", JSON.stringify(creators.results))
            : creators.results;

        return json({ viewer, admin, rows: posts.results, people });
      }

      const { results } = await primary.all();

      return json({ viewer, admin, rows: results });
    } catch (error) {
      if (error instanceof SearchError)
        return Response.json(
          { viewer, admin, error: error.message },
          { status: 400, headers: { "Cache-Control": "private, no-store" } },
        );
      throw error;
    }
  }

  const rawPlan = board(
    "write-plan",
    action,
    policy,
    Boolean(env.OPTIMIZER),
    request.headers.get("Content-Length") ?? "",
  );

  if (rawPlan === "413") return fail(413);
  const plan = JSON.parse(rawPlan);
  let form;

  try {
    form = await request.formData();
  } catch {
    return fail(400);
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

    if (fields.length > 2 * plan.fields || characters > plan.characters) return fail(400);
  }

  const file = form.get("file");

  let command = board.plan(
    "prepare-write",
    rawPlan,
    action,
    viewer,
    policy,
    files,
    file instanceof File,
    crypto.randomUUID(),
    ...fields,
  );

  function sql({ action, flow, operation, key, digest }) {
    const { data, uuid, kind, mime } = flow;
    return query(action, {
      ...data,
      uuid,
      kind,
      mime,
      operation,
      key,
      digest,
      submission: data.submission || null,
    });
  }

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
    delete: async ({ key }) => {
      await env.MEDIA.delete(key);
      return ["ok"];
    },
  };

  while (command.effect) {
    const facts = await effects[command.effect](command);
    command = board.plan("write-event", JSON.stringify(command.flow), ...facts);
  }
  if (command.wake && env.OPTIMIZER && env.UPLOADS)
    context.waitUntil(env.UPLOADS.send(command.wake));
  const { body, ...init } = command;
  if (body !== null) init.headers.push(["Content-Type", "application/json"]);
  return new Response(body, init);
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
