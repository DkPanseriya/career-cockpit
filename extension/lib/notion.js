/**
 * Notion REST client, speaking API version 2026-03-11.
 *
 * The important shift from the old 2022-06-28 code: a *database* is now a
 * container that holds one or more *data sources*. The data source is the
 * actual table. So we create a database with its schema nested under
 * `initial_data_source`, then resolve and cache its `data_source_id`, and
 * create pages with `parent: { type: "data_source_id", ... }`.
 *
 * The old `parent: { database_id }` shape still works, but only while a
 * database has exactly one data source. The moment a user adds a second one it
 * becomes ambiguous and Notion starts rejecting writes. That is a support
 * ticket we would rather never receive.
 */

import { CONFIG, PROPERTY_NAMES, STATUS_OPTIONS, STATUS_GROUPS } from "./config.js";

const NOTION_API = "https://api.notion.com/v1";
const REQUEST_TIMEOUT_MS = 20000;

/** Errors we can explain to a human, rather than a bare status code. */
export class NotionError extends Error {
  constructor(message, { status = 0, code = "", retryAfter = 0 } = {}) {
    super(message);
    this.name = "NotionError";
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

function humanMessage(status, code, rawMessage) {
  if (status === 401) {
    return "Notion rejected the connection. Reconnect your workspace.";
  }
  if (status === 403) {
    return "This integration doesn't have access to that page. Re-run Connect Notion and tick the page.";
  }
  if (status === 404) {
    return "That Notion database no longer exists. Create or pick a new one.";
  }
  if (status === 429) {
    return "Notion is rate limiting us. Wait a moment and try again.";
  }
  if (status >= 500) {
    return "Notion is having trouble right now. Try again shortly.";
  }
  if (code === "validation_error" && rawMessage) {
    return `Notion rejected the data: ${rawMessage}`;
  }
  return rawMessage || `Notion error (${status}).`;
}

async function notionFetch(token, path, { method = "GET", body } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  let res;
  try {
    res = await fetch(`${NOTION_API}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        "Notion-Version": CONFIG.NOTION_VERSION,
        "Content-Type": "application/json"
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal
    });
  } catch (error) {
    clearTimeout(timer);
    if (error.name === "AbortError") {
      throw new NotionError("Notion took too long to respond. Try again.");
    }
    throw new NotionError("Could not reach Notion. Check your connection.");
  }
  clearTimeout(timer);

  if (res.status === 204) {
    return null;
  }

  const payload = await res.json().catch(() => null);

  if (!res.ok) {
    const code = (payload && payload.code) || "";
    const raw = (payload && payload.message) || "";
    throw new NotionError(humanMessage(res.status, code, raw), {
      status: res.status,
      code,
      retryAfter: Number(res.headers.get("Retry-After") || 0)
    });
  }

  return payload;
}

/** Retry once on 429/5xx, honouring Retry-After. Notion 429s are common. */
async function withRetry(fn) {
  try {
    return await fn();
  } catch (error) {
    const retryable =
      error instanceof NotionError && (error.status === 429 || error.status >= 500);
    if (!retryable) {
      throw error;
    }
    const waitMs = Math.min((error.retryAfter || 1) * 1000, 10000);
    await new Promise((resolve) => setTimeout(resolve, waitMs));
    return fn();
  }
}

// ---------------------------------------------------------------------------
// Schema
// ---------------------------------------------------------------------------

/**
 * The `status` property type is documented as creatable, but there are live
 * bug reports of Notion rejecting it. We try it, and quietly fall back to a
 * `select` column if Notion says no. Both render the same to the user; only
 * the board grouping differs.
 */
function buildProperties(skills, useStatusType) {
  const pipeline = useStatusType
    ? {
        status: {
          options: STATUS_OPTIONS.map((name) => ({
            name,
            group: STATUS_GROUPS[name] || "To-do"
          }))
        }
      }
    : { select: { options: STATUS_OPTIONS.map((name) => ({ name })) } };

  return {
    [PROPERTY_NAMES.title]: { title: {} },
    [PROPERTY_NAMES.status]: pipeline,
    [PROPERTY_NAMES.company]: { select: { options: [] } },
    [PROPERTY_NAMES.recruiter]: { select: { options: [] } },
    [PROPERTY_NAMES.applicationDate]: { date: {} },
    [PROPERTY_NAMES.location]: { multi_select: { options: [] } },
    [PROPERTY_NAMES.skills]: {
      multi_select: { options: (skills || []).map((name) => ({ name })) }
    },
    [PROPERTY_NAMES.salary]: { rich_text: {} },
    [PROPERTY_NAMES.url]: { url: {} }
  };
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Search returns at most `page_size` results, ordered by last edit. Sharing a
 * top-level page with the integration grants its whole subtree, so a user can
 * easily have more than one page of results -- and their intended parent page
 * is then simply absent from the picker, with no way to reach it. Follow the
 * cursor. `maxPages` stops a pathological workspace from spinning forever.
 */
async function searchAll(token, filter, maxPages = 10) {
  const results = [];
  let cursor;

  for (let i = 0; i < maxPages; i += 1) {
    const body = { filter, page_size: 100 };
    if (cursor) {
      body.start_cursor = cursor;
    }

    const payload = await withRetry(() =>
      notionFetch(token, "/search", { method: "POST", body })
    );

    results.push(...(payload.results || []));

    if (!payload.has_more || !payload.next_cursor) {
      break;
    }
    cursor = payload.next_cursor;
  }

  return results;
}

/** Pages the user granted us during OAuth, so they can pick a parent. */
export async function listAccessiblePages(token) {
  const results = await searchAll(token, { property: "object", value: "page" });

  return results
    .map((page) => ({ id: page.id, title: pageTitle(page) }))
    .filter((page) => page.title);
}

/** Databases we can already write to, so a returning user can reuse one. */
export async function listAccessibleDatabases(token) {
  // Under 2025-09-03+ the search filter takes "data_source", not "database",
  // and returns the data sources themselves.
  const results = await searchAll(token, { property: "object", value: "data_source" });

  return results.map((item) => ({
    dataSourceId: item.id,
    databaseId: (item.parent && item.parent.database_id) || "",
    title: richTextToPlain(item.title)
  }));
}

function richTextToPlain(richText) {
  if (!Array.isArray(richText)) {
    return "";
  }
  return richText.map((chunk) => chunk.plain_text || "").join("").trim();
}

function pageTitle(page) {
  const props = page.properties || {};
  for (const value of Object.values(props)) {
    if (value && value.type === "title") {
      return richTextToPlain(value.title);
    }
  }
  return "";
}

/**
 * Create the tracker database inside `parentPageId` and return both ids.
 * Returns `statusIsSelect: true` when Notion refused the status property and
 * we fell back to a select column -- callers must write the value accordingly.
 */
export async function createTrackerDatabase(token, parentPageId, skills) {
  const makeBody = (useStatusType) => ({
    parent: { type: "page_id", page_id: parentPageId },
    title: [{ type: "text", text: { content: "Applications" } }],
    icon: { type: "emoji", emoji: "💼" },
    initial_data_source: { properties: buildProperties(skills, useStatusType) }
  });

  let database;
  let statusIsSelect = false;

  try {
    database = await withRetry(() =>
      notionFetch(token, "/databases", { method: "POST", body: makeBody(true) })
    );
  } catch (error) {
    const schemaRejected =
      error instanceof NotionError &&
      (error.status === 400 || error.code === "validation_error");
    if (!schemaRejected) {
      throw error;
    }
    statusIsSelect = true;
    database = await withRetry(() =>
      notionFetch(token, "/databases", { method: "POST", body: makeBody(false) })
    );
  }

  const dataSourceId = firstDataSourceId(database);
  if (!dataSourceId) {
    throw new NotionError("Notion created the database but returned no data source.");
  }

  return { databaseId: database.id, dataSourceId, statusIsSelect, url: database.url || "" };
}

function firstDataSourceId(database) {
  const sources = database && database.data_sources;
  if (Array.isArray(sources) && sources.length && sources[0].id) {
    return sources[0].id;
  }
  return "";
}

/** Resolve (and thereby validate) the data source behind a database id. */
export async function resolveDataSourceId(token, databaseId) {
  const database = await withRetry(() => notionFetch(token, `/databases/${databaseId}`));
  const id = firstDataSourceId(database);
  if (!id) {
    throw new NotionError("That database has no data source to write to.");
  }
  return id;
}

/** Read a data source's schema so we can adapt to the user's own columns. */
export async function getDataSourceSchema(token, dataSourceId) {
  const source = await withRetry(() => notionFetch(token, `/data_sources/${dataSourceId}`));
  return (source && source.properties) || {};
}

/** Cheap round-trip to prove the token and database still work. */
export async function testConnection(token, dataSourceId) {
  await withRetry(() =>
    notionFetch(token, `/data_sources/${dataSourceId}/query`, {
      method: "POST",
      body: { page_size: 1 }
    })
  );
  return true;
}

/**
 * Set the pipeline status on an existing row. Adapts to whether the column was
 * created as a `status` or fell back to a `select`.
 */
export async function updatePageStatus(token, pageId, statusName, schema) {
  const column = schema && schema[PROPERTY_NAMES.status];
  if (!column) {
    throw new NotionError("That database has no Status column to update.");
  }

  const value =
    column.type === "status"
      ? { status: { name: statusName } }
      : { select: { name: statusName } };

  return withRetry(() =>
    notionFetch(token, `/pages/${pageId}`, {
      method: "PATCH",
      body: { properties: { [PROPERTY_NAMES.status]: value } }
    })
  );
}

/**
 * Most recent row for a company. Used when an email arrives and we need to know
 * which application it is about. Filtering server-side keeps us from pulling the
 * user's whole tracker down to search it.
 */
export async function findLatestPageByCompany(token, dataSourceId, company, schema) {
  const column = schema && schema[PROPERTY_NAMES.company];
  if (!column) {
    return null;
  }

  const filter =
    column.type === "select"
      ? { property: PROPERTY_NAMES.company, select: { equals: company } }
      : { property: PROPERTY_NAMES.company, rich_text: { equals: company } };

  const payload = await withRetry(() =>
    notionFetch(token, `/data_sources/${dataSourceId}/query`, {
      method: "POST",
      body: {
        filter,
        sorts: [{ timestamp: "created_time", direction: "descending" }],
        page_size: 1
      }
    })
  );

  const results = payload.results || [];
  return results.length ? results[0].id : null;
}

/** Plain text of a property, whatever column type the user's database uses. */
function propPlainText(prop) {
  if (!prop) {
    return "";
  }
  if (prop.type === "rich_text") {
    return richTextToPlain(prop.rich_text);
  }
  if (prop.type === "select") {
    return (prop.select && prop.select.name) || "";
  }
  if (prop.type === "title") {
    return richTextToPlain(prop.title);
  }
  if (prop.type === "multi_select") {
    return (prop.multi_select && prop.multi_select[0] && prop.multi_select[0].name) || "";
  }
  if (prop.type === "formula") {
    return (prop.formula && prop.formula.string) || "";
  }
  return "";
}

function propStatusName(prop) {
  if (!prop) {
    return "";
  }
  if (prop.type === "status") {
    return (prop.status && prop.status.name) || "";
  }
  if (prop.type === "select") {
    return (prop.select && prop.select.name) || "";
  }
  return "";
}

/**
 * Every row of the tracker, newest first — the mail scan matches emails
 * against this list. The tracker itself is the ground truth: rows added
 * directly in Notion, on another device, or before the local index existed
 * live only here. Only the fields matching needs come back.
 */
export async function listApplications(token, dataSourceId, schema, maxEntries = 300) {
  const entries = [];
  let cursor;

  while (entries.length < maxEntries) {
    const payload = await withRetry(() =>
      notionFetch(token, `/data_sources/${dataSourceId}/query`, {
        method: "POST",
        body: {
          sorts: [{ timestamp: "created_time", direction: "descending" }],
          page_size: 100,
          ...(cursor ? { start_cursor: cursor } : {})
        }
      })
    );

    for (const page of payload.results || []) {
      const props = page.properties || {};
      entries.push({
        ref: page.id,
        title: pageTitle(page),
        company: propPlainText(props[PROPERTY_NAMES.company]),
        status: propStatusName(props[PROPERTY_NAMES.status]),
        savedAt: Date.parse(page.created_time || "") || 0
      });
    }

    if (!payload.has_more || !payload.next_cursor) {
      break;
    }
    cursor = payload.next_cursor;
  }

  return entries.slice(0, maxEntries);
}

export async function createJobPage(token, dataSourceId, properties, children) {
  const body = {
    parent: { type: "data_source_id", data_source_id: dataSourceId },
    properties
  };
  if (children && children.length) {
    // Notion caps children at 100 blocks per create call.
    body.children = children.slice(0, 100);
  }

  const page = await withRetry(() =>
    notionFetch(token, "/pages", { method: "POST", body })
  );

  // Anything beyond the first 100 blocks has to be appended separately.
  if (children && children.length > 100) {
    for (let i = 100; i < children.length; i += 100) {
      const batch = children.slice(i, i + 100);
      await withRetry(() =>
        notionFetch(token, `/blocks/${page.id}/children`, {
          method: "PATCH",
          body: { children: batch }
        })
      );
    }
  }

  return page;
}
