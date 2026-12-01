/**
 * Capture queue: the script that lives inside your own Google Sheet.
 *
 * It turns the sheet into a small private queue. Your phone saves to it; the capture
 * tool on your laptop reads it and writes Claude's verdict back into the same row.
 * Requests go from your device to Google, and the rows stay in your sheet.
 *
 * Every request must carry your key. Get it from the sheet menu: Capture > Show my key.
 * Anyone without the key gets "wrong-key" and sees nothing.
 *
 * It does three things and nothing else:
 *   save    one row per shared link (the same link twice stays one row)
 *   list    the rows with a given status
 *   update  kind, verdict, next step, result and status of one row
 */

var VERSION = '2.0.0';
var SHEET_NAME = 'Inbox';
var COLUMNS = ['ID', 'Saved at', 'Source', 'Link', 'Text', 'Your note', 'Status', 'Kind', 'Verdict', 'Next step', 'Result', 'Updated'];
var KEYS = ['id', 'saved_at', 'source', 'link', 'text', 'note', 'status', 'kind', 'verdict', 'next_step', 'result', 'updated'];
var STATUSES = ['new', 'processed', 'sent back'];
var KINDS = ['job', 'person', 'event', 'company', 'other'];
var UPDATABLE = ['kind', 'verdict', 'next_step', 'result', 'status'];
var MAX_TEXT = 5000;

// ---------------------------------------------------------------- sheet menu

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('Capture')
    .addItem('Show my key', 'showKey')
    .addItem('Make a new key', 'newKey')
    .addToUi();
}

function showKey() {
  sheet_();
  SpreadsheetApp.getUi().alert(
    'Your capture key',
    getKey_() + '\n\nPaste it into the share page or your Shortcut, and into the capture tool on your laptop. ' +
      'Keep it private: anyone with this key and your web app link can add to and read this queue.',
    SpreadsheetApp.getUi().ButtonSet.OK
  );
}

function newKey() {
  PropertiesService.getScriptProperties().setProperty('CAPTURE_KEY', makeKey_());
  showKey();
}

function getKey_() {
  var props = PropertiesService.getScriptProperties();
  var key = props.getProperty('CAPTURE_KEY');
  if (!key) {
    key = makeKey_();
    props.setProperty('CAPTURE_KEY', key);
  }
  return key;
}

function makeKey_() {
  return Utilities.getUuid().replace(/-/g, '').slice(0, 24);
}

// ---------------------------------------------------------------- web app

function doGet(e) {
  return reply_(handle_(e && e.parameter ? e.parameter : {}));
}

// The share page posts JSON as text/plain, so the browser sends it without a preflight
// request, which Apps Script cannot answer.
function doPost(e) {
  var body = {};
  var raw = (e && e.postData && e.postData.contents) || '';
  try {
    body = JSON.parse(raw || '{}');
  } catch (err) {
    body = { action: 'save', text: raw };
  }
  var params = (e && e.parameter) || {};
  for (var k in params) if (body[k] === undefined) body[k] = params[k];
  return reply_(handle_(body));
}

function reply_(out) {
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function handle_(req) {
  try {
    if (!req.key || String(req.key) !== getKey_()) return { ok: false, error: 'wrong-key' };
    var action = req.action || 'list';
    if (action === 'save') return saveItem_(req);
    if (action === 'list') return { ok: true, version: VERSION, items: listItems_(req.status) };
    if (action === 'update') return updateItem_(req);
    return { ok: false, error: 'unknown-action' };
  } catch (err) {
    return { ok: false, error: 'server', detail: String((err && err.message) || err) };
  }
}

// ---------------------------------------------------------------- rows

function sheet_() {
  var book = SpreadsheetApp.getActiveSpreadsheet();
  var sh = book.getSheetByName(SHEET_NAME) || book.insertSheet(SHEET_NAME);
  if (sh.getLastRow() === 0) {
    sh.appendRow(COLUMNS);
    sh.setFrozenRows(1);
    var rule = SpreadsheetApp.newDataValidation().requireValueInList(STATUSES, true).build();
    sh.getRange(2, KEYS.indexOf('status') + 1, 999, 1).setDataValidation(rule);
  }
  return sh;
}

function rows_(sh) {
  var last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, COLUMNS.length).getValues();
}

function toItem_(row) {
  var item = {};
  for (var i = 0; i < KEYS.length; i++) {
    var v = row[i];
    item[KEYS[i]] = Object.prototype.toString.call(v) === '[object Date]' ? v.toISOString() : String(v === null || v === undefined ? '' : v);
  }
  item.status = normaliseStatus(item.status) || 'new';
  return item;
}

function toRow_(item) {
  return KEYS.map(function (k) { return safeCell(item[k]); });
}

function listItems_(status) {
  var wanted = String(status || '').split(',').map(normaliseStatus).filter(Boolean);
  return rows_(sheet_())
    .filter(function (r) { return r[0]; })
    .map(toItem_)
    .filter(function (it) { return !wanted.length || wanted.indexOf(it.status) >= 0; });
}

