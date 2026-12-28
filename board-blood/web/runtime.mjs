// The mounted document has one browser dispatcher. Worker requests and
// lazily loaded canvas modules keep their own independent bridge instances.
export let browser;

export function initializeRuntime(board) {
  browser = board;
}

// Keep protocol failures distinct from a valid JSON null (ignored work).
// Never include the request or response body in diagnostics.
function message(board, operation, input) {
  const result = board(operation, JSON.stringify(input));

  if (result === "invalid") throw TypeError(`Invalid ${operation} message`);

  return JSON.parse(result);
}

export function tabTransition(board, { event, state = null }) {
  return message(board, "app", { event, state });
}

// Keep the read ticket private. The caller supplies live state after each
// await, but never has to reconstruct the address or echo positional flags.
export function beginPageRead(board, { state, address, mode, composing }) {
  const send = (input) => message(board, "page-read", input);
  const { ticket, ...start } = send({ Start: { state, address, mode, composing } });

  return {
    ...start,
    visit: ticket.visit,
    generation: ticket.generation,
    receive({ state, request, status, body, depth, target, activity = null }) {
      // Only identity and bounded lookahead cross the bridge. In particular,
      // never encode the opening markup or the contents of individual posts.
      const { viewer, admin, error, rows } = body ?? {};

      const reply = {
        status,
        viewer,
        admin,
        error,
        depth,
        target,
        cursor: request.cursor,
        ids: rows?.slice(0, request.window).map((row) => row.id ?? ""),
      };

      return send({ Result: { state, ticket, reply, activity } });
    },
  };
}

// A visit can display several views. A read can also finish without replacing
// anything. Only replacing or leaving the view retires its live DOM resources.
export function pageView(snapshot) {
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const tails = [];
  let cards;

  function onRelease(dispose) {
    if (signal.aborted) dispose();
    else signal.addEventListener("abort", dispose, { once: true });
  }

  function invalidate() {
    snapshot = undefined;
    tails.length = 0;
  }

  return {
    signal,
    onRelease,
    attachCards(stream) {
      if (cards) throw Error("Card stream already attached");
      cards = stream;
      onRelease(() => {
        cards = undefined;
        stream.release();
      });
    },
    get cards() {
      return cards;
    },
    matches(value, refreshed) {
      return (
        snapshot !== undefined &&
        snapshot === value &&
        JSON.stringify(tails) === JSON.stringify(refreshed)
      );
    },
    appended(rows) {
      if (snapshot !== undefined) tails.push(rows);
    },
    invalidate,
    release() {
      invalidate();
      lifetime.abort();
    },
  };
}
