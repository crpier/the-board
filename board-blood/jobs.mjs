import { bindD1 } from "./platform/cloudflare.mjs";
import { boundedText } from "./response.mjs";

// Blood encodes a data-carrying enum as one named variant and its fields.
function command(plan) {
  return Object.entries(plan)[0];
}

async function execute(steps, effects) {
  for (const step of steps) {
    const [effect, payload] = command(step);
    await effects[effect](payload);
  }
}

// A plan may be shared by parallel leases. Only bind native values on a copy.
async function send(service, { endpoint, request, timeout, limit }, options) {
  const init = { ...request, ...options };
  init.signal ??= AbortSignal.timeout(timeout);
  const response = await service.fetch(endpoint, init);

  return limit ? boundedText(response, limit) : response;
}

function stream(body, type, signal) {
  return { body, headers: [["Content-Type", type]], signal };
}

async function sample(env, board, request, { media_key, kind, mime }, signal) {
  const media = await env.MEDIA.get(media_key);
  const type = media.httpMetadata?.contentType || mime;
  const text = await send(env.OPTIMIZER, request, stream(media.body, type, signal));

  if (board("sample", text, kind) === "invalid") throw Error("Invalid fingerprint");

  return text;
}

// Isolate object failures per row. Database errors still stop the page.
async function processPage(env, board, query, { operation, read, success }, cursor) {
  const [effect, action] = command(operation);
  const { results } = await query(read, { cursor }).all();
  let attached = 0;
  let failed = 0;

  for (const row of results) {
    let fingerprint;

    try {
      if (effect === "delete") await env.MEDIA.delete(row.key);
      else fingerprint = await sample(env, board, action.request, row);
    } catch {
      if (action.retry) await query(action.retry, row).run();
      failed++;
      continue;
    }

    const result = await query(success, { ...row, fingerprint }).run();
    attached += result.meta?.changes ?? result.changes;
  }

  return { attached, failed, next: results.at(-1)?.id ?? null };
}

export function backfillSamples(env, board, cursor = "") {
  const query = (statement, values) => bindD1(env.DB, statement, values);

  return processPage(env, board, query, board.plan("backfill", "samples"), cursor);
}

async function optimize(env, board, query, job, source, { request }) {
  const signal = AbortSignal.timeout(request.timeout);
  const response = await send(env.OPTIMIZER, request, stream(source.body, job.mime, signal));
  let plan;

  try {
    plan = board.plan(
      "delivery-plan",
      response.ok,
      job.kind,
      response.headers.get("content-type") ?? "",
      response.headers.get("content-length") ?? "",
      crypto.randomUUID(),
      response.headers.get("X-Board-Media-Fingerprint") ?? "",
    );
  } catch (error) {
    await response.body?.cancel();
    throw error;
  }

  const { key, mime, size, steps } = plan;
  const values = { ...job, key, mime, fingerprint: plan.fingerprint };
  let saved;
  await execute(steps, {
    retire: ({ statement }) => query(statement, values).run(),
    async store(options) {
      saved = await env.MEDIA.put(key, response.body, options);
    },
    async verify(options) {
      const probe = await env.MEDIA.get(key, options);
      const hex = new Uint8Array(await probe.arrayBuffer()).toHex();
      const check = board("delivery-check", job.kind, mime, size, saved.size, hex);

      if (check !== "verified") throw Error("Invalid stored delivery");
    },
    async decode({ request }) {
      const row = { media_key: key, kind: job.kind, mime };
      values.fingerprint = await sample(env, board, request, row, signal).catch(() => null);
    },
    optimized: ({ statement }) => query(statement, values).run(),
  });
}

