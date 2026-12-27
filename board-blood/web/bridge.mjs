// Structured snapshots must be explicit at the call site. In particular,
// never serialize native handles or invoke their conversion hooks here.
function scalar(value) {
  if (Object(value) === value) throw TypeError("Expected a scalar Blood argument");

  return String(value);
}

// A request owns its Wasm heap. Never retain one viewer's buffers for the next.
export function bridge(module) {
  const instance = new WebAssembly.Instance(module);
  instance.exports.__wasm_call_ctors?.();
  const { blood_alloc, blood_free, memory, board_dispatch, still_format } = instance.exports;

  function board(...args) {
    const bytes = new TextEncoder().encode(JSON.stringify(args.map(scalar)));

    // Search plans carry separate creator and content patterns for up to 24 terms.
    const large =
      args[0] === "query" ||
      args[0] === "statement" ||
      (args[0] === "view" && args[1] === "create");

    // Each one-character word may expand into both a word and a glyph record.
    const capacity =
      args[0] === "caption-words"
        ? 8192 + bytes.length * 64
        : (large ? 65536 : 8192) + bytes.length * 8;

    if (capacity > 16 * 1024 * 1024) throw Error("Board page too large");
    // Wasm i32 results arrive in JavaScript as signed integers.
    const input = blood_alloc(bytes.length, 16) >>> 0;
    let output = 0;

    if (!input) throw Error("Board allocation failed");

    try {
      output = blood_alloc(capacity, 16) >>> 0;

      if (!output) throw Error("Board allocation failed");
      new Uint8Array(memory.buffer, input, bytes.length).set(bytes);
      const length = board_dispatch(input, bytes.length, output, capacity);

      if (!length) throw Error("Unknown operation or output too large");

      return new TextDecoder().decode(new Uint8Array(memory.buffer, output, length));
    } finally {
      if (output) blood_free(output, capacity);
      blood_free(input, bytes.length);
    }
  }

  board.plan = (...args) => JSON.parse(board(...args));

  let stillLimit;
  board.stillLimit = () => (stillLimit ??= Number(board("still-limit", "")));
  board.still = (bytes) => {
    if (!bytes.length || bytes.length > board.stillLimit()) return null;
    const ptr = blood_alloc(bytes.length, 16) >>> 0;

    if (!ptr) throw Error("Unable to read image.");

    try {
      new Uint8Array(memory.buffer, ptr, bytes.length).set(bytes);

      return [null, "image/jpeg", "image/bmp", "image/png", "image/webp", "image/avif"][
        still_format(ptr, bytes.length)
      ];
    } finally {
      blood_free(ptr, bytes.length);
    }
  };

  return board;
}
