// A submitted write can still commit after the caller stops waiting.
// Only the winning response may trigger a route refresh.
export async function confirmed(request, ms) {
  let timer;

  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new DOMException("", "TimeoutError")), ms);
  });

  try {
    return await Promise.race([request, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

// Canvas and Image.decode do not accept AbortSignal. Stop waiting for
// their callbacks when the dialog closes or a source/transfer times out.
export async function untilAbort(request, signal) {
  signal.throwIfAborted();
  const stop = Promise.withResolvers();
  const abort = () => stop.reject(signal.reason);
  signal.addEventListener("abort", abort, { once: true });

  try {
    return await Promise.race([request, stop.promise]);
  } finally {
    signal.removeEventListener("abort", abort);
  }
}

export function restoreAction(board, id, command) {
  const card = document.querySelector(`article[data-post="${CSS.escape(id)}"]`);

  if (!card) return;
  const trigger = card.querySelector(".overflow");
  const button = card.querySelector(`[value="${command}"]`);

  const { target: action, decode } = board.plan(
    "editor-focus",
    Boolean(trigger?.getClientRects().length),
    [document.body, trigger, button].includes(document.activeElement),
    Boolean(document.querySelector("dialog[open]")),
    command,
  );

  const target = { trigger, button }[action];

  if (!target) return;
  target.focus({ preventScroll: true });

  function reveal() {
    if (document.activeElement !== target) return;
    const box = target.getBoundingClientRect();
    const top = document.querySelector("nav")?.getBoundingClientRect().bottom ?? 0;

    if (board("editor-reveal", box.top, box.bottom, top, innerHeight) === "center")
      target.scrollIntoView({ block: "center", behavior: "instant" });
  }

  reveal();

  if (decode)
    card
      .querySelector("img")
      ?.decode()
      .then(reveal, () => {});
}

export function guardEditor(board, dialog, visit, protect, ask) {
  const controller = new AbortController();
  const signal = AbortSignal.any([visit, controller.signal]);
  let destination;
  let state = "idle";

  function step(input, guard = "leave") {
    const plan = board.plan("editor-departure", JSON.stringify({ state, input, guard }));

    state = plan.state;

    return plan.action;
  }

  const close = () => dialog.close();
  visit.addEventListener("abort", close, { once: true, signal: controller.signal });
  dialog.addEventListener("close", () => controller.abort(), { once: true });

  function guard(event) {
    if (!dialog.open) return;
    const { cancelable, canIntercept: intercept, navigationType: kind } = event;

    const input =
      event.type === "navigate" ? { Navigate: { cancelable, intercept, kind } } : "Unload";

    const action = step(input, protect());

    if (action === "native") return;
    event.preventDefault();

    if (action === "ask") {
      destination = event.destination;
      ask();
    }
  }

  window.addEventListener("beforeunload", guard, { signal });
  globalThis.navigation?.addEventListener("navigate", guard, { signal, capture: true });

  return {
    signal,
    get leaving() {
      return state !== "idle";
    },
    stay() {
      step("Stay");
      destination = null;
    },
    discard() {
      const action = step({ Discard: { traversable: Boolean(destination?.key) } });

      if (action === "traverse") {
        // Keep focus inside the outgoing dialog until the visit takes over.
        globalThis.navigation
          .traverseTo(destination.key)
          .finished.then(close, () => step("Rejected"));

        return;
      }

      close();

      if (action === "assign") location.assign(destination.url);
    },
  };
}
