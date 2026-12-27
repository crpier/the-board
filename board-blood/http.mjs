import boundary from "./server/boundary.json" with { type: "json" };

const fail = (status) => new Response(null, { status });

const json = (data) => Response.json(data, { headers: { "Cache-Control": "private, no-store" } });

class SearchError extends Error {}

export function statement(db, board, action, values) {
  const params = [];

  const raw = board("statement", action, values.q ?? "", values.tags ?? "", values.ai_tags ?? "");

  if (!raw.startsWith("{")) throw new SearchError(raw);
  const plan = JSON.parse(raw);
  const bindings = { submission: null, ...values, ...plan, boundary };

  if (plan.action === "template") bindings.digest ??= null;

  const sql = board("query", plan.action).replace(/:(\w+)/g, (_, key) => {
    if (!Object.hasOwn(bindings, key)) throw Error(`Missing ${key}`);
    params.push(bindings[key]);

    return "?";
  });

  return db.prepare(sql).bind(...params);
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
    String(Boolean(row)),
    String(resource.versioned),
    versions.length === 1 ? versions[0] : "",
    String(row?.revision ?? ""),
    requested,
  );

  if (read === "missing") return fail(404);
  const range = read === "range" ? requested : "";

  const object = await env.MEDIA.get(row.media_key, range ? { range: request.headers } : {});

  if (!object) return fail(404);

  // R2 can return a suffix or omit either bound. Keep absent metadata
  // distinct: it means storage ignored the range and sent the full body.
  let offset, length;

  if (object.range) {
    const range = object.range;

    if (range.suffix !== undefined) {
      length = Math.min(range.suffix, object.size);
      offset = object.size - length;
    } else {
      offset = range.offset ?? 0;
      length = range.length ?? object.size - offset;
    }
  }

  const plan = board(
    "delivery",
    String(object.size),
    range,
    String(offset ?? ""),
    String(length ?? ""),
    read,
    object.httpMetadata?.contentType ?? "",
  );

  if (plan === "invalid") {
    await object.body?.cancel?.();

    return fail(502);
  }

  const delivery = JSON.parse(plan);

  if (!delivery.body) await object.body?.cancel?.();

  return new Response(delivery.body ? object.body : null, delivery);
}

