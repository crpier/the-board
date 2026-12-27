import { statement } from "./http.mjs";
import { boundedText } from "./response.mjs";

async function processor(env, { endpoint, limit, timeout, ...request }, body, signal) {
  signal ??= AbortSignal.timeout(timeout);

  const response = await env.OPTIMIZER.fetch(endpoint, { ...request, signal, body });

  return limit ? boundedText(response, limit) : { response, signal };
}

async function decodeSample(env, board, key, kind, mime, signal) {
  const media = await env.MEDIA.get(key);

  if (!media) throw Error("Missing media");

  const text = await processor(
    env,
    board.plan("processor", "fingerprint", media.httpMetadata?.contentType || mime),
    media.body,
    signal,
  );

  if (board("sample", text, kind) === "invalid") throw Error("Invalid fingerprint");

  return text;
}

// Isolate object failures per row. Database errors still stop the page.
async function processPage(env, board, query, { operation, page, success, failure }, cursor) {
  const apply = {
    delete: ({ key }) => env.MEDIA.delete(key),
    sample: async ({ media_key, kind, mime }) => ({
      fingerprint: await decodeSample(env, board, media_key, kind, mime),
    }),
  }[operation];

  const { results } = await query(page, { cursor }).all();
  let attached = 0;
  let failed = 0;

  for (const row of results) {
    let fields;

    try {
      fields = await apply(row);
    } catch {
      if (failure) await query(failure, row).run();
      failed++;
      continue;
    }

    const result = await query(success, { ...row, ...fields }).run();
    attached += result.meta?.changes ?? result.changes;
  }

  return { attached, failed, next: results.at(-1)?.id ?? null };
}

export function backfillSamples(env, board, cursor = "") {
  const query = (action, values) => statement(env.DB, board, action, values);

  return processPage(env, board, query, board.plan("backfill", "samples"), cursor);
}

async function compare(board, query) {
  const job = await query("comparison").first();

  if (!job) return;
  const { results } = await query("samples", job).all();

  const { pairs, next, last } = board.plan(
    "comparison-writes",
    job.fingerprint,
    job.kind,
    JSON.stringify(results),
  );

  for (const pair of pairs) await query("similar", { ...job, ...pair }).run();
  await query(next, { ...job, last }).run();
}

async function optimize(env, board, query, job) {
  const source = await env.MEDIA.get(job.media_key);

  if (!source) throw Error("Staged media unavailable");

  const { response, signal } = await processor(
    env,
    board.plan("processor", "optimize", job.mime),
    source.body,
  );

  const raw = board(
    "delivery-plan",
    response.ok,
    job.kind,
    response.headers.get("content-type") ?? "",
    response.headers.get("content-length") ?? "",
    crypto.randomUUID(),
    response.headers.get("X-Board-Media-Fingerprint") ?? "",
  );

  if (raw === "invalid") {
    await response.body?.cancel();
    throw Error("Invalid processor response");
  }

  const { key, mime, size, prefix, steps, fingerprint: inline } = JSON.parse(raw);
  let saved;
  let fingerprint = inline;

  const effects = {
    retire: () => query("retire", { key }).run(),
    store: async () => {
      saved = await env.MEDIA.put(key, response.body, { httpMetadata: { contentType: mime } });
    },
    verify: async () => {
      const sample = await env.MEDIA.get(key, { range: { offset: 0, length: prefix } });
      const bytes = new Uint8Array(await sample.arrayBuffer());

      const check = board("delivery-check", job.kind, mime, size, saved.size, bytes.toHex());

      if (check !== "verified") throw Error("Invalid stored delivery");
    },
    decode: async () => {
      fingerprint = await decodeSample(env, board, key, job.kind, mime, signal).catch(() => null);
    },
    optimized: () => query("optimized", { ...job, key, mime, fingerprint }).run(),
  };

  for (const step of steps) await effects[step]();
}

