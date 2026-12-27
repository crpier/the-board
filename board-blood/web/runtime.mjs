// The mounted document has one browser dispatcher. Worker requests and
// lazily loaded canvas modules keep their own independent bridge instances.
export let browser;

export function initializeRuntime(board) {
  browser = board;
}
