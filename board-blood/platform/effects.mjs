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

    if (effect === "") return plan;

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
