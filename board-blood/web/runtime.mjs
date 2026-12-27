// The mounted document has one browser dispatcher. Worker requests and
// lazily loaded canvas modules keep their own independent bridge instances.
let browser;

export function initializeRuntime(board) {
  browser = board;
}

export function runtime() {
  return browser;
}
