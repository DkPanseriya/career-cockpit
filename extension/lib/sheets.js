/**
 * Google Sheets destination.
 *
 * Scope is drive.file, which reaches only files this app created. That has one
 * hard consequence: we must persist the spreadsheetId we get back from create,
 * because we can never go looking for a spreadsheet the user made by hand.
 */

const SHEETS_API = "https://sheets.googleapis.com/v4/spreadsheets";
const DRIVE_API = "https://www.googleapis.com/drive/v3/files";
const REQUEST_TIMEOUT_MS = 20000;

export const DEFAULT_TAB = "Applications";

export const COLUMNS = [
  "Date Added",
  "Title",
  "Company",
  "Location",
  "Status",
  "Salary",
  "Skills",
  "Recruiter",
  "URL",
  "Description"
];

// Sheets rejects a write when any single cell exceeds 50,000 characters, and
// rejects the whole row with it. Stay well clear.
const MAX_CELL_LENGTH = 45000;

export class SheetsError extends Error {
  constructor(message, { status = 0, needsReconnect = false } = {}) {
    super(message);
    this.name = "SheetsError";
    this.status = status;
    this.needsReconnect = needsReconnect;
  }
}

function humanMessage(status, rawMessage) {
  if (status === 401) {
    return "Google rejected the connection. Reconnect your account.";
  }
  if (status === 403) {
    return "Google denied access. The Drive API may not be enabled for this app.";
  }
  if (status === 404) {
    return "That spreadsheet no longer exists. Create or pick a new one.";
  }
  if (status === 429) {
    return "Google is rate limiting us. Wait a moment and try again.";
  }
  if (status >= 500) {
    return "Google is having trouble right now. Try again shortly.";
  }
  return rawMessage || `Google Sheets error (${status}).`;
}

async function googleFetch(token, url, { method = "GET", body } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  let res;
  try {
    res = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json"
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal
    });
  } catch (error) {
    clearTimeout(timer);
    if (error.name === "AbortError") {
      throw new SheetsError("Google took too long to respond. Try again.");
    }
    throw new SheetsError("Could not reach Google. Check your connection.");
  }
  clearTimeout(timer);

  const payload = await res.json().catch(() => null);

  if (!res.ok) {
    const raw = payload && payload.error && payload.error.message;
    throw new SheetsError(humanMessage(res.status, raw), {
      status: res.status,
      needsReconnect: res.status === 401
    });
  }

  return payload;
}

async function withRetry(fn) {
  try {
    return await fn();
  } catch (error) {
    const retryable = error instanceof SheetsError && (error.status === 429 || error.status >= 500);
    if (!retryable) {
      throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 1500));
    return fn();
  }
}

// ---------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------

/**
 * Job text comes from a page we do not control. A description beginning with
 * `=`, `+`, `-` or `@` is a spreadsheet formula, and `=IMPORTXML(...)` in a
 * cell would happily exfiltrate the rest of the sheet to an attacker's server.
 *
 * We already send valueInputOption=RAW, which tells Sheets not to parse input.
 * This is defence in depth: if that option is ever dropped or changed, the
 * leading apostrophe still forces the cell to be treated as text.
 */
function neutralizeFormula(value) {
  const text = String(value == null ? "" : value);
  if (/^[=+\-@\t\r]/.test(text)) {
    return `'${text}`;
  }
  return text;
}

function cell(value) {
  const text = neutralizeFormula(value);
  return text.length > MAX_CELL_LENGTH ? `${text.slice(0, MAX_CELL_LENGTH - 1)}…` : text;
}

