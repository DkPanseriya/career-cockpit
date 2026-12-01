/**
 * Google OAuth for the Sheets destination.
 *
 * Scope is exactly one string: drive.file. It is classified non-sensitive, so
 * the app needs no OAuth verification review, and it is documented as
 * sufficient for both spreadsheets.create and values.append. Asking for
 * `spreadsheets` instead would be "sensitive" and drag you through weeks of
 * Google review to gain nothing.
 *
 * The cost of drive.file: we can only touch files this app created (or that the
 * user picks). So the spreadsheetId must be persisted -- we can never go
 * looking for a sheet the user made by hand.
 *
 * Access tokens last about an hour. The refresh grant needs the client secret,
 * so refreshing goes through our Worker too.
 */

import { CONFIG, STORAGE_KEYS } from "./config.js";

const AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const SCOPE = "https://www.googleapis.com/auth/drive.file";

// Refresh a minute early rather than discover expiry mid-save.
const EXPIRY_SKEW_MS = 60_000;

function storageGet(keys) {
  return new Promise((resolve) => chrome.storage.local.get(keys, resolve));
}

function storageSet(items) {
  return new Promise((resolve) => chrome.storage.local.set(items, resolve));
}

export function getRedirectUri() {
  // https://<extension-id>.chromiumapp.org/google
  // Register this byte-for-byte in the Google Cloud console.
  return chrome.identity.getRedirectURL("google");
}

function base64Url(bytes) {
  let binary = "";
  bytes.forEach((b) => {
    binary += String.fromCharCode(b);
  });
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function makePkcePair() {
  const random = crypto.getRandomValues(new Uint8Array(32));
  const verifier = base64Url(random);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return { verifier, challenge: base64Url(new Uint8Array(digest)) };
}

function buildAuthorizeUrl(state, challenge) {
  const params = new URLSearchParams({
    client_id: CONFIG.GOOGLE_CLIENT_ID,
    redirect_uri: getRedirectUri(),
    response_type: "code",
    scope: SCOPE,
    // Without offline + consent Google skips the refresh token on a repeat
    // authorisation, and the connection silently dies after an hour.
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    code_challenge: challenge,
    code_challenge_method: "S256",
    state
  });
  return `${AUTHORIZE_URL}?${params.toString()}`;
}

async function apiPost(path, body) {
  const res = await fetch(`${CONFIG.API_BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  const payload = await res.json().catch(() => null);
  if (!res.ok || !payload || payload.ok !== true) {
    const error = new Error((payload && payload.error) || `Server error (${res.status}).`);
    error.status = res.status;
    throw error;
  }
  return payload;
}

/** Run the connect flow. Must be called from the service worker. */
export async function connectGoogle() {
  const state = crypto.randomUUID();
  const { verifier, challenge } = await makePkcePair();

  let redirectUrl;
  try {
    redirectUrl = await chrome.identity.launchWebAuthFlow({
      url: buildAuthorizeUrl(state, challenge),
      interactive: true
    });
  } catch (error) {
    const message = String((error && error.message) || "");
    if (/closed|cancel/i.test(message)) {
      throw new Error("Connection cancelled.");
    }
    throw new Error("Could not open the Google authorization window.");
  }

  if (!redirectUrl) {
    throw new Error("Connection cancelled.");
  }

  const returned = new URL(redirectUrl);
  const error = returned.searchParams.get("error");
  if (error) {
    throw new Error(error === "access_denied" ? "You declined access." : `Google returned: ${error}`);
  }
  if (returned.searchParams.get("state") !== state) {
    throw new Error("Authorization response did not match the request.");
  }

  const code = returned.searchParams.get("code");
  if (!code) {
    throw new Error("Google did not return an authorization code.");
  }

  const payload = await apiPost("/google/exchange", {
    code,
    codeVerifier: verifier,
    redirectUri: getRedirectUri()
  });

  await storageSet({
    [STORAGE_KEYS.googleRefreshToken]: payload.refreshToken,
    [STORAGE_KEYS.googleAccessToken]: payload.accessToken,
    [STORAGE_KEYS.googleTokenExpiresAt]: Date.now() + Number(payload.expiresIn) * 1000
  });

  return true;
}

/**
 * A valid access token, refreshing through the Worker when the cached one is
 * spent. Throws a tagged error when the refresh token itself is dead, so the
 * caller can send the user back through consent.
 */
export async function getAccessToken() {
  const data = await storageGet([
    STORAGE_KEYS.googleAccessToken,
    STORAGE_KEYS.googleRefreshToken,
    STORAGE_KEYS.googleTokenExpiresAt
  ]);

  const accessToken = data[STORAGE_KEYS.googleAccessToken];
  const refreshToken = data[STORAGE_KEYS.googleRefreshToken];
  const expiresAt = Number(data[STORAGE_KEYS.googleTokenExpiresAt]) || 0;

  if (!refreshToken) {
    const error = new Error("Google is not connected.");
    error.needsReconnect = true;
    throw error;
  }

  if (accessToken && Date.now() < expiresAt - EXPIRY_SKEW_MS) {
    return accessToken;
  }

  let payload;
  try {
    payload = await apiPost("/google/refresh", { refreshToken });
  } catch (error) {
    if (error.status === 401) {
      await disconnectGoogle();
      error.needsReconnect = true;
    }
    throw error;
  }

  await storageSet({
    [STORAGE_KEYS.googleAccessToken]: payload.accessToken,
    [STORAGE_KEYS.googleTokenExpiresAt]: Date.now() + Number(payload.expiresIn) * 1000
  });

  return payload.accessToken;
}

export async function isConnected() {
  const data = await storageGet([STORAGE_KEYS.googleRefreshToken]);
  return Boolean(data[STORAGE_KEYS.googleRefreshToken]);
}

export async function disconnectGoogle() {
  await new Promise((resolve) =>
    chrome.storage.local.remove(
      [
        STORAGE_KEYS.googleRefreshToken,
        STORAGE_KEYS.googleAccessToken,
        STORAGE_KEYS.googleTokenExpiresAt,
        STORAGE_KEYS.spreadsheetId,
        STORAGE_KEYS.sheetTabName
      ],
      resolve
    )
  );
}
