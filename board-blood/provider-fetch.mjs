export function forwardModel(request, env, board, send) {
  const { origin, pathname, search } = new URL(request.url);

  const { refuse, forward } = board.plan(
    "provider",
    JSON.stringify({
      origin,
      path: pathname,
      method: request.method,
      model: env.MODEL ?? "",
      query: Boolean(search),
      configured: Boolean(env.GEMINI_API_KEY),
    }),
  );

  if (refuse) return new Response(null, refuse);
  const headers = new Headers();

  for (const name of forward.headers) {
    if (request.headers.has(name)) headers.set(name, request.headers.get(name));
  }

  headers.set(forward.credential, env.GEMINI_API_KEY);

  return send(forward.target + search, {
    ...forward.init,
    headers,
    body: request.body,
    signal: request.signal,
  });
}
