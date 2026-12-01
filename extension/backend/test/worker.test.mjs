import { pathToFileURL, fileURLToPath } from "node:url";
import path from "node:path";
import initSqlJs from "sql.js";
import fs from "node:fs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const worker = (await import(pathToFileURL(path.join(root, "src/worker.js")).href)).default;

const SQL = await initSqlJs();
const db = new SQL.Database();
db.run(fs.readFileSync(path.join(root, "schema.sql"), "utf8"));

// Minimal D1 shim over sql.js
function makeD1(database) {
  return {
    prepare(sql) {
      let params = [];
      const api = {
        bind(...args) {
          params = args;
          return api;
        },
        async first() {
          const stmt = database.prepare(sql);
          stmt.bind(params);
          const row = stmt.step() ? stmt.getAsObject() : null;
          stmt.free();
          return row;
        },
        async run() {
          const stmt = database.prepare(sql);
          stmt.bind(params);
          stmt.step();
          stmt.free();
          return { success: true };
        }
      };
      return api;
    }
  };
}

const EXT_ID = "abcdefghijklmnopabcdefghijklmnop";
const ORIGIN = `chrome-extension://${EXT_ID}`;
const NOTION_REDIRECT = `https://${EXT_ID}.chromiumapp.org/notion`;
const GOOGLE_REDIRECT = `https://${EXT_ID}.chromiumapp.org/google`;

const env = {
  DB: makeD1(db),
  ALLOWED_ORIGINS: ORIGIN,
  NOTION_CLIENT_ID: "client-id-123",
  NOTION_CLIENT_SECRET: "super-secret",
  NOTION_VERSION: "2026-03-11",
  GOOGLE_CLIENT_ID: "gid",
  GOOGLE_CLIENT_SECRET: "gsecret"
};

// ---- Stub upstreams -------------------------------------------------------
const calls = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, opts) => {
  const u = String(url);
  calls.push({ url: u, redirect: opts?.redirect, headers: opts?.headers, body: opts?.body });

  if (u.includes("oauth2.googleapis.com/token")) {
    const body = new URLSearchParams(opts.body);
    if (body.get("grant_type") === "refresh_token") {
      if (body.get("refresh_token") === "DEAD") {
        return new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 });
      }
      return new Response(JSON.stringify({ access_token: "g-access-2", expires_in: 3599 }), { status: 200 });
    }
    if (body.get("code") === "NO-REFRESH") {
      return new Response(JSON.stringify({ access_token: "g-access", expires_in: 3599 }), { status: 200 });
    }
    return new Response(
      JSON.stringify({ access_token: "g-access", refresh_token: "g-refresh", expires_in: 3599 }),
      { status: 200 }
    );
  }

  if (u.includes("api.notion.com/v1/oauth/token")) {
    return new Response(
      JSON.stringify({
        access_token: "notion-tok-xyz",
        workspace_name: "My Workspace",
        workspace_id: "ws-1",
        bot_id: "bot-1"
      }),
      { status: 200 }
    );
  }

  throw new Error("unexpected fetch: " + u);
};

// ---- Test helpers ---------------------------------------------------------
let pass = 0;
let failCount = 0;

function check(name, cond, detail = "") {
  if (cond) {
    pass += 1;
    console.log(`  PASS  ${name}`);
  } else {
    failCount += 1;
    console.log(`  FAIL  ${name} ${detail}`);
  }
}

function post(path, body, origin = ORIGIN, ip = "203.0.113.7") {
  const headers = { "Content-Type": "application/json", "CF-Connecting-IP": ip };
  if (origin) headers.Origin = origin;
  const payload = JSON.stringify(body);
  headers["Content-Length"] = String(Buffer.byteLength(payload));
  return new Request(`https://api.test${path}`, { method: "POST", headers, body: payload });
}

const NOTION_BODY = { code: "auth-code", redirectUri: NOTION_REDIRECT };

console.log("\n--- origin / method guards ---");
calls.length = 0;
let r = await worker.fetch(post("/notion/exchange", NOTION_BODY, null), env);
check("missing Origin -> 403", r.status === 403);

r = await worker.fetch(post("/notion/exchange", NOTION_BODY, "https://evil.com"), env);
check("disallowed Origin -> 403 on notion exchange", r.status === 403);

r = await worker.fetch(
  post("/google/exchange", { code: "c", codeVerifier: "v", redirectUri: "u" }, "chrome-extension://someotherextensionid0000000000"),
  env
);
check("other extension's Origin -> 403 on google exchange", r.status === 403);

r = await worker.fetch(post("/google/refresh", { refreshToken: "g-refresh" }, "https://evil.com"), env);
check("disallowed Origin -> 403 on google refresh", r.status === 403);
check("refused origins never reached Notion or Google", calls.length === 0, JSON.stringify(calls));

r = await worker.fetch(post("/notion/exchange", NOTION_BODY), { ...env, ALLOWED_ORIGINS: "" });
check("empty allowlist refuses everyone (fails closed)", r.status === 403);

