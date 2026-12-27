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
