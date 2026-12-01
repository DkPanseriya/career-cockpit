/**
 * Turns a job description into Notion blocks and property values.
 *
 * Notion enforces hard limits that will 400 the whole request if exceeded:
 * a rich_text chunk maxes out at 2000 characters, and a create-page call
 * accepts at most 100 child blocks. Everything here exists to respect those.
 */

const RICH_TEXT_LIMIT = 2000;
const SELECT_NAME_LIMIT = 100;

// A document produced by DOMParser has `defaultView === null`, so it exposes no
// `Node` constructor to read these off. They are fixed by the DOM spec anyway.
const TEXT_NODE = 3;
const ELEMENT_NODE = 1;

/** Notion rejects select/multi-select option names containing a comma. */
export function sanitizeSelectName(value) {
  return String(value || "")
    .replace(/,/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, SELECT_NAME_LIMIT);
}

export function splitRichText(text, annotations = {}, link = null) {
  if (!text) {
    return [];
  }
  const chunks = [];
  for (let start = 0; start < text.length; start += RICH_TEXT_LIMIT) {
    chunks.push({
      type: "text",
      text: {
        content: text.slice(start, start + RICH_TEXT_LIMIT),
        link: link ? { url: link } : null
      },
      annotations: {
        bold: false,
        italic: false,
        strikethrough: false,
        underline: false,
        code: false,
        color: "default",
        ...annotations
      }
    });
  }
  return chunks;
}

function paragraph(richText) {
  return richText.length
    ? { object: "block", type: "paragraph", paragraph: { rich_text: richText } }
    : null;
}

function heading(tag, richText) {
  if (!richText.length) {
    return null;
  }
  const type = tag === "h1" ? "heading_1" : tag === "h2" ? "heading_2" : "heading_3";
  return { object: "block", type, [type]: { rich_text: richText } };
}

function listItem(type, richText) {
  return richText.length ? { object: "block", type, [type]: { rich_text: richText } } : null;
}

/** Plain-text fallback: one paragraph per ~1800 chars. */
export function blocksFromText(text) {
  const blocks = [];
  const limit = 1800;
  for (let start = 0; start < text.length; start += limit) {
    const chunk = text.slice(start, start + limit);
    const rich = splitRichText(chunk);
    const block = paragraph(rich);
    if (block) {
      blocks.push(block);
    }
  }
  return blocks;
}

function collectRichText(node, annotations = {}, link = null) {
  if (!node) {
    return [];
  }

  if (node.nodeType === TEXT_NODE) {
    return splitRichText((node.textContent || "").replace(/\s+/g, " "), annotations, link);
  }
  if (node.nodeType !== ELEMENT_NODE) {
    return [];
  }

  const tag = node.tagName.toLowerCase();
  if (tag === "ul" || tag === "ol" || tag === "script" || tag === "style") {
    return [];
  }
  if (tag === "br") {
    return splitRichText("\n", annotations, link);
  }

  const next = { ...annotations };
  if (tag === "strong" || tag === "b") next.bold = true;
  if (tag === "em" || tag === "i") next.italic = true;
  if (tag === "u") next.underline = true;
  if (tag === "s" || tag === "strike" || tag === "del") next.strikethrough = true;
  if (tag === "code") next.code = true;

  let nextLink = link;
  if (tag === "a") {
    const href = node.getAttribute("href");
    // Only absolute http(s) links survive; Notion rejects relative and
    // javascript: URLs, and the latter has no business here anyway.
    if (href && /^https?:\/\//i.test(href)) {
      nextLink = href;
    }
  }

  const out = [];
  node.childNodes.forEach((child) => {
    out.push(...collectRichText(child, next, nextLink));
  });
  return out;
}