// Keep the signed query, stream and shared Files deadline in the host.
async function upload(board, service, object, start, consume) {
  const signal = AbortSignal.timeout(start.timeout);
  let call = start;
  let cleanup;

  try {
    while (call) {
      if (call.delay) await new Promise((resolve) => setTimeout(resolve, call.delay));
      const reply = await send(service, call, { signal });
      const event = (...facts) => board.plan("file-event", JSON.stringify(call.flow), ...facts);

      if (call.flow.phase === "start") {
        const target = URL.parse(reply.headers.get("x-goog-upload-url") ?? "");
        await reply.body?.cancel();
        call = event(reply.ok, target?.origin, target?.pathname);
        call.endpoint += target.search;
        call.request.body = object.body;
        continue;
      }

      const [effect, step] = command(event(reply));
      cleanup = step.cleanup;

      if (effect === "ready") return await consume(step.parts);

      if (effect === "failed") throw Error("File unavailable");
      call = step.next;
    }
  } finally {
    // Cleanup failure cannot roll back a completed index.
    if (cleanup)
      await send(service, cleanup)
        .then((response) => response.body?.cancel())
        .catch(() => {});
  }
}

async function index(env, board, query, job, object, { vocabulary: read }) {
  const type = object.httpMetadata?.contentType ?? "";
  const input = board.plan("index-input", job.kind, object.size, type);

  async function infer(parts) {
    const { vocabulary } = await query(read).first();
    const plan = board.plan("inference", env.MODEL, job.kind, vocabulary, parts.length);
    plan.body.contents[0].parts.push(...parts);

    const text = await send(env.GEMINI, plan.call, { body: JSON.stringify(plan.body) });
    const result = board.plan("index-fields", text, job.kind);
    await query(plan.success, { ...job, ...result, ...plan.values }).run();
  }

  const [effect, source] = command(input);

  if (effect === "files") return upload(board, env.GEMINI, object, source.start, infer);

  if (effect === "inline") {
    source.data = new Uint8Array(await object.arrayBuffer()).toBase64();

    return infer([{ inlineData: source }]);
  }

  const frames = await send(env.OPTIMIZER, source.request, { body: object.body });

  return infer(board.plan("frame-parts", frames));
}

export async function maintain(env, board, clock = Date.now, trigger = "") {
  const query = (statement, values) => bindD1(env.DB, statement, { ...values, now: clock() });

  async function processOne({ claim, operation, failure }) {
    const lease = crypto.randomUUID();
    const row = await query(claim, { lease }).first();

    if (!row) return;
    const job = { ...row, lease };

    try {
      const object = await env.MEDIA.get(job.media_key);
      const [effect, plan] = command(operation);
      await { optimize, index }[effect](env, board, query, job, object, plan);
    } catch {
      await query(failure, job).run();
    }
  }

  const effects = {
    run: ({ statement }) => query(statement).run(),
    lease: (job) => Promise.all(Array.from({ length: job.workers }, () => processOne(job))),
    objects: ({ page }) => processPage(env, board, query, page),
    async cursor({ read, source }) {
      const state = await query(read).first();

      if (!state) return;
      const [sourceType, page] = command(source);
      let writes;

      if (sourceType === "peers") {
        const { results } = await query(page.read, state).all();
        const { fingerprint, kind } = state;
        writes = board.plan("comparison-writes", fingerprint, kind, JSON.stringify(results));
      } else {
        const options = { ...page, cursor: state.cursor || undefined };
        const { objects, truncated, cursor } = await env.MEDIA.list(options);

        state.objects = JSON.stringify(
          objects.map(({ key, uploaded }) => ({ key, uploaded: uploaded.getTime() })),
        );
        writes = board.plan("scan-writes", truncated, cursor ?? "");
      }

      for (const step of writes) {
        const [action, { statement, ...values }] = command(step);
        const rows = action === "matches" ? values.rows : [values];

        for (const row of rows) await query(statement, { ...state, ...row }).run();
      }
    },
  };

  const tasks = board.plan(
    "maintenance",
    Boolean(env.OPTIMIZER),
    Boolean(env.GEMINI && env.MODEL),
    env.MEDIA_SCAN ?? "",
    ...(trigger ? [trigger] : []),
  );

  await execute(tasks, effects);
}
