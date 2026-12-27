// Structured snapshots must be explicit at the call site. In particular,
// never serialize native handles or invoke their conversion hooks here.
function scalar(value) {
  if (Object(value) === value) throw TypeError("Expected a scalar Blood argument");

  return String(value);
}

// A request owns its Wasm heap. Never retain one viewer's buffers for the next.
export function instantiate(module, imports = () => ({})) {
  const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
  const read = (ptr, len) => decoder.decode(new Uint8Array(memory.buffer, ptr >>> 0, len));
  let reply;
  let active;

  const instance = new WebAssembly.Instance(module, {
    env: {
      ...imports(read),
      // Blood lends the result only until this synchronous import returns.
      web_reply(ptr, len) {
        if (!active || len <= 0 || len > 16 * 1024 * 1024) return;
        const part = read(ptr, len);
        reply = active === web_snapshot && reply ? reply + part : part;
      },
    },
  });

  instance.exports.__wasm_call_ctors?.();
  const { blood_alloc, blood_free, memory, web_dispatch, web_snapshot } = instance.exports;

  function withBytes(bytes, use) {
    const ptr = blood_alloc(bytes.length, 16) >>> 0;

    if (!ptr) throw Error("Blood allocation failed");

    try {
      new Uint8Array(memory.buffer, ptr, bytes.length).set(bytes);

      return use(ptr, bytes.length);
    } finally {
      blood_free(ptr, bytes.length);
    }
  }

  function dispatch(json, limit, entry = web_dispatch) {
    if (active) throw Error("Reentrant Blood dispatch");
    const bytes = new TextEncoder().encode(json);

    if (bytes.length > limit) throw Error("Blood input too large");

    active = entry;

    try {
      withBytes(bytes, entry);

      if (!reply) throw Error("Unknown operation or output too large");

      return reply;
    } finally {
      active = undefined;
      reply = undefined;
    }
  }

  const call = (...args) => dispatch(JSON.stringify(args.map(scalar)), 2 * 1024 * 1024);
  // Only page records may exceed the scalar ABI limit. A 21-row read fits
  // in 1 MiB before JSON escaping (including 40,096 index bytes per post);
  // control characters can require six ASCII bytes per input byte.
  call.page = (json) => {
    if (!scalar(json).startsWith("{")) throw TypeError("Expected page record");

    // A module may opt into a dedicated whole-snapshot reader. Its input
    // is one Wasm32 slice; it can reply in multiple bounded UTF-8 slices.
    if (web_snapshot) return dispatch(json, 0xffff_ffff, web_snapshot);

    return dispatch(json, 6 * 1024 * 1024);
  };

  call.plan = (...args) => JSON.parse(call(...args));

  return { call, withBytes, exports: instance.exports };
}
