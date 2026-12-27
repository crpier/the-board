export function forwardModel(request, env, board, send) {
  const url = new URL(request.url);

  const plan = board(
    "provider",
    url.origin,
    request.method,
    url.pathname,
    env.MODEL ?? "",
    String(Boolean(url.search)),
    String(Boolean(env.GEMINI_API_KEY)),
  );

  if (!plan.startsWith("{")) return new Response(null, { status: Number(plan) });
  const { target, headers: allowed } = JSON.parse(plan);
  const headers = new Headers();

  for (const name of allowed) {
    if (request.headers.has(name)) headers.set(name, request.headers.get(name));
  }

  headers.set("x-goog-api-key", env.GEMINI_API_KEY);

  return send(target + url.search, {
    method: request.method,
    headers,
    body: request.body,
    redirect: "error",
    signal: request.signal,
  });
}
