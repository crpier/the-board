import { instantiate } from "../platform/runtime.mjs";

export class InvalidMessage extends TypeError {}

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

  // Explicit JSON messages only. The caller projects native objects into data.
  // Never expose the payload in diagnostics; JSON null is a valid reply.
  board.message = (operation, input) => {
    const result = board(operation, JSON.stringify(input));

    if (result === "invalid") throw new InvalidMessage(`Invalid ${operation} message`);

    return JSON.parse(result);
  };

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
