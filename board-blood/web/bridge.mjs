import { instantiate } from "../platform/runtime.mjs";

export function bridge(module, canvas) {
  const {
    call: board,
    withBytes,
    exports: { still_format },
  } = instantiate(module, (read) => ({
    canvas_advance: (ptr, len) => canvas.advance(read(ptr, len)),
    canvas_font: (size, stroke) => canvas.font(size, stroke),
    canvas_line: (ptr, len, ...args) => canvas.line(read(ptr, len), ...args),
  }));

  let stillLimit;
  board.stillLimit = () => (stillLimit ??= Number(board("still-limit", "")));
  board.still = (bytes) => {
    if (!bytes.length || bytes.length > board.stillLimit()) return null;

    return [null, "image/jpeg", "image/bmp", "image/png", "image/webp", "image/avif"][
      withBytes(bytes, still_format)
    ];
  };

  return board;
}
