import { statement } from "./http.mjs";
import { boundedText } from "./response.mjs";

async function processor(env, board, operation, mime, body, signal) {
  const { endpoint, method, headers, limit, timeout } = JSON.parse(
    board("processor", operation, mime),
  );

  signal ??= AbortSignal.timeout(timeout);

  const response = await env.OPTIMIZER.fetch(endpoint, {
    method,
    headers: Object.fromEntries(headers),
    signal,
    body,
  });

  return limit ? boundedText(response, limit) : { response, signal };
}

async function decodeSample(env, board, key, kind, mime, signal) {
  const media = await env.MEDIA.get(key);

  if (!media) throw Error("Missing media");

  const text = await processor(
    env,
    board,
    "fingerprint",
    media.httpMetadata?.contentType || mime,
    media.body,
    signal,
  );

  if (board("sample", text, kind) === "invalid") throw Error("Invalid fingerprint");

  return text;
}

// Explicit operator operation. No model calls, content edits or automatic
// scans during regular maintenance. Failed items remain eligible on reruns.
export async function backfillSamples(env, board, cursor = "") {
  const { results } = await statement(env.DB, board, "missing-samples", { cursor }).all();
  let attached = 0;
  let failed = 0;

  for (const row of results) {
    let fingerprint;

    try {
      fingerprint = await decodeSample(env, board, row.media_key, row.kind, row.mime);
    } catch {
      failed++;
      continue;
    }

    const result = await statement(env.DB, board, "attach-sample", { ...row, fingerprint }).run();
    attached += result.meta.changes;
  }

  return { attached, failed, next: results.at(-1)?.id ?? null };
}

async function compare(board, query) {
  const job = await query("comparison").first();

  if (!job) return;
  const { results } = await query("samples", job).all();

  const { matches, next } = JSON.parse(
    board(
      "compare-page",
      job.fingerprint,
      job.kind,
      ...results.flatMap((row) => [row.fingerprint, row.kind]),
    ),
  );

  for (const index of matches) {
    const row = results[index];
    await query("similar", {
      ...job,
      peer: row.id,
      other: row.revision,
      sample: row.fingerprint,
    }).run();
  }

  await query(next, { ...job, last: results.at(-1)?.id }).run();
}

async function optimize(env, board, query, job) {
  const source = await env.MEDIA.get(job.media_key);

  if (!source) throw Error("Staged media unavailable");

  const { response, signal } = await processor(env, board, "optimize", job.mime, source.body);

  const raw = board(
    "delivery-plan",
    String(response.ok),
    job.kind,
    response.headers.get("content-type") ?? "",
    response.headers.get("content-length") ?? "",
    crypto.randomUUID(),
  );

  if (raw === "invalid") {
    await response.body?.cancel();
    throw Error("Invalid processor response");
  }

  const { key, mime, size, prefix, steps } = JSON.parse(raw);
  let saved;
  let fingerprint = response.headers.get("X-Board-Media-Fingerprint");

  const effects = {
    retire: () => query("retire", { key }).run(),
    store: async () => {
      saved = await env.MEDIA.put(key, response.body, { httpMetadata: { contentType: mime } });
    },
    verify: async () => {
      const sample = await env.MEDIA.get(key, { range: { offset: 0, length: prefix } });
      const bytes = new Uint8Array(await sample.arrayBuffer());

      const action = board(
        "delivery-check",
        job.kind,
        mime,
        String(size),
        String(saved.size),
        bytes.toHex(),
        fingerprint ?? "",
      );

      if (action === "reject") throw Error("Invalid stored delivery");

      if (action === "omit") fingerprint = null;

      if (action === "decode")
        fingerprint = await decodeSample(env, board, key, job.kind, mime, signal).catch(() => null);
    },
    optimized: () => query("optimized", { ...job, key, mime, fingerprint }).run(),
  };

  for (const step of steps) await effects[step]();
}

