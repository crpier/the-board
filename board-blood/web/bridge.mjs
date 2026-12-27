import { instantiate } from "../platform/runtime.mjs";

export function bridge(module, canvas) {
  const {
    call: board,
    withBytes,
    exports: { still_format },
  } = instantiate(module, (read) => ({
    canvas_caption: (index) => canvas.caption(index),
    canvas_image: (index) => canvas.image(index),
    canvas_advance: (ptr, len) => canvas.advance(read(ptr, len)),
    canvas_font: (size, stroke) => canvas.font(size, stroke),
    canvas_line: (ptr, len, ...args) => canvas.line(read(ptr, len), ...args),
  }));

  let policy;

  function classify(bytes, purpose) {
    policy ??= board.plan("still-policy", "");

    if (!bytes.length || bytes.length > policy.limit) return null;

    return policy[purpose][withBytes(bytes, still_format)] ?? null;
  }

  board.still = (bytes) => classify(bytes, "raster");
  board.cropSource = (bytes) => classify(bytes, "crop");

  return board;
}
