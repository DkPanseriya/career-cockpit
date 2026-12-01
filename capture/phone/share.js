// Share page. Installed to the home screen on Android it appears in the share sheet; on
// a laptop the bookmark button opens it with the current page filled in. One tap saves
// to the queue you connected (your Google Sheet or a private GitHub repo). A save made
// offline waits on this device and goes out when you are back online. No server of ours
// is involved, and the page never shows or sorts your queue: Claude does that at your desk.
(function () {
  'use strict';
  var S = window.CaptureSend;
  var $ = function (id) { return document.getElementById(id); };
  var KEYS = { conn: 'capture.connection', queue: 'capture.waiting' };
  var SAVED = 'Saved. Claude will work through it at your desk.';

  function read(key) { try { return localStorage.getItem(key) || ''; } catch (e) { return ''; } }
  function write(key, value) { try { localStorage.setItem(key, value); return true; } catch (e) { return false; } }
  function connection() { try { return JSON.parse(read(KEYS.conn) || 'null'); } catch (e) { return null; } }
  function waiting() { try { return JSON.parse(read(KEYS.queue) || '[]'); } catch (e) { return []; } }
  function setWaiting(items) { return write(KEYS.queue, JSON.stringify(items)); }

  function say(msg, tone) {
    $('status').textContent = msg;
    $('status').className = tone || '';
  }
  function showWaiting() {
    var n = waiting().length;
    $('waiting').hidden = !n;
    $('waiting').textContent = n ? n + ' waiting on this device. They go out when you are back online.' : '';
  }

  // Oldest first, stopping at the first failure, so nothing goes out of order or is lost.
  var flushing = false;
  function flush() {
    var conn = connection();
    if (flushing || S.checkConnection(conn) || !waiting().length) return Promise.resolve({ sent: 0 });
    flushing = true;
    var sent = 0;
    function next() {
      var items = waiting();
      if (!items.length) return Promise.resolve();
      return S.sendOne(fetch.bind(window), conn, items[0]).then(function () {
        setWaiting(waiting().slice(1));
        sent++;
        return next();
      });
    }
    return next().then(function () { return { sent: sent }; }).finally(function () { flushing = false; showWaiting(); });
  }

  function save() {
    var parts = S.splitInput($('text').value);
    if (!parts.link && !parts.text) { say('Paste a link or some text first.', 'warn'); return; }
    var params = new URLSearchParams(location.search);
    var item = {
      link: parts.link,
      text: parts.text,
      note: $('note').value.trim(),
      source: $('compose').dataset.source || 'phone',
      at: new Date().toISOString(),
    };
    if (!setWaiting(waiting().concat([item]))) { say('This browser does not allow saving here. Check its privacy settings.', 'warn'); return; }
    $('text').value = '';
    $('note').value = '';
    showWaiting();
    if (S.checkConnection(connection())) {
      say('Kept on this device. Connect your queue in Settings to send it.', 'warn');
      $('settings').open = true;
      return;
    }
    say('Sending...');
    flush().then(function () {
      say(SAVED, 'ok');
      if (params.get('src') === 'laptop') setTimeout(function () { window.close(); }, 1500);
    }, function (e) {
      say(e.refused ? e.message : 'No connection. Kept on this device; it goes out when you are back online.', 'warn');
    });
  }

  function showSettings() {
    var conn = connection() || { type: 'sheet' };
    var type = conn.type || 'sheet';
    document.querySelectorAll('input[name="queue"]').forEach(function (r) { r.checked = r.value === type; });
    $('sheet-fields').hidden = type !== 'sheet';
    $('github-fields').hidden = type !== 'github';
    $('sheet-url').value = conn.type === 'sheet' ? conn.url || '' : '';
    $('repo').value = conn.type === 'github' ? conn.repo || '' : '';
  }

  function keep() {
    var type = (document.querySelector('input[name="queue"]:checked') || {}).value;
    var old = connection() || {};
    var conn = type === 'sheet'
      ? { type: 'sheet', url: $('sheet-url').value.trim(), key: $('sheet-key').value.trim() || (old.type === 'sheet' ? old.key : '') }
      : { type: 'github', repo: $('repo').value.trim().replace(/^https:\/\/github\.com\//, '').replace(/\/+$/, ''), token: $('token').value.trim() || (old.type === 'github' ? old.token : '') };
    var problem = S.checkConnection(conn);
    if (problem) { say(problem, 'warn'); return; }
    write(KEYS.conn, JSON.stringify(conn));
    $('sheet-key').value = '';
    $('token').value = '';
    $('settings').open = false;
    say('Connected.', 'ok');
    flush().catch(function () {});
  }

  function bookmarklet() {
    var base = location.origin + location.pathname;
    var code = "(function(){var u='" + base + "?src=laptop&url='+encodeURIComponent(location.href)+'&title='+encodeURIComponent(document.title)+'&text='+encodeURIComponent(String(window.getSelection()||''));window.open(u,'capture','width=440,height=600');})()";
    $('bookmarklet').setAttribute('href', 'javascript:' + code);
  }

  function start() {
    var p = new URLSearchParams(location.search);
    var shared = [p.get('title'), p.get('text'), p.get('url')].filter(Boolean).join('\n');
    if (shared) $('text').value = shared;
    $('compose').dataset.source = p.get('src') === 'laptop' ? 'laptop' : 'phone';
    if (shared) history.replaceState(null, '', location.pathname + (p.get('src') === 'laptop' ? '?src=laptop' : ''));
    $('save').addEventListener('click', save);
    $('keep').addEventListener('click', keep);
    $('forget').addEventListener('click', function () {
      try { localStorage.removeItem(KEYS.conn); } catch (e) { /* nothing kept */ }
      showSettings();
      say('Connection removed from this device.');
    });
    document.querySelectorAll('input[name="queue"]').forEach(function (r) {
      r.addEventListener('change', function () {
        $('sheet-fields').hidden = r.value !== 'sheet';
        $('github-fields').hidden = r.value !== 'github';
      });
    });
    showSettings();
    bookmarklet();
    $('settings').open = !!S.checkConnection(connection());
    addEventListener('online', function () { flush().catch(function () {}); });
    showWaiting();
    flush().catch(function () {});
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(function () {});
    $('text').focus();
  }

  start();
})();
