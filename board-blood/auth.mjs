import { bindD1 } from "./platform/cloudflare.mjs";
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

const secret = () => crypto.randomUUID() + crypto.randomUUID();

// Native handles and credentials stay request-local. A Response terminates
// the request; otherwise the result is the viewer for the board handler.
export async function authenticate(request, env, board, send = fetch) {
  const url = new URL(request.url);

  const { reject, logout, identify, google } = board.message("entry", {
    method: request.method,
    path: url.pathname,
    sameOrigin: request.headers.get("Origin") === url.origin,
    hasCookie: request.headers.has("Cookie"),
  });

  if (reject) return new Response(reject.message, reject);

  if (google) return oauth(url, request, google, env, board, send);
  const session = identify ?? logout;

  if (!session) return null;
  const token = cookie(request, session.cookie);

  if (identify && !token) return null;

  const query = bindD1(env.DB, session.statement, {
    digest: await digest(token || ""),
    now: Date.now(),
  });

  if (identify) return query.first();
  await query.run();

  return reply(logout.response);
}

async function oauth(url, request, cookies, env, board, send) {
  const parts = (cookie(request, cookies.state) || "").split(".");
  const [expected, code_verifier] = parts;

  const single = (key) => {
    const values = url.searchParams.getAll(key);

    return values.length === 1 ? values[0] : null;
  };

  const code = single("code");
  const { GOOGLE_CLIENT_ID: client_id, GOOGLE_CLIENT_SECRET: client_secret } = env;

  const { refuse, authorize, exchange } = board.message("sign-in", {
    path: url.pathname,
    configured: Boolean(client_id && client_secret),
    local: url.origin === env.APP_ORIGIN,
    code: Boolean(code),
    matches: Boolean(expected && code_verifier && expected === single("state")),
    parts: parts.length,
    denied: url.searchParams.has("error"),
    destination: single("return") || "/",
  });

  if (refuse) return reply(refuse.response);
  const redirect_uri = env.APP_ORIGIN + (authorize ?? exchange).callback;
  const form = (fields) => new URLSearchParams({ client_id, redirect_uri, ...fields });

  if (authorize) {
    const verifier = secret();
    const state = crypto.randomUUID();

    const params = form({ ...authorize.params, state, code_challenge: await digest(verifier) });

    return reply(
      authorize.response,
      { state: `${state}.${verifier}`, destination: authorize.destination },
      `${authorize.endpoint}?${params}`,
    );
  }

  const signal = AbortSignal.timeout(exchange.timeout);

  async function read({ endpoint, ...init }, options) {
    const response = await send(endpoint, { ...init, ...options, signal });

    return JSON.parse(await boundedText(response, exchange.limit));
  }

  let profile;

  try {
    const body = form({ client_secret, code, code_verifier, grant_type: exchange.grant_type });

    const token = await read(exchange.token, { body });
    const bearer = token?.access_token;

    // oxlint-disable-next-line anti-slop/no-runtime-typeof -- Never coerce credentials into RFC 6750 tokens.
    if (typeof bearer !== "string" || !/^[a-zA-Z0-9._~+/-]+=*$/.test(bearer))
      return reply(exchange.failure);
    profile = await read(exchange.profile, { headers: { Authorization: `Bearer ${bearer}` } });
  } catch {
    return reply(exchange.failure);
  }

  const { sub, name, picture } = profile ?? {};

  const { refuse: failure, issue } = board.message("registration", {
    profileJson: JSON.stringify({ sub, name, picture }),
    destination: cookie(request, cookies.destination) ?? "",
    now: Date.now(),
  });

  if (failure) return reply(failure.response);
  const session = secret();
  const values = { ...issue.values, id: crypto.randomUUID(), digest: await digest(session) };
  await env.DB.batch(issue.statements.map((statement) => bindD1(env.DB, statement, values)));
  const target = new URL(issue.destination, url.origin);

  return reply(issue.response, { session }, target.origin === url.origin ? target.href : "/");
}
