// Structured snapshots must be explicit at the call site. In particular,
// never serialize native handles or invoke their conversion hooks here.
function scalar(value) {
  if (Object(value) === value) throw TypeError("Expected a scalar Blood argument");

  return String(value);
}

// A request owns its Wasm heap. Never retain one viewer's buffers for the next.
export function bridge(module, canvas) {
  const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
  const read = (ptr, len) => decoder.decode(new Uint8Array(memory.buffer, ptr >>> 0, len));
  let reply;

  const instance = new WebAssembly.Instance(module, {
    env: {
      canvas_advance: (ptr, len) => canvas.advance(read(ptr, len)),
      canvas_font: (size, stroke) => canvas.font(size, stroke),
      canvas_line: (ptr, len, ...args) => canvas.line(read(ptr, len), ...args),
      // Blood lends the result only until this synchronous import returns.
      board_reply(ptr, len) {
        if (len > 0 && len <= 16 * 1024 * 1024) reply = read(ptr, len);
      },
    },
  });

  instance.exports.__wasm_call_ctors?.();
  const { blood_alloc, blood_free, memory, board_dispatch, still_format } = instance.exports;

  function board(...args) {
    const bytes = new TextEncoder().encode(JSON.stringify(args.map(scalar)));

    if (bytes.length > 2 * 1024 * 1024) throw Error("Board page too large");
    const input = blood_alloc(bytes.length, 16) >>> 0;

    if (!input) throw Error("Board allocation failed");

    try {
      new Uint8Array(memory.buffer, input, bytes.length).set(bytes);
      board_dispatch(input, bytes.length);

      if (!reply) throw Error("Unknown operation or output too large");

      return reply;
    } finally {
      reply = undefined;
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
