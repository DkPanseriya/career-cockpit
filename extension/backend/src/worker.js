/**
 * Application Tracker backend.
 *
 * Exists for exactly one reason: Notion's REST OAuth has no PKCE, and Google's
 * "Web application" OAuth client needs its secret at the token endpoint. A
 * client secret cannot ship inside a browser extension, so the code->token
 * exchange (and Google's hourly refresh) happens here, and nothing else does.
 *
 * What this server deliberately does NOT do: proxy Notion or Sheets data
 * calls. Job titles and descriptions go from the user's browser straight to
 * the user's own Notion workspace or spreadsheet. They never transit this
 * Worker. That keeps us out of scope as a data processor and keeps the privacy
 * promise honest.
 *
 * Abuse guards on every route: the Origin allowlist (only our extension IDs),
 * POST only, a 16 KB body cap, and a per-IP-prefix rate limit kept in D1.
 */

const NOTION_TOKEN_URL = "https://api.notion.com/v1/oauth/token";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";

const JSON_HEADERS = { "Content-Type": "application/json" };

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function now() {
  return Math.floor(Date.now() / 1000);
}

function allowedOrigins(env) {
  return String(env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
}

function corsHeaders(request, env) {
  const origin = request.headers.get("Origin") || "";
  const allowed = allowedOrigins(env);
  const headers = {
    Vary: "Origin",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400"
  };
  if (origin && allowed.includes(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}

function json(body, status, request, env) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...JSON_HEADERS, ...corsHeaders(request, env) }
  });
}

function fail(message, status, request, env, extra = {}) {
  return json({ ok: false, error: message, ...extra }, status, request, env);
}

/** Reject requests that don't come from one of our extension builds. */
function originAllowed(request, env) {
  const allowed = allowedOrigins(env);
  if (!allowed.length) {
    return false;
  }
  const origin = request.headers.get("Origin");
  return Boolean(origin && allowed.includes(origin));
}

/**
 * The only redirect addresses we exchange codes for: Chrome's identity
 * redirect for one of the extension ids already in ALLOWED_ORIGINS, with the
 * provider as the path. Derived from the same setting, so there is one list.
 */
function redirectAllowed(redirectUri, provider, env) {
  if (typeof redirectUri !== "string") {
    return false;
  }
  return allowedOrigins(env).some((origin) => {
    const match = /^chrome-extension:\/\/([a-p]{32})$/.exec(origin);
    return Boolean(match) && redirectUri === `https://${match[1]}.chromiumapp.org/${provider}`;
  });
}

/** Parse a JSON body without letting a malformed one become a 500. */
async function readJson(request) {
  const length = Number(request.headers.get("Content-Length") || "0");
  if (length > 16384) {
    return null;
  }
  try {
    const body = await request.json();
    return body && typeof body === "object" ? body : null;
  } catch (error) {
    return null;
  }
}

/** Coarse IP grouping for abuse signals. We never store a full address. */
function ipPrefix(request) {
  const ip = request.headers.get("CF-Connecting-IP") || "";
  if (ip.includes(":")) {
    return ip.split(":").slice(0, 3).join(":");
  }
  return ip.split(".").slice(0, 2).join(".");
}

// ---------------------------------------------------------------------------
// Rate limiting (fixed window, per bucket)
// ---------------------------------------------------------------------------

async function rateLimit(env, bucket, limit, windowSeconds) {
  // Local dev bypass, so `wrangler dev` works before D1 is provisioned.
  // You're the only caller, so rate limiting is moot. Never deploy with it on.
  if (env.DEV_SKIP_RATE_LIMIT === "1") {
    return true;
  }

  const current = now();
  const windowStart = current - (current % windowSeconds);

  const row = await env.DB.prepare(
    "SELECT count, window_start FROM rate_limits WHERE bucket = ?"
  )
    .bind(bucket)
    .first();

  if (!row || row.window_start !== windowStart) {
    await env.DB.prepare(
      `INSERT INTO rate_limits (bucket, count, window_start) VALUES (?, 1, ?)
       ON CONFLICT(bucket) DO UPDATE SET count = 1, window_start = excluded.window_start`
    )
      .bind(bucket, windowStart)
      .run();
    return true;
  }

  if (row.count >= limit) {
    return false;
  }

  await env.DB.prepare(
    "UPDATE rate_limits SET count = count + 1 WHERE bucket = ?"
  )
    .bind(bucket)
    .run();
  return true;
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

/** Swap a Notion authorization code for an access token. */
async function handleNotionExchange(request, env) {
  const body = await readJson(request);
  if (!body) {
    return fail("Bad payload.", 400, request, env);
  }
  const { code, redirectUri } = body;

  if (!code || !redirectUri) {
    return fail("Missing authorization code.", 400, request, env);
  }

  if (!redirectAllowed(redirectUri, "notion", env)) {
    return fail("Redirect address not allowed.", 400, request, env);
  }

  if (!(await rateLimit(env, `oauth:${ipPrefix(request)}`, 30, 3600))) {
    return fail("Too many requests.", 429, request, env);
  }

  const clientId = env.NOTION_CLIENT_ID;
  const clientSecret = env.NOTION_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    return fail("Server is not configured for Notion OAuth.", 500, request, env);
  }

  const basic = btoa(`${clientId}:${clientSecret}`);
  const res = await fetch(NOTION_TOKEN_URL, {
    method: "POST",
    headers: {
      Authorization: `Basic ${basic}`,
      "Content-Type": "application/json",
      "Notion-Version": env.NOTION_VERSION
    },
    body: JSON.stringify({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri
    }),
    // Critical: Cloudflare forwards Authorization across cross-host redirects
    // when following them. Our client secret must never leave api.notion.com.
    redirect: "manual"
  });

  const payload = await res.json().catch(() => null);
  if (!res.ok || !payload || !payload.access_token) {
    const detail = (payload && (payload.error_description || payload.error)) || "";
    return fail(`Notion rejected the connection. ${detail}`.trim(), 502, request, env);
  }

  // Hand back only what the extension needs. Notion historically issues
  // non-expiring tokens, but newer connections may return refresh_token /
  // expires_in -- pass them through so the client can handle both.
  return json(
    {
      ok: true,
      accessToken: payload.access_token,
      refreshToken: payload.refresh_token || null,
      expiresIn: payload.expires_in || null,
      workspaceName: payload.workspace_name || "",
      workspaceIcon: payload.workspace_icon || "",
      workspaceId: payload.workspace_id || "",
      botId: payload.bot_id || ""
    },
    200,
    request,
    env
  );
}

