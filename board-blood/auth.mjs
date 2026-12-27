import { boundedText } from "./response.mjs";

const cookie = (request, key) =>
  request.headers
    .get("Cookie")
    ?.split(/;\s*/)
    .find((part) => part.startsWith(`${key}=`))
    ?.slice(key.length + 1);

function cookies(board, event) {
  const rules = JSON.parse(board("cookies", event));

  return {
    read(request, slot) {
      return cookie(request, rules.find((rule) => rule.slot === slot).name);
    },
    apply(response, values = {}) {
      for (const { slot, name, suffix } of rules)
        response.headers.append("Set-Cookie", `${name}=${values[slot] ?? ""}${suffix}`);

      return response;
    },
  };
}

const digest = async (value) => {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));

  return new Uint8Array(hash).toBase64({
    alphabet: "base64url",
    omitPadding: true,
  });
};

function redirect(location) {
  return new Response(null, {
    status: 303,
    headers: {
      Location: location,
      "Cache-Control": "no-store",
    },
  });
}

export async function identity(request, db, board) {
  if (!request.headers.has("Cookie")) return null;
  const token = cookie(request, board("cookies", "session"));

  if (!token) return null;

  return db
    .prepare(board("query", "identity"))
    .bind(await digest(token), Date.now())
    .first();
}

export async function logout(request, db, board) {
  const policy = cookies(board, "logout");
  await db
    .prepare(board("query", "logout"))
    .bind(await digest(policy.read(request, "session") || ""))
    .run();

  return policy.apply(Response.json({}));
}

export async function google(request, env, board, providerFetch = fetch) {
  const url = new URL(request.url);

  const login = cookies(board, "login");
  const [expected, verifier, ...extra] = (login.read(request, "state") || "").split(".");

  const single = (key) =>
    url.searchParams.getAll(key).length === 1 ? url.searchParams.get(key) : null;

  const code = single("code");

  const operation = board(
    "sign-in",
    JSON.stringify({
      path: url.pathname,
      configured: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
      local: url.origin === env.APP_ORIGIN,
      code: Boolean(code),
      state: Boolean(expected && verifier && !extra.length && expected === single("state")),
      denied: url.searchParams.has("error"),
    }),
  );

  const denied = new Response("Sign-in failed", { status: 403 });

  if (operation === "403") return denied;

  if (operation === "503")
    return new Response("Google sign-in is not configured.", { status: 503 });
  const provider = JSON.parse(operation);
  const client_id = env.GOOGLE_CLIENT_ID;
  const redirect_uri = `${env.APP_ORIGIN}/callback`;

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

    const target = single("return") || "/";

    const path = board("login-destination", target);

    return login.apply(redirect(`${provider.endpoint}?${params}`), {
      state: `${nonce}.${challengeVerifier}`,
      destination: encodeURIComponent(path),
    });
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
  if (typeof bearer !== "string" || !/^[a-zA-Z0-9._~+/-]+=*$/.test(bearer)) return denied;

  const profile = await exchange(provider.profile, {
    headers: { Authorization: `Bearer ${bearer}` },
  }).catch(() => null);

  if (!profile) return denied;
  const { sub, name, picture } = profile;

  const plan = board(
    "registration",
    JSON.stringify(sub ?? null),
    JSON.stringify(name ?? null),
    JSON.stringify(picture ?? null),
  );

  if (plan === "denied") return denied;
  const { avatar, lifetime, name: display, statements } = JSON.parse(plan);
  const secret = crypto.randomUUID() + crypto.randomUUID();

  const values = {
    id: crypto.randomUUID(),
    sub,
    name: display,
    avatar,
    digest: await digest(secret),
    expires: Date.now() + lifetime * 1000,
  };

  await env.DB.batch(
    statements.map(([action, ...slots]) =>
      env.DB.prepare(board("query", action)).bind(...slots.map((slot) => values[slot])),
    ),
  );

  let destination = "/";

  try {
    destination = decodeURIComponent(login.read(request, "destination") || "/");
  } catch {
    // A damaged optional return cookie must not interrupt a valid sign-in.
  }

  const target = new URL(board("login-destination", destination), url.origin);

  return cookies(board, "authenticated").apply(
    redirect(target.origin === url.origin ? target.href : "/"),
    { session: secret },
  );
}
