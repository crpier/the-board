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