function nodeToBlocks(node) {
  if (!node) {
    return [];
  }

  if (node.nodeType === TEXT_NODE) {
    const text = (node.textContent || "").replace(/\s+/g, " ");
    if (!text.trim()) {
      return [];
    }
    return [paragraph(splitRichText(text))].filter(Boolean);
  }
  if (node.nodeType !== ELEMENT_NODE) {
    return [];
  }

  const tag = node.tagName.toLowerCase();

  if (tag === "script" || tag === "style" || tag === "br") {
    return [];
  }
  if (tag === "h1" || tag === "h2" || tag === "h3") {
    return [heading(tag, collectRichText(node))].filter(Boolean);
  }
  if (tag === "h4" || tag === "h5" || tag === "h6") {
    return [heading("h3", collectRichText(node))].filter(Boolean);
  }
  if (tag === "p") {
    return [paragraph(collectRichText(node))].filter(Boolean);
  }
  if (tag === "ul" || tag === "ol") {
    const type = tag === "ul" ? "bulleted_list_item" : "numbered_list_item";
    const blocks = [];
    Array.from(node.children)
      .filter((child) => child.tagName && child.tagName.toLowerCase() === "li")
      .forEach((item) => {
        const block = listItem(type, collectRichText(item));
        if (block) {
          blocks.push(block);
        }
        Array.from(item.children)
          .filter((child) => ["ul", "ol"].includes(child.tagName.toLowerCase()))
          .forEach((nested) => blocks.push(...nodeToBlocks(nested)));
      });
    return blocks;
  }

  const childBlocks = [];
  node.childNodes.forEach((child) => childBlocks.push(...nodeToBlocks(child)));
  if (childBlocks.length) {
    return childBlocks;
  }
  return [paragraph(collectRichText(node))].filter(Boolean);
}

/**
 * Convert the captured description HTML into Notion blocks, preserving
 * headings, lists, and inline emphasis. Parsed with DOMParser, which does not
 * execute scripts or load resources.
 */
export function blocksFromHtml(html) {
  if (!html) {
    return [];
  }
  const doc = new DOMParser().parseFromString(html, "text/html");
  const blocks = [];
  doc.body.childNodes.forEach((node) => blocks.push(...nodeToBlocks(node)));

  return blocks.filter((block) => {
    const data = block && block[block.type];
    return data && Array.isArray(data.rich_text) && data.rich_text.length > 0;
  });
}

/**
 * Build the Notion property payload for one captured job.
 * `schema` is the live data-source schema, so we only write columns that
 * actually exist and match the expected type -- this is what lets the
 * extension work against a database the user has customised.
 */
export function buildJobProperties(job, names, schema) {
  const properties = {};
  const has = (name, type) => schema[name] && schema[name].type === type;

  properties[names.title] = {
    title: splitRichText(job.title || "Untitled job").slice(0, 1)
  };

  if (job.status) {
    if (has(names.status, "status")) {
      properties[names.status] = { status: { name: job.status } };
    } else if (has(names.status, "select")) {
      properties[names.status] = { select: { name: job.status } };
    }
  }

  if (job.company && (has(names.company, "select") || has(names.company, "rich_text"))) {
    properties[names.company] = has(names.company, "select")
      ? { select: { name: sanitizeSelectName(job.company) } }
      : { rich_text: splitRichText(job.company) };
  }

  if (job.recruiter && has(names.recruiter, "select")) {
    properties[names.recruiter] = { select: { name: sanitizeSelectName(job.recruiter) } };
  }

  if (job.applicationDate && has(names.applicationDate, "date")) {
    properties[names.applicationDate] = { date: { start: job.applicationDate } };
  }

  if (job.locations && job.locations.length) {
    if (has(names.location, "multi_select")) {
      properties[names.location] = {
        multi_select: job.locations.map((name) => ({ name: sanitizeSelectName(name) }))
      };
    } else if (has(names.location, "rich_text")) {
      properties[names.location] = { rich_text: splitRichText(job.locations.join(", ")) };
    }
  }

  if (job.skills && job.skills.length && has(names.skills, "multi_select")) {
    properties[names.skills] = {
      multi_select: job.skills.map((name) => ({ name: sanitizeSelectName(name) }))
    };
  }

  if (job.salary && has(names.salary, "rich_text")) {
    properties[names.salary] = { rich_text: splitRichText(job.salary) };
  }

  if (job.url && has(names.url, "url")) {
    properties[names.url] = { url: job.url };
  }

  return properties;
}
