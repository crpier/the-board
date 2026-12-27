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
  let active = false;

  const instance = new WebAssembly.Instance(module, {
    env: {
      ...imports(read),
      // Blood lends the result only until this synchronous import returns.
      web_reply(ptr, len) {
        if (active && len > 0 && len <= 16 * 1024 * 1024) reply = read(ptr, len);
      },
    },
  });

  instance.exports.__wasm_call_ctors?.();
  const { blood_alloc, blood_free, memory, web_dispatch } = instance.exports;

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

  function call(...args) {
    if (active) throw Error("Reentrant Blood dispatch");
    const bytes = new TextEncoder().encode(JSON.stringify(args.map(scalar)));

    if (bytes.length > 2 * 1024 * 1024) throw Error("Blood input too large");

    active = true;

    try {
      withBytes(bytes, web_dispatch);

      if (!reply) throw Error("Unknown operation or output too large");

      return reply;
    } finally {
      active = false;
      reply = undefined;
    }
  }

  call.plan = (...args) => JSON.parse(call(...args));

  return { call, withBytes, exports: instance.exports };
}