function saveItem_(req) {
  var share = splitShare(String(req.text || '').slice(0, MAX_TEXT), String(req.link || req.url || ''));
  var note = String(req.note || '').trim().slice(0, MAX_TEXT);
  if (!share.link && !share.text) return { ok: false, error: 'empty' };

  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var sh = sheet_();
    var items = rows_(sh).map(toItem_);
    var at = findDuplicate(items, share.link);
    if (at >= 0) {
      var merged = mergeNote(items[at], note, new Date().toISOString());
      if (merged.changed) sh.getRange(at + 2, 1, 1, COLUMNS.length).setValues([toRow_(merged.item)]);
      return { ok: true, duplicate: true, item: merged.item };
    }
    var now = new Date().toISOString();
    var item = {
      id: 'q' + new Date().getTime().toString(36) + Math.floor(Math.random() * 1296).toString(36),
      saved_at: now,
      source: String(req.source || 'phone').slice(0, 20),
      link: share.link,
      text: share.text,
      note: note,
      status: 'new',
      kind: '', verdict: '', next_step: '', result: '',
      updated: now,
    };
    sh.appendRow(toRow_(item));
    return { ok: true, duplicate: false, item: item };
  } finally {
    lock.releaseLock();
  }
}

function updateItem_(req) {
  var fields = req.fields || {};
  if (typeof fields === 'string') {
    try { fields = JSON.parse(fields); } catch (err) { fields = {}; }
  }
  var check = checkUpdate(fields);
  if (check) return { ok: false, error: check };

  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var sh = sheet_();
    var items = rows_(sh).map(toItem_);
    for (var i = 0; i < items.length; i++) {
      if (items[i].id !== String(req.id)) continue;
      var item = applyUpdate(items[i], fields, new Date().toISOString());
      sh.getRange(i + 2, 1, 1, COLUMNS.length).setValues([toRow_(item)]);
      return { ok: true, item: item };
    }
    return { ok: false, error: 'not-found' };
  } finally {
    lock.releaseLock();
  }
}

// ---------------------------------------------------------------- pure helpers
// No Apps Script services below this line: test/sheet.test.mjs runs these in plain
// Node, and lib/link.mjs on the laptop must give the same answers (a parity test checks).

var TRACKING = /^(utm_\w+|trk|trkInfo|trackingId|refId|lipi|si|rcm|fbclid|gclid|gh_src|mc_cid|mc_eid|igshid|ref|src|originalSubdomain|lici|midToken|midSig|eid|otpToken)$/i;

function firstLink(text) {
  var m = String(text || '').match(/https?:\/\/[^\s<>"']+/);
  return m ? m[0].replace(/[),.;!?]+$/, '') : '';
}

// The same page shared twice is one item, whatever tracking the sharing app appended.
function normaliseLink(link) {
  var s = String(link || '').trim();
  var m = s.match(/^(https?):\/\/([^\/?#]+)([^?#]*)(\?[^#]*)?(#.*)?$/i);
  if (!m) return s;
  var host = m[2].toLowerCase().replace(/^www\./, '').replace(/^[a-z]{2}\.linkedin\.com$/, 'linkedin.com');
  var path = m[3].replace(/\/+$/, '');
  var query = (m[4] || '').slice(1).split('&').filter(function (p) {
    return p && !TRACKING.test(p.split('=')[0]);
  });
  return 'https://' + host + path + (query.length ? '?' + query.join('&') : '');
}

function splitShare(raw, link) {
  var text = String(raw || '');
  var url = String(link || '').trim() || firstLink(text);
  if (url) text = text.split(url).join(' ');
  return { link: url ? normaliseLink(url) : '', text: text.replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim() };
}

function findDuplicate(items, link) {
  var key = normaliseLink(link);
  if (!key) return -1;
  for (var i = 0; i < items.length; i++) {
    if (items[i].link && normaliseLink(items[i].link) === key) return i;
  }
  return -1;
}

// A second share of a saved link adds its note. A note on an item Claude already
// sorted is a new question, so the row goes back to "sent back".
function mergeNote(item, note, now) {
  var copy = {};
  for (var k in item) copy[k] = item[k];
  if (!note || String(copy.note || '').indexOf(note) >= 0) return { changed: false, item: copy };
  copy.note = copy.note ? copy.note + ' | ' + note : note;
  if (copy.status === 'processed') copy.status = 'sent back';
  copy.updated = now;
  return { changed: true, item: copy };
}

function normaliseStatus(s) {
  var t = String(s || '').trim().toLowerCase().replace(/[_-]+/g, ' ');
  return STATUSES.indexOf(t) >= 0 ? t : '';
}

function checkUpdate(fields) {
  if (fields.status !== undefined && !normaliseStatus(fields.status)) return 'bad-status';
  if (fields.kind !== undefined && fields.kind !== '' && KINDS.indexOf(String(fields.kind)) < 0) return 'bad-kind';
  return '';
}

function applyUpdate(item, fields, now) {
  var copy = {};
  for (var k in item) copy[k] = item[k];
  for (var i = 0; i < UPDATABLE.length; i++) {
    var key = UPDATABLE[i];
    if (fields[key] === undefined) continue;
    copy[key] = key === 'status' ? normaliseStatus(fields[key]) : String(fields[key]).slice(0, MAX_TEXT);
  }
  copy.updated = now;
  return copy;
}

// Text that starts with = + - @ would run as a formula in the sheet. A leading
// apostrophe keeps it as text and does not show.
function safeCell(v) {
  var s = String(v === null || v === undefined ? '' : v);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}