// Large clips stay streamed. The provider binding owns credentials and
// forwards only the Google Files and inference API paths.
async function withUploadedFile(board, service, object, mime, consume) {
  const raw = board("file-service", "start", String(object.size), mime);

  if (raw === "invalid") throw Error("Invalid file upload");
  const plan = JSON.parse(raw);
  const signal = AbortSignal.timeout(plan.timeout);
  const start = await service.fetch(plan.endpoint, { ...plan.start, signal });

  const session = start.headers.get("x-goog-upload-url");
  await start.body?.cancel();

  if (!start.ok || !session) throw Error("Couldn’t start file upload");
  const target = new URL(session);

  const destination = board("file-service", "upload", target.origin, target.pathname);

  if (destination === "invalid") throw Error("Invalid file destination");

  const upload = await service.fetch(destination + target.search, {
    ...plan.upload,
    signal,
    body: object.body,
  });

  let rawFile = await boundedText(upload, plan.limit);
  const resource = board("file-service", "endpoint", rawFile);

  if (resource === "invalid") throw Error("Invalid file response");
  const { name, endpoint } = JSON.parse(resource);

  try {
    for (let i = 0; ; i++) {
      const step = board("file-service", "progress", String(i), rawFile, name, mime);

      if (step.startsWith("[")) return await consume(JSON.parse(step));

      if (step !== "poll") throw Error("File unavailable");
      await new Promise((resolve) => setTimeout(resolve, plan.delay));
      const progress = await service.fetch(endpoint, { method: "GET", signal });
      rawFile = await boundedText(progress, plan.limit);
    }
  } finally {
    // Cleanup failure cannot roll back a completed index.
    await service
      .fetch(endpoint, { ...plan.cleanup, signal: AbortSignal.timeout(plan.cleanupTimeout) })
      .then((response) => response.body?.cancel())
      .catch(() => {});
  }
}

async function index(env, board, query, job) {
  const object = await env.MEDIA.get(job.media_key);

  if (!object) throw Error("Media unavailable");
  const mime = object.httpMetadata?.contentType || "application/octet-stream";
  let parts;

  const input = board("model-input", job.kind, String(object.size));

  if (input === "frames") {
    const raw = await processor(env, board, "gif-frames", mime, object.body);
    const frames = board("frame-parts", raw);

    if (frames === "invalid") throw Error("Invalid frames");
    parts = JSON.parse(frames);
  } else {
    if (input === "stream")
      return withUploadedFile(board, env.GEMINI, object, mime, (media) =>
        infer(env, board, query, job, media),
      );
    const data = new Uint8Array(await object.arrayBuffer()).toBase64();
    parts = [{ inlineData: { mimeType: mime, data } }];
  }

  return infer(env, board, query, job, parts);
}

async function infer(env, board, query, job, parts) {
  const { results } = await query("vocabulary").all();
  const vocabulary = JSON.stringify(results.map((row) => row.name));

  const plan = board("inference", env.MODEL, job.kind, vocabulary, String(parts.length));

  if (plan === "invalid") throw Error("Invalid model request");
  const { target, body, provider, model, limit, method, headers, timeout } = JSON.parse(plan);
  body.contents[0].parts.push(...parts);

  const response = await env.GEMINI.fetch(target, {
    method,
    headers,
    signal: AbortSignal.timeout(timeout),
    body: JSON.stringify(body),
  });

  const result = board("index-fields", await boundedText(response, limit), job.kind);

  if (result === "invalid") throw Error("Malformed index");
  await query("index-success", {
    ...job,
    ...JSON.parse(result),
    provider,
    model,
  }).run();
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

  const tasks = JSON.parse(
    board(
      "maintenance",
      String(Boolean(env.OPTIMIZER)),
      String(Boolean(env.GEMINI && env.MODEL)),
      env.MEDIA_SCAN ?? "",
      ...(trigger ? [trigger] : []),
    ),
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
    } else if (task.operation === "reclaim") {
      const { results } = await query("reclaim").all();

      for (const { media_key: key } of results) {
        try {
          await env.MEDIA.delete(key);
        } catch {
          await query("reclaim-failed", { key }).run();
          continue;
        }

        await query("reclaimed", { key }).run();
      }
    } else await query(task.operation).run();
  }
}
