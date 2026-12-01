/**
 * Picking and handing over a captured job.
 *
 * Shared by the popup (Refresh, toolbar open) and the service worker (the
 * floating button's scan), so both rank frames the same way. Pure functions:
 * no chrome.* calls here, which keeps them testable in node.
 */

/** How long a scan result waits for the popup before it counts as stale. */
export const CAPTURE_MAX_AGE_MS = 2 * 60 * 1000;

/** chrome.storage.session key for a tab's waiting scan result. */
export function captureKey(tabId) {
  return `capture:${tabId}`;
}

export function scoreJob(job) {
  if (!job) {
    return 0;
  }
  let score = 0;
  if (job.title) score += 4;
  if (job.company) score += 3;
  if (job.location) score += 2;
  score += Math.min((job.description || "").length / 400, 8);
  if (job.source && job.source !== "generic") score += 1;
  return score;
}

export function mergeJob(primary, fallback) {
  if (!fallback) return primary;
  if (!primary) return fallback;

  const merged = { ...primary };
  ["title", "company", "location", "salary", "url"].forEach((field) => {
    if (!merged[field] && fallback[field]) {
      merged[field] = fallback[field];
    }
  });

  const currentLen = (merged.description || "").length;
  const fallbackLen = (fallback.description || "").length;
  if ((currentLen === 0 && fallbackLen > 0) || (currentLen < 200 && fallbackLen > 400)) {
    merged.description = fallback.description || "";
    merged.descriptionHtml = fallback.descriptionHtml || "";
  }
  return merged;
}

/** A result is data only if it holds a title, a company or a description. */
export function isUsableJob(job) {
  if (!job || typeof job !== "object") return false;
  return ["title", "company", "description"].some(
    (field) => typeof job[field] === "string" && job[field].trim() !== ""
  );
}

/**
 * Merge one result per frame into one job: the best-scoring frame leads, the
 * others fill its gaps. Null when no frame found anything.
 */
export function pickBestJob(results) {
  const candidates = (results || []).filter(isUsableJob);
  if (!candidates.length) {
    return null;
  }
  candidates.sort((a, b) => scoreJob(b) - scoreJob(a));
  return candidates.reduce((acc, job) => mergeJob(acc, job));
}

/** Same page: the address without its #fragment (a fragment never changes the posting). */
export function samePage(a, b) {
  if (!a || !b) return false;
  const strip = (u) => String(u).split("#")[0];
  return strip(a) === strip(b);
}

/**
 * The stored scan result, if it belongs to this tab and page and is fresh.
 * `entry` is what the service worker stored: { tabId, url, at, job }.
 */
export function capturedJobFor(entry, { tabId, url, now = Date.now(), maxAgeMs = CAPTURE_MAX_AGE_MS }) {
  if (!entry || typeof entry !== "object") return null;
  if (entry.tabId !== tabId) return null;
  if (!samePage(entry.url, url)) return null;
  const age = now - Number(entry.at);
  if (!Number.isFinite(age) || age < 0 || age > maxAgeMs) return null;
  return isUsableJob(entry.job) ? entry.job : null;
}
