// Replaceable reads share a cancellation scope. Install the successor before
// firing abort listeners so a reentrant start cannot resurrect an older read.
export function readScope() {
  let current;

  return {
    start() {
      const previous = current;
      const next = new AbortController();
      current = next;
      previous?.abort();

      return next.signal;
    },
    get signal() {
      return current?.signal;
    },
    abort() {
      current?.abort();
    },
  };
}

export function delay(ms, signal) {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(done, ms);

    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }

    signal.addEventListener("abort", done, { once: true });
  });
}

// A plan names one local capability at a time. Start it synchronously (some
// browser APIs need user activation), then discard late results on cancellation.
// Only host failures become outcomes. A broken transition must surface as such.
export async function runEffects(plan, handlers, advance, signal) {
  while (!signal?.aborted) {
    const { effect } = plan;

    if (effect === "" || effect === null) return plan;

    if (!Object.hasOwn(handlers, effect)) throw Error(`Unbound effect: ${effect}`);
    let outcome = "ok";
    let result;

    try {
      result = await handlers[effect](plan);
    } catch (error) {
      outcome = "error";
      result = error;
    }

    if (!signal?.aborted) plan = advance(plan, outcome, result);
  }
}

// The host binds names to fixed paths without query strings or fragments.
// A timeout is a read failure; runEffects drops superseded reads entirely.
export async function getJson(endpoints, { endpoint, query, timeout }, signal, send = fetch) {
  if (!Object.hasOwn(endpoints, endpoint)) throw Error(`Unbound endpoint: ${endpoint}`);
  const read = AbortSignal.any([signal, AbortSignal.timeout(timeout)]);
  read.throwIfAborted();
  const params = new URLSearchParams(query);
  const path = endpoints[endpoint];

  const response = await send(params.size ? `${path}?${params}` : path, {
    signal: read,
    redirect: "error",
  });

  read.throwIfAborted();

  if (!response.ok) throw Error(`GET failed: ${response.status}`);
  const value = await response.json();
  read.throwIfAborted();

  return value;
}

// XHR alone exposes native upload progress. Bind it only to endpoints that
// don't redirect: unlike fetch, XHR has no redirect policy switch.
async function upload(path, body, progress, signal, timeout) {
  const xhr = new XMLHttpRequest();
  const abort = () => xhr.abort();
  xhr.open("POST", path);
  xhr.timeout = timeout;
  xhr.upload.onprogress = ({ lengthComputable, loaded, total }) => {
    if (lengthComputable && total) progress(Math.round((100 * loaded) / total));
  };

  try {
    await new Promise((resolve, reject) => {
      xhr.onerror = () => reject(new DOMException("", "NetworkError"));
      xhr.ontimeout = () => reject(new DOMException("", "TimeoutError"));
      xhr.onabort = () => reject(signal?.reason ?? new DOMException("", "AbortError"));
      xhr.onload = resolve;
      signal?.addEventListener("abort", abort, { once: true });
      xhr.send(body);
    });
  } finally {
    signal?.removeEventListener("abort", abort);
  }

  const headers = new Headers();

  for (const line of xhr.getAllResponseHeaders().split("\r\n")) {
    const colon = line.indexOf(":");

    if (colon > 0) headers.append(line.slice(0, colon), line.slice(colon + 1));
  }

  return new Response(xhr.responseText || null, { status: xhr.status, headers });
}

// Send exactly once. Leave non-success bodies unread for application policy.
export async function postForm(
  endpoints,
  { endpoint, fields, decode, timeout },
  body,
  { signal, progress, send = fetch } = {},
) {
  if (!Object.hasOwn(endpoints, endpoint)) throw Error(`Unbound endpoint: ${endpoint}`);

  if (decode !== "json" && decode !== "text") throw Error(`Unknown decoder: ${decode}`);
  signal?.throwIfAborted();
  const path = endpoints[endpoint];

  for (const [key, value] of Object.entries(fields)) body.set(key, value);

  if (!progress && timeout) {
    const deadline = AbortSignal.timeout(timeout);
    signal = signal ? AbortSignal.any([signal, deadline]) : deadline;
  }

  const response = progress
    ? await upload(path, body, progress, signal, timeout)
    : await send(path, { method: "POST", body, signal, redirect: "error" });

  return { response, value: response.ok ? await response[decode]() : undefined };
}

// Unit variants are names; payload variants are {Variant: fields}.
// Resolve only explicit capabilities on this mount, never prototype methods.
export function bindCommands(handlers) {
  return (command, id) => {
    if (Object(command) !== command) {
      if (command !== String(command) || !Object.hasOwn(handlers, command))
        throw Error("Unbound unit command");

      return handlers[command](undefined, id);
    }

    const names = Object.keys(command);
    const [name] = names;

    if (names.length !== 1 || !Object.hasOwn(handlers, name))
      throw Error(`Unbound command: ${name}`);

    return handlers[name](command[name], id);
  };
}

// Capture the read generation at dispatch. A superseded or detached reader
// must not deliver even a failure into its successor's command channel.
export function jsonReader(endpoints, scope, { current, select, reply, send }) {
  return async ({ request }, id) => {
    const { signal } = scope;
    let value;

    try {
      value = await getJson(endpoints, request, signal, send);
    } catch {
      if (!signal.aborted && current()) reply(null, id);

      return;
    }

    if (!signal.aborted && current()) reply(select(value), id);
  };
}
