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

function jobLease({ id, revision, kind, lease }) {
  return { id, revision, kind, lease };
}

async function sample(env, board, { request, key, kind, mime }, signal) {
  const media = await env.MEDIA.get(key);
  const headers = [["Content-Type", media.httpMetadata?.contentType || mime]];
  const text = await send(env.OPTIMIZER, request, { body: media.body, headers, signal });

  return board.message("sample-result", { text, kind });
}

export async function backfillSamples(env, board, cursor = "") {
  const { results } = await bindD1(env.DB, board.plan("backfill", "samples"), { cursor }).all();
  const { statement, tasks } = board.plan("sample-page", JSON.stringify(results));
  const attach = (values) => bindD1(env.DB, statement, values).run();
  const outcomes = [];

  for (const { read, values } of tasks) {
    const fingerprint = await sample(env, board, read).catch(() => null);
    const result = fingerprint ? await attach({ ...values, fingerprint }) : null;
    outcomes.push({ id: values.id, changes: result?.meta?.changes ?? result?.changes ?? null });
  }

  return board.plan("sample-progress", JSON.stringify(outcomes));
}

async function optimize(env, board, query, job, source, { request }) {
  const signal = AbortSignal.timeout(request.timeout);
  const headers = [["Content-Type", job.mime]];
  const response = await send(env.OPTIMIZER, request, { body: source.body, headers, signal });
  let steps;

  try {
    steps = board.message("delivery-plan", {
      ok: response.ok,
      job: jobLease(job),
      contentType: response.headers.get("content-type") ?? "",
      contentLength: response.headers.get("content-length") ?? "",
      nonce: crypto.randomUUID(),
      fingerprint: response.headers.get("X-Board-Media-Fingerprint") ?? "",
    });
  } catch (error) {
    await response.body?.cancel();
    throw error;
  }

  let saved;
  await execute(steps, {
    run: ({ statement, values }) => query(statement, values).run(),
    async store({ key, options }) {
      saved = await env.MEDIA.put(key, response.body, options);
    },
    async verify({ state, options }) {
      const probe = await env.MEDIA.get(state.key, options);
      const hex = new Uint8Array(await probe.arrayBuffer()).toHex();
      const write = board.message("delivery-check", { state, size: saved.size, hex });

      if (write.sample)
        write.values.fingerprint = await sample(env, board, write.sample, signal).catch(() => null);
      await query(write.statement, write.values).run();
    },
  });
}

// Keep the signed query, stream and shared Files deadline in the host.
async function upload(board, service, object, { start, mime }, consume) {
  const signal = AbortSignal.timeout(start.timeout);
  const reply = await send(service, start, { signal });
  const target = URL.parse(reply.headers.get("x-goog-upload-url") ?? "");
  await reply.body?.cancel();

  let read = board.message("send-file", {
    mime,
    ok: reply.ok,
    origin: target?.origin,
    path: target?.pathname,
  });

  read.call.endpoint += target.search;
  read.call.request.body = object.body;
  let cleanup;

  try {
    while (read) {
      if (read.delay) await new Promise((resolve) => setTimeout(resolve, read.delay));
      const text = await send(service, read.call, { signal });
      const [effect, step] = command(board.message("file-event", { state: read.state, text }));
      cleanup = step.cleanup;

      if (effect === "ready") return await consume(step.parts);
      read = step.next;
    }

    throw Error("File unavailable");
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

  const { files, inline, frames } = board.message("index-input", {
    kind: job.kind,
    size: object.size,
    mime: type,
  });

  async function infer(parts) {
    const { vocabulary } = await query(read).first();

    const plan = board.message("inference", {
      model: env.MODEL,
      job: jobLease(job),
      vocabulary,
      count: parts.length,
    });

    plan.body.contents[0].parts.push(...parts);
    const text = await send(env.GEMINI, plan.call, { body: JSON.stringify(plan.body) });
    // Keep the bounded model response raw: nesting it would escape it twice.
    const { statement, values } = board.plan("index-complete", JSON.stringify(plan.commit), text);
    await query(statement, values).run();
  }

  if (files) return upload(board, env.GEMINI, object, files, infer);

  if (inline) {
    inline.part.inlineData.data = new Uint8Array(await object.arrayBuffer()).toBase64();

    return infer([inline.part]);
  }

  const text = await send(env.OPTIMIZER, frames.request, { body: object.body });

  return infer(board.plan("frame-parts", text));
}

export async function maintain(env, board, clock = Date.now, trigger = "") {
  const query = (statement, values) => bindD1(env.DB, statement, { ...values, now: clock() });

  async function processOne({ claim, operation, failure }) {
    const job = await query(claim, { lease: crypto.randomUUID() }).first();

    if (!job) return;

    try {
      const object = await env.MEDIA.get(job.media_key);
      const [effect, plan] = command(operation);
      await { optimize, index }[effect](env, board, query, job, object, plan);
    } catch {
      await query(failure, job).run();
    }
  }

  async function apply({ statements, values }, native) {
    for (const statement of statements) await query(statement, { ...values, ...native }).run();
  }

  const effects = {
    run: ({ statement }) => query(statement).run(),
    lease: (job) => Promise.all(Array.from({ length: job.workers }, () => processOne(job))),
    async reclaim({ read, success, retry }) {
      const { results } = await query(read).all();

      for (const row of results) {
        let statement = success;

        try {
          await env.MEDIA.delete(row.key);
        } catch {
          statement = retry;
        }

        await query(statement, row).run();
      }
    },
    async compare({ read }) {
      const page = await query(read).first();

      if (!page) return;
      const { id, revision, fingerprint, kind, cursor, peers } = page;
      await apply(
        board.message("comparison-writes", { id, revision, fingerprint, kind, cursor, peers }),
      );
    },
    async scan({ read, limit }) {
      const state = await query(read).first();

      if (!state) return;

      const { objects, truncated, cursor } = await env.MEDIA.list({
        limit,
        cursor: state.cursor || undefined,
      });

      const page = objects.map(({ key, uploaded }) => ({ key, uploaded: uploaded.getTime() }));

      const writes = board.message("scan-writes", {
        state: { cursor: state.cursor, due: state.due },
        truncated,
        cursor: cursor ?? "",
      });

      await apply(writes, { objects: JSON.stringify(page) });
    },
  };

  const tasks = board.message("maintenance", {
    optimize: Boolean(env.OPTIMIZER),
    index: Boolean(env.GEMINI && env.MODEL),
    scan: env.MEDIA_SCAN ?? "",
    trigger,
  });

  await execute(tasks, effects);
}
