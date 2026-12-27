import { boundedText } from "./response.mjs";

const cookie = (request, key) =>
  request.headers
    .get("Cookie")
    ?.split(/;\s*/)
    .find((part) => part.startsWith(`${key}=`))
    ?.slice(key.length + 1);

function reply({ body, cookies, ...init }, values = {}, location) {
  const response = new Response(body, init);

  if (location) response.headers.set("Location", location);

  for (const { slot, name, suffix } of cookies)
    response.headers.append("Set-Cookie", `${name}=${values[slot] ?? ""}${suffix}`);

  return response;
}

const digest = async (value) => {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));

  return new Uint8Array(hash).toBase64({
    alphabet: "base64url",
    omitPadding: true,
  });
};

export async function identity(request, db, board) {
  if (!request.headers.has("Cookie")) return null;
  const { name, sql } = board.plan("session-plan", "identity");
  const token = cookie(request, name);

  return token
    ? db
        .prepare(sql)
        .bind(await digest(token), Date.now())
        .first()
    : null;
}

export async function logout(request, db, board) {
  const { name, sql, response } = board.plan("session-plan", "logout");
  await db
    .prepare(sql)
    .bind(await digest(cookie(request, name) || ""))
    .run();

  return reply(response);
}

export async function google(request, env, board, providerFetch = fetch) {
  const url = new URL(request.url);

  const login = board.plan("login-cookies", "");
  const read = (slot) => cookie(request, login.find((rule) => rule.slot === slot).name);
  const [expected, verifier, ...extra] = (read("state") || "").split(".");

  const single = (key) =>
    url.searchParams.getAll(key).length === 1 ? url.searchParams.get(key) : null;

  const code = single("code");

  const provider = board.plan(
    "sign-in",
    JSON.stringify({
      path: url.pathname,
      configured: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
      local: url.origin === env.APP_ORIGIN,
      code: Boolean(code),
      state: Boolean(expected && verifier && !extra.length && expected === single("state")),
      denied: url.searchParams.has("error"),
    }),
    single("return") || "/",
  );

  if (provider.status) return reply(provider);
  const client_id = env.GOOGLE_CLIENT_ID;
  const redirect_uri = env.APP_ORIGIN + provider.callback;

  if (provider.params) {
    const challengeVerifier = crypto.randomUUID() + crypto.randomUUID();
    const nonce = crypto.randomUUID();

    const params = new URLSearchParams({
      client_id,
      redirect_uri,
      ...provider.params,
      state: nonce,
      code_challenge: await digest(challengeVerifier),
    });

    return reply(
      provider.response,
      {
        state: `${nonce}.${challengeVerifier}`,
        destination: encodeURIComponent(provider.destination),
      },
      `${provider.endpoint}?${params}`,
    );
  }

  const signal = AbortSignal.timeout(provider.timeout);

  async function exchange(endpoint, options) {
    // workerd does not support redirect: "error". Return 3xx to boundedText,
    // which rejects non-2xx responses before reading the provider body.
    const response = await providerFetch(endpoint, { ...options, signal, redirect: "manual" });

    return JSON.parse(await boundedText(response, provider.limit));
  }

  const token = await exchange(provider.endpoint, {
    method: "POST",
    body: new URLSearchParams({
      client_id,
      redirect_uri,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      code,
      code_verifier: verifier,
      grant_type: provider.grant_type,
    }),
  }).catch(() => null);

  // Keep the bearer credential local and require the RFC 6750 token grammar.
  const bearer = token?.access_token;

  // oxlint-disable-next-line anti-slop/no-runtime-typeof -- Do not coerce JSON arrays or objects into credentials.
  if (typeof bearer !== "string" || !/^[a-zA-Z0-9._~+/-]+=*$/.test(bearer))
    return reply(provider.failure);

  const profile = await exchange(provider.profile, {
    headers: { Authorization: `Bearer ${bearer}` },
  }).catch(() => null);

  if (!profile) return reply(provider.failure);
  let destination = "/";

  try {
    destination = decodeURIComponent(read("destination") || "/");
  } catch {
    // A damaged optional return cookie must not interrupt a valid sign-in.
  }

  const { sub, name, picture } = profile;

  const plan = board.plan(
    "registration",
    JSON.stringify({ sub, name, picture }),
    destination,
    Date.now(),
  );

  if (plan.status) return reply(plan);
  const session = crypto.randomUUID() + crypto.randomUUID();
  const values = { ...plan.values, id: crypto.randomUUID(), digest: await digest(session) };
  await env.DB.batch(
    plan.statements.map(([sql, ...slots]) =>
      env.DB.prepare(sql).bind(...slots.map((slot) => values[slot])),
    ),
  );
  const target = new URL(plan.destination, url.origin);

  return reply(plan.response, { session }, target.origin === url.origin ? target.href : "/");
}