/** Map our job fields onto whatever headers the sheet actually has. */
export function buildRow(job, headers) {
  const values = {
    "Date Added": job.applicationDate || "",
    Title: job.title || "",
    Company: job.company || "",
    Location: (job.locations || []).join(", "),
    Status: job.status || "",
    Salary: job.salary || "",
    Skills: (job.skills || []).join(", "),
    Recruiter: job.recruiter || "",
    URL: job.url || "",
    Description: job.description || ""
  };

  // Follow the user's column order, and skip columns they removed. Unknown
  // headers get an empty cell so nothing is written into the wrong column.
  return headers.map((header) => cell(values[header] ?? ""));
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export async function createTracker(token, title = "Application Tracker") {
  const spreadsheet = await withRetry(() =>
    googleFetch(token, SHEETS_API, {
      method: "POST",
      body: {
        properties: { title },
        sheets: [
          {
            properties: {
              sheetId: 0,
              title: DEFAULT_TAB,
              gridProperties: { frozenRowCount: 1 }
            },
            data: [
              {
                startRow: 0,
                startColumn: 0,
                rowData: [
                  {
                    values: COLUMNS.map((name) => ({
                      userEnteredValue: { stringValue: name },
                      userEnteredFormat: { textFormat: { bold: true } }
                    }))
                  }
                ]
              }
            ]
          }
        ]
      }
    })
  );

  return {
    spreadsheetId: spreadsheet.spreadsheetId,
    url: spreadsheet.spreadsheetUrl || "",
    tab: DEFAULT_TAB
  };
}

/**
 * Trackers this app created. drive.file already restricts the result set to
 * our own files, so no ownership filter is needed -- just spreadsheets, and
 * nothing in the trash.
 */
export async function listTrackers(token) {
  const params = new URLSearchParams({
    q: "mimeType='application/vnd.google-apps.spreadsheet' and trashed=false",
    spaces: "drive",
    fields: "files(id,name,modifiedTime)",
    orderBy: "modifiedTime desc",
    pageSize: "50"
  });

  const payload = await withRetry(() => googleFetch(token, `${DRIVE_API}?${params}`));
  return (payload.files || []).map((file) => ({ id: file.id, name: file.name }));
}

/** Read row 1 so we write into the user's columns, not our assumed ones. */
export async function getHeaders(token, spreadsheetId, tab = DEFAULT_TAB) {
  const range = encodeURIComponent(`${tab}!1:1`);
  const payload = await withRetry(() =>
    googleFetch(token, `${SHEETS_API}/${spreadsheetId}/values/${range}`)
  );

  const headers = (payload.values && payload.values[0]) || [];
  if (!headers.length) {
    throw new SheetsError("That sheet has no header row to write against.");
  }
  return headers;
}

/** Which tab to write to. Falls back to the first one the sheet has. */
export async function resolveTab(token, spreadsheetId) {
  const payload = await withRetry(() =>
    googleFetch(token, `${SHEETS_API}/${spreadsheetId}?fields=sheets.properties.title`)
  );
  const sheets = (payload.sheets || []).map((s) => s.properties.title);
  if (!sheets.length) {
    throw new SheetsError("That spreadsheet has no sheets.");
  }
  return sheets.includes(DEFAULT_TAB) ? DEFAULT_TAB : sheets[0];
}

export async function appendRow(token, spreadsheetId, tab, row) {
  const range = encodeURIComponent(`${tab}!A1`);
  const params = new URLSearchParams({
    // RAW, never USER_ENTERED: scraped text must not be parsed as a formula.
    valueInputOption: "RAW",
    // Insert rather than overwrite, so we never clobber a user's own rows.
    insertDataOption: "INSERT_ROWS"
  });

  const payload = await withRetry(() =>
    googleFetch(token, `${SHEETS_API}/${spreadsheetId}/values/${range}:append?${params}`, {
      method: "POST",
      body: { values: [row] }
    })
  );

  const updatedRange = (payload.updates && payload.updates.updatedRange) || "";
  return {
    updatedRange,
    url: `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`
  };
}

/** A1-style column letter for a zero-based index. 0 -> A, 26 -> AA. */
export function columnLetter(index) {
  let n = index + 1;
  let out = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

/**
 * The last row whose Company cell equals `company`. Returns a 1-based row
 * number (matching what the user sees in the sheet), or 0 when absent.
 *
 * "Last" rather than "first": if you applied to Acme twice, an email from Acme
 * almost certainly concerns the more recent application.
 */
export async function findLatestRowByCompany(token, spreadsheetId, tab, headers, company) {
  const companyIndex = headers.indexOf("Company");
  if (companyIndex === -1) {
    throw new SheetsError("That sheet has no Company column.");
  }

  const letter = columnLetter(companyIndex);
  const range = encodeURIComponent(`${tab}!${letter}:${letter}`);
  const payload = await withRetry(() =>
    googleFetch(token, `${SHEETS_API}/${spreadsheetId}/values/${range}`)
  );

  const values = payload.values || [];
  const wanted = String(company).trim().toLowerCase();

  // Start at 1 to skip the header row; the sheet's row number is index + 1.
  for (let i = values.length - 1; i >= 1; i -= 1) {
    const cell = (values[i] && values[i][0]) || "";
    if (String(cell).trim().toLowerCase() === wanted) {
      return i + 1;
    }
  }
  return 0;
}

/**
 * Every data row of the tracker, newest first, for the mail scan's local
 * index. `ref` is the 1-based sheet row number a later status update writes
 * back to — the exact row, not "latest for this company".
 */
export async function listApplicationRows(token, spreadsheetId, tab, headers, maxEntries = 300) {
  const companyIndex = headers.indexOf("Company");
  if (companyIndex === -1) {
    throw new SheetsError("That sheet has no Company column.");
  }
  const titleIndex = headers.indexOf("Title");
  const statusIndex = headers.indexOf("Status");
  const dateIndex = headers.indexOf("Date Added");

  const range = encodeURIComponent(`${tab}!A2:${columnLetter(headers.length - 1)}`);
  const payload = await withRetry(() =>
    googleFetch(token, `${SHEETS_API}/${spreadsheetId}/values/${range}`)
  );

  const values = payload.values || [];
  const entries = [];
  for (let i = 0; i < values.length; i += 1) {
    const row = values[i] || [];
    const company = String(row[companyIndex] || "").trim();
    if (!company) {
      continue;
    }
    entries.push({
      ref: i + 2, // 1-based sheet row: +1 for the header, +1 for zero-index
      company,
      title: titleIndex === -1 ? "" : String(row[titleIndex] || "").trim(),
      status: statusIndex === -1 ? "" : String(row[statusIndex] || "").trim(),
      savedAt: dateIndex === -1 ? 0 : Date.parse(row[dateIndex] || "") || 0
    });
  }

  // Newest first, matching the Notion path. Rows without a parseable date
  // sort by sheet position, after any dated rows.
  entries.sort((a, b) => (b.savedAt || b.ref) - (a.savedAt || a.ref));
  return entries.slice(0, maxEntries);
}

/**
 * Does this row still hold this company? A synced row number is a PHYSICAL
 * position: deleting or sorting rows in the sheet re-points it at someone
 * else's application, and a blind write would corrupt that row while
 * reporting success. Verify before every ref-directed status write.
 */
export async function rowStillMatchesCompany(
  token,
  spreadsheetId,
  tab,
  headers,
  rowNumber,
  company
) {
  const companyIndex = headers.indexOf("Company");
  if (companyIndex === -1) {
    return false;
  }
  const cellRef = `${columnLetter(companyIndex)}${rowNumber}`;
  const range = encodeURIComponent(`${tab}!${cellRef}`);
  const payload = await withRetry(() =>
    googleFetch(token, `${SHEETS_API}/${spreadsheetId}/values/${range}`)
  );
  const value = (payload.values && payload.values[0] && payload.values[0][0]) || "";
  return String(value).trim().toLowerCase() === String(company).trim().toLowerCase();
}

export async function updateRowStatus(token, spreadsheetId, tab, headers, rowNumber, status) {
  const statusIndex = headers.indexOf("Status");
  if (statusIndex === -1) {
    throw new SheetsError("That sheet has no Status column.");
  }

  const cellRef = `${columnLetter(statusIndex)}${rowNumber}`;
  const range = encodeURIComponent(`${tab}!${cellRef}`);
  // RAW for the same reason as append: never let stored text be parsed.
  const params = new URLSearchParams({ valueInputOption: "RAW" });

  await withRetry(() =>
    googleFetch(token, `${SHEETS_API}/${spreadsheetId}/values/${range}?${params}`, {
      method: "PUT",
      body: { values: [[cell(status)]] }
    })
  );

  return { url: `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit` };
}

/** Cheap round-trip to prove the token and spreadsheet still work. */
export async function testConnection(token, spreadsheetId) {
  await withRetry(() =>
    googleFetch(token, `${SHEETS_API}/${spreadsheetId}?fields=spreadsheetId`)
  );
  return true;
}
