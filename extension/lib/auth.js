/**
 * Notion OAuth.
 *
 * Two things drive this design:
 *
 * 1. Notion's REST OAuth has no PKCE. The token exchange requires HTTP Basic
 *    auth with the client secret, which cannot ship in an extension. So the
 *    exchange is delegated to our Worker, which holds the secret and does
 *    nothing else.
 *    (Do not be misled by search results claiming Notion requires PKCE -- those
 *    describe Notion's separate MCP OAuth, a different endpoint entirely.)
 *
 * 2. `launchWebAuthFlow` must run in the service worker, not the popup. Opening
 *    the auth window steals focus, Chrome closes the popup, and a flow started
 *    there dies with it. The popup asks the worker to run the flow and then
 *    watches storage for the result.
 */

import { CONFIG, STORAGE_KEYS } from "./config.js";

const AUTHORIZE_URL = "https://api.notion.com/v1/oauth/authorize";

function storageSet(items) {
  return new Promise((resolve) => chrome.storage.local.set(items, resolve));
}

function storageGet(keys) {
  return new Promise((resolve) => chrome.storage.local.get(keys, resolve));
}

export function getRedirectUri() {
  // Produces https://<extension-id>.chromiumapp.org/notion
  // This exact string must be registered in the Notion integration settings.
  return chrome.identity.getRedirectURL("notion");
}

function buildAuthorizeUrl(state) {
  const params = new URLSearchParams({
    client_id: CONFIG.NOTION_CLIENT_ID,
    response_type: "code",
    owner: "user",
    redirect_uri: getRedirectUri(),
    state
  });
  return `${AUTHORIZE_URL}?${params.toString()}`;
}

/**
 * Run the full connect flow. Must be called from the service worker.
 * Returns { workspaceName } on success, throws with a human message otherwise.
 */
export async function connectNotion() {
  const state = crypto.randomUUID();

  let redirectUrl;
  try {
    redirectUrl = await chrome.identity.launchWebAuthFlow({
      url: buildAuthorizeUrl(state),
      interactive: true
    });
  } catch (error) {
    // Chrome reports a user-closed window as an error. That is not a fault.
    const message = String((error && error.message) || "");
    if (/closed|cancel/i.test(message)) {
      throw new Error("Connection cancelled.");
    }
    throw new Error("Could not open the Notion authorization window.");
  }

  if (!redirectUrl) {
    throw new Error("Connection cancelled.");
  }

  const returned = new URL(redirectUrl);
  const error = returned.searchParams.get("error");
  if (error) {
    throw new Error(
      error === "access_denied" ? "You declined access." : `Notion returned: ${error}`
    );
  }

  // Guards against another page tricking us into consuming its code.
  if (returned.searchParams.get("state") !== state) {
    throw new Error("Authorization response did not match the request.");
  }

  const code = returned.searchParams.get("code");
  if (!code) {
    throw new Error("Notion did not return an authorization code.");
  }

  const res = await fetch(`${CONFIG.API_BASE}/notion/exchange`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code, redirectUri: getRedirectUri() })
  });

  const payload = await res.json().catch(() => null);
  if (!res.ok || !payload || payload.ok !== true) {
    throw new Error((payload && payload.error) || "Could not complete the Notion connection.");
  }

  const items = {
    [STORAGE_KEYS.notionToken]: payload.accessToken,
    [STORAGE_KEYS.workspaceName]: payload.workspaceName || "your workspace"
  };

  // Notion has historically issued non-expiring tokens, but newer connections
  // may return a refresh token. Store whatever we get so both work.
  if (payload.refreshToken) {
    items[STORAGE_KEYS.notionRefreshToken] = payload.refreshToken;
  }
  if (payload.expiresIn) {
    items[STORAGE_KEYS.notionTokenExpiresAt] = Date.now() + Number(payload.expiresIn) * 1000;
  }

  await storageSet(items);
  return { workspaceName: items[STORAGE_KEYS.workspaceName] };
}

export async function getNotionToken() {
  const data = await storageGet([STORAGE_KEYS.notionToken]);
  return data[STORAGE_KEYS.notionToken] || "";
}

export async function isConnected() {
  return Boolean(await getNotionToken());
}

/** Forget the Notion workspace and the database chosen in it. */
export async function disconnectNotion() {
  await new Promise((resolve) =>
    chrome.storage.local.remove(
      [
        STORAGE_KEYS.notionToken,
        STORAGE_KEYS.notionRefreshToken,
        STORAGE_KEYS.notionTokenExpiresAt,
        STORAGE_KEYS.workspaceName,
        STORAGE_KEYS.databaseId,
        STORAGE_KEYS.dataSourceId
      ],
      resolve
    )
  );
}