r = await worker.fetch(
  new Request("https://api.test/notion/exchange", { method: "GET", headers: { Origin: ORIGIN } }),
  env
);
check("GET -> 405", r.status === 405);

r = await worker.fetch(post("/nope", {}), env);
check("unknown route -> 404", r.status === 404);

for (const gone of ["/license/activate", "/license/validate", "/telemetry"]) {
  r = await worker.fetch(post(gone, { host: "x.com" }), env);
  check(`removed route ${gone} -> 404`, r.status === 404, `got ${r.status}`);
}

r = await worker.fetch(
  new Request("https://api.test/notion/exchange", { method: "OPTIONS", headers: { Origin: ORIGIN } }),
  env
);
check("OPTIONS preflight -> 204", r.status === 204);
check("preflight has CORS origin", r.headers.get("Access-Control-Allow-Origin") === ORIGIN);

r = await worker.fetch(
  new Request("https://api.test/notion/exchange", { method: "OPTIONS", headers: { Origin: "https://evil.com" } }),
  env
);
check("preflight from foreign origin gets no CORS grant", r.headers.get("Access-Control-Allow-Origin") === null);

r = await worker.fetch(new Request("https://api.test/health"), env);
check("/health -> 200", r.status === 200);

console.log("\n--- payload validation ---");
r = await worker.fetch(
  new Request("https://api.test/notion/exchange", {
    method: "POST",
    headers: { Origin: ORIGIN, "Content-Type": "application/json", "Content-Length": "3" },
    body: "{{{"
  }),
  env
);
check("malformed JSON -> 400 not 500", r.status === 400, `got ${r.status}`);

const big = JSON.stringify({ code: "x".repeat(20000), redirectUri: "u" });
r = await worker.fetch(
  new Request("https://api.test/notion/exchange", {
    method: "POST",
    headers: { Origin: ORIGIN, "Content-Type": "application/json", "Content-Length": String(big.length) },
    body: big
  }),
  env
);
check("oversized body -> 400", r.status === 400, `got ${r.status}`);

r = await worker.fetch(post("/notion/exchange", { redirectUri: "u" }), env);
check("notion exchange without code -> 400", r.status === 400);

console.log("\n--- notion exchange answers without any licence ---");
calls.length = 0;
r = await worker.fetch(post("/notion/exchange", NOTION_BODY), env);
let j = await r.json();
check("exchange with no licence fields -> 200", r.status === 200, `got ${r.status} ${JSON.stringify(j)}`);
check("returns access token", j.accessToken === "notion-tok-xyz");
check("returns workspace name", j.workspaceName === "My Workspace");
check("client secret NOT in response", !JSON.stringify(j).includes("super-secret"));

const notionCall = calls.find((c) => c.url.includes("notion.com"));
check("notion call used redirect:manual", notionCall?.redirect === "manual");
check("notion call sent Basic auth", String(notionCall?.headers?.Authorization || "").startsWith("Basic "));
check("notion call sent Notion-Version 2026-03-11", notionCall?.headers?.["Notion-Version"] === "2026-03-11");
check(
  "only Notion was called (no licence server)",
  calls.length === 1 && calls[0].url.startsWith("https://api.notion.com/"),
  JSON.stringify(calls.map((c) => c.url))
);

r = await worker.fetch(post("/notion/exchange", NOTION_BODY, ORIGIN, "198.51.100.1"), { ...env, NOTION_CLIENT_SECRET: undefined });
check("missing Notion secret -> 500", r.status === 500);

console.log("\n--- google oauth answers without any licence ---");
r = await worker.fetch(post("/google/exchange", { code: "c", redirectUri: "u" }), env);
check("google exchange requires PKCE verifier", r.status === 400);

calls.length = 0;
r = await worker.fetch(post("/google/exchange", { code: "c", codeVerifier: "v", redirectUri: GOOGLE_REDIRECT }), env);
j = await r.json();
check("google exchange -> 200", r.status === 200, `${r.status} ${JSON.stringify(j)}`);
check("returns access + refresh token", j.accessToken === "g-access" && j.refreshToken === "g-refresh");
check("google client secret not echoed", !JSON.stringify(j).includes("gsecret"));
const gCall = calls.find((c) => c.url.includes("googleapis"));
check("google token call uses redirect:manual", gCall?.redirect === "manual");
check("google token call sent code_verifier", new URLSearchParams(gCall?.body ?? "").get("code_verifier") === "v");

r = await worker.fetch(post("/google/exchange", { code: "NO-REFRESH", codeVerifier: "v", redirectUri: GOOGLE_REDIRECT }), env);
j = await r.json();
check("missing refresh token -> actionable error", r.status === 502 && /permissions/.test(j.error), JSON.stringify(j));

r = await worker.fetch(post("/google/refresh", { refreshToken: "g-refresh" }), env);
j = await r.json();
check("google refresh -> new access token", r.status === 200 && j.accessToken === "g-access-2");

