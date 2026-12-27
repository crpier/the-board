import { focusTarget } from "../platform/dom.mjs";
import { bindCommands } from "../platform/effects.mjs";

// A submitted write can still commit after the caller stops waiting.
// Only the winning response may trigger a route refresh.
export function confirmed(request, ms) {
  const deadline = Promise.withResolvers();
  const timer = setTimeout(() => deadline.reject(new DOMException("", "TimeoutError")), ms);

  return Promise.race([request, deadline.promise]).finally(() => clearTimeout(timer));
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

function restoreAction(board, { id, command }) {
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
  focusTarget(target);

  function reveal() {
    if (document.activeElement !== target) return;
    const box = target.getBoundingClientRect();
    const top = document.querySelector("nav")?.getBoundingClientRect().bottom ?? 0;

    if (board("editor-reveal", box.top, box.bottom, top, innerHeight) === "center")
      target.scrollIntoView({ block: "center", behavior: "instant" });
  }

  reveal();

  const image = decode && card.querySelector("img");

  if (image) image.decode().then(reveal, () => {});
}

export function guardEditor(board, dialog, visit, protect, origin, ask) {
  const controller = new AbortController();
  const signal = AbortSignal.any([visit, controller.signal]);
  const close = () => dialog.close();
  let destination;
  let state;

  const executeStep = bindCommands({
    close,
    restore: () => restoreAction(board, origin),
    prevent: (_, event) => event.preventDefault(),
    ask(_, event) {
      destination = event.destination;
      ask();
    },
    clear() {
      destination = null;
    },
    assign: () => location.assign(destination.url),
    traverse() {
      const { finished } = globalThis.navigation.traverseTo(destination.key);
      finished.then(close, () => step("Rejected"));
    },
  });

  function step(input, event) {
    const traversable = Boolean(destination?.key);
    const guard = event && protect();
    const request = { state, input, guard, aborted: visit.aborted, traversable };
    const plan = board.plan("editor-departure", JSON.stringify(request));
    state = plan.state;

    for (const action of plan.steps) executeStep(action, event);
  }

  visit.addEventListener("abort", close, { once: true, signal: controller.signal });
  dialog.addEventListener(
    "close",
    () => {
      controller.abort();
      dialog.remove();
      step("Closed");
    },
    { signal: controller.signal },
  );

  function guard(event) {
    if (!dialog.open) return;
    const { cancelable, canIntercept: intercept, navigationType: kind } = event;
    step(
      event.type === "navigate" ? { Navigate: { cancelable, intercept, kind } } : "Unload",
      event,
    );
  }

  window.addEventListener("beforeunload", guard, { signal });
  globalThis.navigation?.addEventListener("navigate", guard, { signal, capture: true });

  return {
    signal,
    bind(handlers, reply, failed) {
      const execute = bindCommands({ ...handlers, Dialog: ({ input }) => step(input) });

      // Apply a turn synchronously. Only native async operations yield a reply.
      function deliver(event) {
        if (event && dialog.open && !signal.aborted) return reply(event);
      }

      return (effects, target) => {
        let pending;

        for (const effect of effects) {
          const request = execute(effect, target);

          if (request?.then) pending = request.catch(failed).then(deliver);
        }

        return pending;
      };
    },
  };
}
