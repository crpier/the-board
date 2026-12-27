// Share code, not instance memory or live DOM handles. A cancelled search must
// not cancel a simultaneous Settings mount, nor poison the next load on failure.
let loading;

async function compile() {
  const [{ mountWasm }, module] = await Promise.all([
    import("/blood-dom.mjs"),
    WebAssembly.compileStreaming(fetch("/islands.wasm", { signal: AbortSignal.timeout(15000) })),
  ]);

  return { mountWasm, module };
}

export async function mountIsland(entry, root, signal, { initial, onCommand }) {
  loading ??= compile().catch((error) => {
    loading = undefined;
    throw error;
  });
  const { mountWasm, module } = await loading;
  signal.throwIfAborted();

  const island = await mountWasm(module, root, {
    entry,
    state: JSON.stringify(initial),
    onCommand,
  });

  if (signal.aborted) {
    island.close();
    signal.throwIfAborted();
  }

  return {
    close: island.close,
    update(value, id = 0) {
      island.notify(15, id, JSON.stringify(value)); // web.HOST_CUSTOM
    },
  };
}