export async function handle(request, env, board, user, context) {
  const { pathname, searchParams, origin } = new URL(request.url);
  const viewer = user?.viewer || "";
  const admin = user?.admin || 0;

  const query = (action, data) =>
    statement(env.DB, board, action, { ...data, viewer, now: Date.now() });

  const route = board("resource", request.method, pathname, String(searchParams.has("v")));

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
      String(row?.revision ?? ""),
      target,
    );

    if (!html) return new Response(meta, { headers });
    const body = (await html.text()).replace("<title>The Board</title>", () => meta);

    return new Response(body, { headers });
  }

  if (resource.operation !== "api") return media(request, env, query, board, resource);
  const policy = board("policy", request.method, action, viewer, String(admin));

  if (/^4\d\d$/.test(policy)) return fail(Number(policy));

  if (policy === "static")
    return json({
      viewer,
      admin,
      rows: [],
      draftScope: action === "upload" ? env.DRAFT_SCOPE : undefined,
    });

  if (policy === "read") {
    const { q, secondary } = JSON.parse(
      board(
        "read-plan",
        action,
        ...["q", "type", "cursor"].map((name) => searchParams.get(name) || ""),
      ),
    );

    try {
      const requestData = {
        q,
        cursor: searchParams.get("cursor") || "",
        id: searchParams.get("id") || "",
      };

      const primary = query(action, requestData);

      if (secondary) {
        const [posts, creators] = await env.DB.batch([primary, query(secondary, requestData)]);

        let people = creators.results;

        if (secondary === "people") {
          // Rows are grouped by author. A profile without a matching preview
          // still has one row from the left join, with a null post ID.
          const identities = [];
          const previews = [];

          for (const { avatar, ...post } of creators.results) {
            const { author, name } = post;

            if (identities.at(-1)?.author !== author) identities.push({ author, name, avatar });

            if (post.id !== null) previews.push(post);
          }

          people = { identities, previews };
        }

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
    String(Boolean(env.OPTIMIZER)),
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
  let fileText = false;

  for (const [key, value] of form) {
    if (value instanceof File) {
      files++;
      continue;
    }

    fileText ||= key === "file";
    characters += key.length + value.length;
    fields.push(key, value);

    if (fields.length > 2 * plan.fields || characters > plan.characters) break;
  }

  const file = form.get("file");

  const formPolicy = board(
    "form-shape",
    rawPlan,
    String(fields.length / 2),
    String(characters),
    String(files),
    String(file instanceof File),
    String(fileText),
  );

  if (formPolicy === "400") return fail(400);

  const parsed = board("write-fields", action, viewer, ...fields);

  if (parsed === "400" || parsed === "409") return fail(Number(parsed));

  if (!parsed.startsWith("{")) return Response.json({ error: parsed }, { status: 400 });

  if (formPolicy === "missing") return fail(400);
  const data = JSON.parse(parsed);
  data.submission ||= null;
  data.uuid = crypto.randomUUID();
  const { creator } = data;

  const tx = JSON.parse(
    board("transaction", rawPlan, String(creator), policy, String(Boolean(data.submission))),
  );

  data.operation = plan.operation;

  function finish(state, id = data.id) {
    const result = board("transaction-result", state, id, data.uuid);

    return result.startsWith("{") ? json(JSON.parse(result)) : fail(Number(result));
  }

  async function receipt(accepted = false) {
    const row = await query(plan.receipt, data).first();

    if (!row) return;

    const state = accepted
      ? board("receipt-state", "resume", row.status)
      : board("receipt-state", data.digest, row.digest ?? "", row.status);

    return finish(state, row.id);
  }

  async function reserve(operation) {
    const reservation = await query(`limit-${operation}`, {}).first();

    if (!reservation) {
      const row = await query("retry", { operation }).first();

      const { seconds, error } = JSON.parse(
        board("throttle", String(row?.retry ?? ""), String(Date.now())),
      );

      return Response.json(
        { error },
        { status: 429, headers: { "Retry-After": seconds, "Cache-Control": "private, no-store" } },
      );
    }
  }

  async function staged(mode) {
    const stored = await query("creator-file", data).first();

    const decide = (digest) =>
      board("staged-object", mode, stored?.digest ?? "", data.digest ?? "", digest);

    let action = decide(stored?.key ? "read" : "absent");

    if (action === "read") {
      const object = await env.MEDIA.get(stored.key);
      action = decide(object ? await digestHex(object.body) : "");
    }

    if (action === "detach") {
      const result = await query("creator-missing", {
        ...data,
        key: stored.key,
        digest: stored.digest,
      }).run();

      if (!result.meta.changes) return (await receipt(mode === "restore")) ?? fail(409);
      action = decide("absent");
    }

    if (action === "continue") return;

    if (action !== "resume") return finish(action);
    Object.assign(data, stored, { id: crypto.randomUUID() });
  }

  async function inspect() {
    const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());

    const raw = board(
      "upload-target",
      rawPlan,
      file.type,
      String(file.size),
      bytes.toHex(),
      data.name,
      data.visibility,
      String(creator),
      crypto.randomUUID(),
    );

    if (raw === "invalid") return fail(400);

    if (!raw.startsWith("{")) return Response.json({ error: raw }, { status: 400 });
    const target = JSON.parse(raw);

    if (target.still && board.still(new Uint8Array(await file.arrayBuffer())) !== file.type)
      return fail(400);

    if (target.create) data.id = crypto.randomUUID();
    data.kind = target.kind;
    data.mime = file.type;
    data.key = target.key;
    data.digest = await digestHex(file.stream());
  }

  async function store() {
    try {
      await env.MEDIA.put(data.key, file.stream(), {
        sha256: data.digest,
        httpMetadata: { contentType: data.mime },
      });
      const saved = await env.MEDIA.get(data.key);

      const verify = (digest) =>
        board("stored-bytes", data.digest, String(file.size), String(saved?.size ?? ""), digest);

      let state = verify("");

      if (state === "hash") state = verify(await digestHex(saved.body));
      else await saved?.body?.cancel?.();

      if (state !== "verified") {
        await env.MEDIA.delete(data.key);
        throw Error("Stored bytes differ");
      }
    } catch {
      // The retirement record covers abandoned bytes. Never set this header
      // after attempting the SQL write: its outcome could be unknown.
      return new Response(null, { status: 502, headers: { "X-Board-Upload": "uncommitted" } });
    }
  }

  const effects = {
    inspect,
    restore: () => staged("restore"),
    reuse: () => staged("reuse"),
    store,
    receipt,
    accepted: () => receipt(true),
    reserve: () => reserve(plan.quota),
    retire: async () => {
      await query("retire", { key: data.key }).run();
    },
    delete: async () => {
      await env.MEDIA.delete(data.key);
    },
    "crop-receipt": async () =>
      finish((await query("crop-receipt", data).first())?.state ?? "conflict"),
    commit: async () => {
      const result = await query(tx.sql, data).run();

      if (!result.meta.changes) return execute(tx.conflict);

      // D1 is the durable queue. A missed wake-up must not turn a committed
      // upload into a failed transfer or prompt a second client submission.
      if (tx.success === "processing" && env.OPTIMIZER && env.UPLOADS)
        context.waitUntil(env.UPLOADS.send("upload"));

      return finish(tx.success);
    },
  };

  async function execute(steps) {
    for (const step of steps) {
      const response = await effects[step]();

      if (response) return response;
    }

    return fail(409);
  }

  return execute(tx.steps);
}

async function digestHex(body) {
  let digest;

  if (globalThis.crypto.DigestStream) {
    const stream = new globalThis.crypto.DigestStream("SHA-256");
    await body.pipeTo(stream);
    digest = await stream.digest;
  } else digest = await crypto.subtle.digest("SHA-256", await new Response(body).arrayBuffer());

  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
