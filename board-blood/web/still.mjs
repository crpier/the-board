import { untilAbort } from "./editor-session.mjs";

function* records(xml) {
  const nodes = xml.createTreeWalker(
    xml,
    NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_PROCESSING_INSTRUCTION,
  );

  while (nodes.nextNode()) {
    yield nodes.currentNode;
    yield* nodes.currentNode.attributes ?? [];
  }
}

// DOMParser resolves namespaces and XML escapes before Blood checks names.
function svg(board, bytes, type) {
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);

  const xml = new DOMParser().parseFromString(text, "image/svg+xml");
  const root = xml.documentElement;
  const box = root.getAttribute("viewBox");

  if (
    !board.plan(
      "artwork-document",
      type,
      root.localName,
      root.getAttribute("width") ?? "",
      root.getAttribute("height") ?? "",
      ...(box === null ? [] : [box]),
    )
  )
    return null;

  // Stream XML records in batches so a large drawing needn't fit in one
  // Wasm bridge call. Keep attribute values intact for reference checks.
  const batch = [];
  let length = 0;

  for (const { nodeType, namespaceURI, localName = "", value = "" } of records(xml)) {
    const size = (namespaceURI?.length ?? 0) + localName.length + value.length;

    if (batch.length && (batch.length >= 1024 || length + size > 65536)) {
      if (!board.plan("artwork", ...batch)) return null;
      batch.length = 0;
      length = 0;
    }

    batch.push(nodeType, namespaceURI ?? "", localName, value);
    length += size;
  }

  if (!board.plan("artwork", ...batch)) return null;

  return new Blob([new XMLSerializer().serializeToString(root)], { type: "image/svg+xml" });
}

export async function readStill(board, image, signal) {
  const response = await fetch(image.currentSrc || image.src, { signal });

  if (!response.ok) throw Error("Couldn’t load the image. Try again.");
  const bytes = new Uint8Array(await response.arrayBuffer());
  const mime = board.cropSource(bytes);

  const blob =
    mime === "image/svg+xml"
      ? svg(board, bytes, response.headers.get("content-type") ?? "")
      : mime && new Blob([bytes], { type: mime });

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