r = await worker.fetch(post("/google/refresh", { refreshToken: "DEAD" }), env);
check("revoked refresh token -> 401 (reconnect)", r.status === 401, `got ${r.status}`);

r = await worker.fetch(post("/google/refresh", {}), env);
check("refresh without token -> 400", r.status === 400);

console.log("\n--- redirect address guard ---");
calls.length = 0;
r = await worker.fetch(post("/notion/exchange", NOTION_BODY, ORIGIN, "198.51.100.20"), env);
check("allowed notion redirect (our id, /notion) -> 200", r.status === 200, `got ${r.status}`);
r = await worker.fetch(
  post("/google/exchange", { code: "c", codeVerifier: "v", redirectUri: GOOGLE_REDIRECT }, ORIGIN, "198.51.100.20"),
  env
);
check("allowed google redirect (our id, /google) -> 200", r.status === 200, `got ${r.status}`);
check("allowed redirects reached the provider", calls.length === 2, `calls=${calls.length}`);

calls.length = 0;
const refusedNotion = [
  ["foreign host", "https://evil.example/notion"],
  ["another extension id", "https://ponmlkjihgfedcbaponmlkjihgfedcba.chromiumapp.org/notion"],
  ["wrong provider path", GOOGLE_REDIRECT],
  ["plain http", `http://${EXT_ID}.chromiumapp.org/notion`],
  ["extra path", `${NOTION_REDIRECT}/x`],
  ["query string", `${NOTION_REDIRECT}?next=https://evil.example`],
  ["lookalike suffix host", `https://${EXT_ID}.chromiumapp.org.evil.example/notion`],
  ["not a string", ["https://x"]]
];
for (const [label, redirectUri] of refusedNotion) {
  r = await worker.fetch(post("/notion/exchange", { code: "c", redirectUri }, ORIGIN, "198.51.100.21"), env);
  const body = await r.json();
  check(`notion refuses ${label} -> 400`, r.status === 400 && /Redirect/.test(body.error), `got ${r.status} ${body.error}`);
}
r = await worker.fetch(
  post("/google/exchange", { code: "c", codeVerifier: "v", redirectUri: "https://evil.example/google" }, ORIGIN, "198.51.100.21"),
  env
);
check("google refuses a foreign redirect -> 400", r.status === 400, `got ${r.status}`);
r = await worker.fetch(
  post("/google/exchange", { code: "c", codeVerifier: "v", redirectUri: NOTION_REDIRECT }, ORIGIN, "198.51.100.21"),
  env
);
check("google refuses the notion path -> 400", r.status === 400, `got ${r.status}`);
check("refused redirects never reached Notion or Google", calls.length === 0, JSON.stringify(calls.map((c) => c.url)));

const TWO_IDS = `${ORIGIN}, chrome-extension://ponmlkjihgfedcbaponmlkjihgfedcba`;
r = await worker.fetch(
  post("/notion/exchange", { code: "c", redirectUri: "https://ponmlkjihgfedcbaponmlkjihgfedcba.chromiumapp.org/notion" }, ORIGIN, "198.51.100.23"),
  { ...env, ALLOWED_ORIGINS: TWO_IDS }
);
check("redirect for a second allowed id passes", r.status === 200, `got ${r.status}`);

console.log("\n--- rate limit still applies ---");
calls.length = 0;
let lastStatus = 0;
for (let i = 0; i < 31; i += 1) {
  r = await worker.fetch(post("/notion/exchange", NOTION_BODY, ORIGIN, "192.0.2.50"), env);
  lastStatus = r.status;
}
check("31st notion exchange in an hour from one prefix -> 429", lastStatus === 429, `got ${lastStatus}`);
check("rate-limited call did not reach Notion", calls.length === 30, `calls=${calls.length}`);

r = await worker.fetch(post("/notion/exchange", NOTION_BODY, ORIGIN, "192.1.2.50"), env);
check("another prefix is not affected", r.status === 200, `got ${r.status}`);

const stored = db.exec("SELECT bucket FROM rate_limits")[0];
check(
  "rate limiter stores only a coarse prefix",
  stored.values.every(([bucket]) => !/\d+\.\d+\.\d+\.\d+/.test(bucket)),
  JSON.stringify(stored.values)
);

console.log("\n--- dev bypass skips D1 ---");
const brokenDb = {
  prepare() {
    throw new Error("D1 not provisioned");
  }
};
r = await worker.fetch(post("/notion/exchange", NOTION_BODY), { ...env, DB: brokenDb, DEV_SKIP_RATE_LIMIT: "1" });
check("DEV_SKIP_RATE_LIMIT: exchange works without D1", r.status === 200, `got ${r.status}`);
r = await worker.fetch(post("/notion/exchange", NOTION_BODY), { ...env, DB: brokenDb });
check("without the bypass a broken D1 fails closed (500)", r.status === 500, `got ${r.status}`);

globalThis.fetch = realFetch;
console.log(`\n${pass} passed, ${failCount} failed\n`);
process.exit(failCount ? 1 : 0);
