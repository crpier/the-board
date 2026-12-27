// Service responses may stream without a declared length. Stop reading as
// soon as the bound supplied by Blood is exceeded.
export async function boundedText(response, limit) {
  if (!response.ok || !response.body || Number(response.headers.get("content-length")) > limit) {
    await response.body?.cancel();
    throw Error("Service response unavailable");
  }

  const decoder = new globalThis.TextDecoder("utf-8", { fatal: true });
  let text = "";
  let size = 0;

  for await (const chunk of response.body) {
    size += chunk.byteLength;

    if (size > limit) throw Error("Service response too large");
    text += decoder.decode(chunk, { stream: true });
  }

  return text + decoder.decode();
}
