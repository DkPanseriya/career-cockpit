/**
 * A small local record of what the user has applied to.
 *
 * The mail scanner needs to answer "is this email about a job I tracked?"
 * without reading the user's tracker on every keystroke in Gmail. So each save
 * appends a minimal entry here: company, title, when, and the current status.
 *
 * Deliberately does NOT store the description, salary, or URL. This list is
 * matched against email subjects, and the less of the user's job search that
 * sits in extension storage, the better.
 */

import { STORAGE_KEYS } from "./config.js";

const MAX_ENTRIES = 300;

function storageGet(keys) {
  return new Promise((resolve) => chrome.storage.local.get(keys, resolve));
}

function storageSet(items) {
  return new Promise((resolve) => chrome.storage.local.set(items, resolve));
}

export async function getApplications() {
  const data = await storageGet([STORAGE_KEYS.applicationIndex]);
  const list = data[STORAGE_KEYS.applicationIndex];
  return Array.isArray(list) ? list : [];
}

export async function recordApplication({ company, title, status, ref }) {
  if (!company) {
    return;
  }

  const list = await getApplications();
  list.push({
    id: crypto.randomUUID(),
    company,
    title: title || "",
    status: status || "Submitted",
    savedAt: Date.now(),
    // Where the row lives, so a later status update can find it directly:
    // a Notion page id, or a Sheets row number.
    ref: ref || null
  });

  // Oldest first out. A job search is not forever.
  const trimmed = list.slice(-MAX_ENTRIES);
  await storageSet({ [STORAGE_KEYS.applicationIndex]: trimmed });
}

/**
 * Replace the whole index with rows read from the tracker itself, newest
 * first. The tracker is the ground truth: rows saved on another device,
 * added directly in Notion or the sheet, or saved before this index existed
 * all live only there — a scan that matches against local saves alone
 * silently misses most of a real job search.
 */
export async function replaceApplications(entries) {
  const list = (Array.isArray(entries) ? entries : []).slice(0, MAX_ENTRIES);
  await storageSet({ [STORAGE_KEYS.applicationIndex]: list });
}

export async function setApplicationStatus(id, status) {
  const list = await getApplications();
  const entry = list.find((item) => item.id === id);
  if (!entry) {
    return false;
  }
  entry.status = status;
  await storageSet({ [STORAGE_KEYS.applicationIndex]: list });
  return true;
}

export async function clearApplications() {
  await new Promise((resolve) =>
    chrome.storage.local.remove(STORAGE_KEYS.applicationIndex, resolve)
  );
}
