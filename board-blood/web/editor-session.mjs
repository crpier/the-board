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

  if (!card || document.querySelector("dialog[open]")) return;
  const trigger = card.querySelector(".overflow");
  const button = card.querySelector(`[value="${command}"]`);

  const action = board(
    "editor-restore",
    String(Boolean(trigger?.getClientRects().length)),
    String([document.body, trigger, button].includes(document.activeElement)),
  );

  const target = { trigger, button }[action];

  if (!target) return;
  target.focus({ preventScroll: true });

  function reveal() {
    if (document.activeElement !== target) return;
    const box = target.getBoundingClientRect();
    const top = document.querySelector("nav")?.getBoundingClientRect().bottom ?? 0;

    if (
      board(
        "editor-reveal",
        String(box.top),
        String(box.bottom),
        String(top),
        String(innerHeight),
      ) === "center"
    )
      target.scrollIntoView({ block: "center", behavior: "instant" });
  }

  reveal();

  if (command === "crop-start")
    card
      .querySelector("img")
      ?.decode()
      .then(reveal, () => {});
}

export function guardEditor(board, dialog, visit, protect, ask) {
  const controller = new AbortController();
  const { signal } = controller;
  let destination;
  let approved = false;
  visit.addEventListener(
    "abort",
    () => {
      controller.abort();
      dialog.close();
    },
    { once: true, signal },
  );

  window.addEventListener(
    "beforeunload",
    (event) => {
      if (dialog.open && !approved && protect() !== "leave") event.preventDefault();
    },
    { signal },
  );
  globalThis.navigation?.addEventListener(
    "navigate",
    (event) => {
      if (!dialog.open || approved) return;

      const action = board(
        "editor-navigation",
        protect(),
        String(event.cancelable),
        String(event.canIntercept),
        event.navigationType,
        String(Boolean(destination)),
      );

      if (action === "native") return;
      event.preventDefault();

      if (action === "ask") {
        destination = event.destination;
        ask();
      }
    },
    { signal, capture: true },
  );
  dialog.addEventListener("close", () => controller.abort(), { once: true });

  return {
    signal,
    get leaving() {
      return Boolean(destination);
    },
    stay() {
      destination = null;
    },
    discard() {
      if (!destination?.key) {
        dialog.close();

        if (destination) location.assign(destination.url);

        return;
      }

      // Let the destination visit close the dialog and take focus in one
      // handoff. Closing earlier briefly focuses the outgoing post menu.
      approved = true;
      const traversal = globalThis.navigation.traverseTo(destination.key);
      traversal.finished.then(
        () => dialog.close(),
        () => {
          approved = false;
        },
      );
    },
  };
}