// Keep the signed query, stream and shared Files deadline in the host.
async function upload(board, service, object, start, consume) {
  const signal = AbortSignal.timeout(start.timeout);
  const response = await service.fetch(start.endpoint, { ...start.request, signal });
  const session = response.headers.get("x-goog-upload-url");
  await response.body?.cancel();
  const target = URL.parse(session ?? "");

  const send = board.plan(
    "file-event",
    JSON.stringify(start.flow),
    response.ok,
    target?.origin,
    target?.pathname,
  );

  let call = send;
  let cleanup;

  try {
    while (call) {
      if (call.delay) await new Promise((resolve) => setTimeout(resolve, call.delay));
      const url = call === send ? call.endpoint + target.search : call.endpoint;

      const reply = await service.fetch(url, {
        ...call.request,
        signal,
        body: call === send ? object.body : null,
      });

      const step = board.plan(
        "file-event",
        JSON.stringify(call.flow),
        await boundedText(reply, call.limit),
      );

      cleanup = step.cleanup;

      if (step.parts) return await consume(step.parts);
      call = step.next;
    }

    throw Error("File unavailable");
  } finally {
    // Cleanup failure cannot roll back a completed index.
    if (cleanup)
      await service
        .fetch(cleanup.endpoint, {
          method: cleanup.method,
          signal: AbortSignal.timeout(cleanup.timeout),
        })
        .then((response) => response.body?.cancel())
        .catch(() => {});
  }
}

async function index(env, board, query, job) {
  const object = await env.MEDIA.get(job.media_key);

  if (!object) throw Error("Media unavailable");

  const input = board.plan(
    "index-input",
    job.kind,
    object.size,
    object.httpMetadata?.contentType ?? "",
  );

  async function infer(parts) {
    const { vocabulary } = await query("vocabulary").first();
    const plan = board.plan("inference", env.MODEL, job.kind, vocabulary, parts.length);
    plan.body.contents[0].parts.push(...parts);

    const response = await env.GEMINI.fetch(plan.target, {
      ...plan.request,
      signal: AbortSignal.timeout(plan.timeout),
      body: JSON.stringify(plan.body),
    });

    const result = board.plan("index-fields", await boundedText(response, plan.limit), job.kind);
    await query(plan.success, { ...job, ...result, ...plan.values }).run();
  }

  if (input.flow) return upload(board, env.GEMINI, object, input, infer);

  if (input.inlineData) {
    input.inlineData.data = new Uint8Array(await object.arrayBuffer()).toBase64();

    return infer([input]);
  }

  return infer(board.plan("frame-parts", await processor(env, input, object.body)));
}

export async function maintain(env, board, clock = Date.now, trigger = "") {
  const query = (action, values = {}) =>
    statement(env.DB, board, action, { ...values, now: clock() });

  async function processOne({ claim, operation, failure }) {
    const lease = crypto.randomUUID();
    const row = await query(claim, { lease }).first();

    if (!row) return;
    const job = { ...row, lease };

    try {
      await { optimize, index }[operation](env, board, query, job);
    } catch {
      await query(failure, job).run();
    }
  }

  const tasks = board.plan(
    "maintenance",
    Boolean(env.OPTIMIZER),
    Boolean(env.GEMINI && env.MODEL),
    env.MEDIA_SCAN ?? "",
    ...(trigger ? [trigger] : []),
  );

  for (const task of tasks) {
    if (task.claim) await Promise.all(Array.from({ length: task.workers }, () => processOne(task)));
    else if (task.operation === "compare") await compare(board, query);
    else if (task.operation === "scan") {
      const state = await query("scan").first();

      if (!state) continue;

      const page = await env.MEDIA.list({
        limit: state.page_size,
        cursor: state.cursor || undefined,
      });

      const objects = page.objects.map(({ key, uploaded }) => ({
        key,
        uploaded: uploaded.getTime(),
      }));

      await query("scan-page", { objects: JSON.stringify(objects) }).run();
      await query("scan-advance", { ...state, next: page.truncated ? page.cursor : "" }).run();
    } else if (task.page) await processPage(env, board, query, task);
    else await query(task.operation).run();
  }
}
