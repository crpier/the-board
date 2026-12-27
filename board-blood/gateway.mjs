export default {
  fetch(request, env) {
    if (new URL(request.url).origin !== env.APP_ORIGIN) return new Response(null, { status: 404 });

    return env.BOARD.fetch(request);
  },
};