/**
 * Google OAuth, same shape as the Notion exchange: swap the authorization code
 * for tokens using the client secret. PKCE is required as well, so a stolen
 * code is useless without the verifier the extension generated.
 */
async function handleGoogleExchange(request, env) {
  const body = await readJson(request);
  if (!body) {
    return fail("Bad payload.", 400, request, env);
  }
  const { code, codeVerifier, redirectUri } = body;

  if (!code || !redirectUri || !codeVerifier) {
    return fail("Missing authorization code.", 400, request, env);
  }

  if (!redirectAllowed(redirectUri, "google", env)) {
    return fail("Redirect address not allowed.", 400, request, env);
  }

  if (!(await rateLimit(env, `goauth:${ipPrefix(request)}`, 30, 3600))) {
    return fail("Too many requests.", 429, request, env);
  }

  const payload = await googleToken(env, {
    grant_type: "authorization_code",
    code,
    code_verifier: codeVerifier,
    redirect_uri: redirectUri
  });

  if (!payload.ok) {
    return fail(payload.error, 502, request, env);
  }

  if (!payload.data.refresh_token) {
    // Without a refresh token the connection dies in an hour. This happens when
    // the user has authorised before and Google skips the consent screen, so we
    // send prompt=consent -- but say something useful if it still occurs.
    return fail(
      "Google did not return a refresh token. Remove this app at myaccount.google.com/permissions and reconnect.",
      502,
      request,
      env
    );
  }

  return json(
    {
      ok: true,
      accessToken: payload.data.access_token,
      refreshToken: payload.data.refresh_token,
      expiresIn: payload.data.expires_in || 3600
    },
    200,
    request,
    env
  );
}

/** Mint a fresh access token. Runs about hourly per connected user. */
async function handleGoogleRefresh(request, env) {
  const body = await readJson(request);
  if (!body) {
    return fail("Bad payload.", 400, request, env);
  }
  const { refreshToken } = body;

  if (!refreshToken) {
    return fail("Missing refresh token.", 400, request, env);
  }

  if (!(await rateLimit(env, `grefresh:${ipPrefix(request)}`, 120, 3600))) {
    return fail("Too many requests.", 429, request, env);
  }

  const payload = await googleToken(env, {
    grant_type: "refresh_token",
    refresh_token: refreshToken
  });

  if (!payload.ok) {
    // A revoked or expired refresh token is a 400 from Google. Tell the client
    // to start over rather than retry forever.
    return fail(payload.error, payload.invalidGrant ? 401 : 502, request, env);
  }

  return json(
    {
      ok: true,
      accessToken: payload.data.access_token,
      expiresIn: payload.data.expires_in || 3600
    },
    200,
    request,
    env
  );
}

async function googleToken(env, params) {
  const clientId = env.GOOGLE_CLIENT_ID;
  const clientSecret = env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    return { ok: false, error: "Server is not configured for Google." };
  }

  const bodyParams = new URLSearchParams({
    ...params,
    client_id: clientId,
    client_secret: clientSecret
  });

  const res = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: bodyParams.toString(),
    redirect: "manual"
  });

  const data = await res.json().catch(() => null);
  if (!res.ok || !data || !data.access_token) {
    const reason = (data && (data.error_description || data.error)) || "unknown error";
    return {
      ok: false,
      invalidGrant: Boolean(data && data.error === "invalid_grant"),
      error: `Google rejected the connection: ${reason}`
    };
  }

  return { ok: true, data };
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

const ROUTES = {
  "/notion/exchange": handleNotionExchange,
  "/google/exchange": handleGoogleExchange,
  "/google/refresh": handleGoogleRefresh
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(request, env) });
    }

    if (url.pathname === "/health") {
      return json({ ok: true }, 200, request, env);
    }

    const handler = ROUTES[url.pathname];
    if (!handler) {
      return fail("Not found.", 404, request, env);
    }
    if (request.method !== "POST") {
      return fail("Method not allowed.", 405, request, env);
    }
    if (!originAllowed(request, env)) {
      return fail("Forbidden origin.", 403, request, env);
    }

    try {
      return await handler(request, env);
    } catch (error) {
      // Never leak stack traces or upstream bodies to the client.
      console.error(`${url.pathname} failed:`, error && error.message);
      return fail("Something went wrong. Please try again.", 500, request, env);
    }
  }
};
