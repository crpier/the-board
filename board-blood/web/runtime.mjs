// The mounted document has one browser dispatcher. Worker requests and
// lazily loaded canvas modules keep their own independent bridge instances.
export let browser;

export function initializeRuntime(board) {
  browser = board;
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
