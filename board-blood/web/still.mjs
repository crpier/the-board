import { untilAbort } from "./editor-session.mjs";

// DOMParser resolves namespaces and XML escapes before Blood checks names.
function svg(board, bytes, type) {
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);

  if (!text.trimStart().startsWith("<") || /<!doctype/i.test(text)) return null;

  const encodings = Array.from(type.matchAll(/;\s*charset\s*=\s*"?([^";\s]+)/gi), (m) => m[1]);
  const declaration = /^<\?xml\s[^?]*encoding\s*=\s*["']([^"']+)/i.exec(text);

  if (declaration) encodings.push(declaration[1]);
  const xml = new DOMParser().parseFromString(text, "image/svg+xml");
  const root = xml.documentElement;
  const instruction = xml.createTreeWalker(xml, NodeFilter.SHOW_PROCESSING_INSTRUCTION).nextNode();

  if (
    board("artwork-document", root.localName, String(Boolean(instruction)), ...encodings) !== "ok"
  )
    return null;

  const box =
    root
      .getAttribute("viewBox")
      ?.trim()
      .split(/\s*,\s*|\s+/, 5) ?? [];

  if (
    board(
      "artwork-size",
      root.getAttribute("width") ?? "",
      root.getAttribute("height") ?? "",
      ...box,
    ) !== "ok"
  )
    return null;

  // Stream XML records in batches so a large drawing needn't fit in one
  // Wasm bridge call. Keep attribute values intact for reference checks.
  const batch = [];
  let length = 0;

  function flush() {
    const ok = !batch.length || board("artwork", ...batch) === "ok";
    batch.length = 0;
    length = 0;

    return ok;
  }

  function record(kind, { namespaceURI, localName, value = "" }) {
    const size = (namespaceURI?.length ?? 0) + localName.length + value.length;

    if ((batch.length >= 1024 || length + size > 65536) && !flush()) return false;
    batch.push(kind, namespaceURI ?? "", localName, value);
    length += size;

    return true;
  }

  for (const element of xml.querySelectorAll("*")) {
    if (!record("element", element)) return null;

    for (const attr of element.attributes) if (!record("attribute", attr)) return null;
  }

  if (!flush()) return null;

  return new Blob([new XMLSerializer().serializeToString(root)], { type: "image/svg+xml" });
}

export async function readStill(board, image, signal) {
  const response = await fetch(image.currentSrc || image.src, { signal });

  if (!response.ok) throw Error("Couldn’t load the image. Try again.");
  const bytes = new Uint8Array(await response.arrayBuffer());
  const mime = board.still(bytes);
  let blob;

  if (mime) blob = new Blob([bytes], { type: mime });
  else if (
    bytes.length <= board.stillLimit() &&
    new TextDecoder().decode(bytes.subarray(0, 256)).trimStart().startsWith("<")
  )
    blob = svg(board, bytes, response.headers.get("content-type") || "");

  if (!blob) throw Error("Only verified still images can be cropped.");
  const url = URL.createObjectURL(blob);

  try {
    const source = new Image();
    source.src = url;
    await untilAbort(source.decode(), signal);
    signal.throwIfAborted();

    if (source.naturalWidth !== image.naturalWidth || source.naturalHeight !== image.naturalHeight)
      throw Error("Image changed. Reload before cropping.");

    return source;
  } finally {
    URL.revokeObjectURL(url);
  }
}
