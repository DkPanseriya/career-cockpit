// How the share page talks to your queue. No page code in here, so test/phone.test.mjs
// can run it in Node. The share format matches lib/share.mjs on the laptop.
(function (root) {
  'use strict';

  function firstLink(text) {
    var m = String(text || '').match(/https?:\/\/[^\s<>"']+/);
    return m ? m[0].replace(/[),.;!?]+$/, '') : '';
  }

  function splitInput(raw) {
    var all = String(raw || '').trim();
    var link = firstLink(all);
    var text = link ? all.split(link).join(' ') : all;
    return { link: link, text: text.replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').trim() };
  }

  function shareBody(item) {
    var note = String(item.note || '').trim().replace(/\s*\n\s*/g, ' ');
    return [String(item.text || '').trim(), String(item.link || '').trim(), note ? 'Note: ' + note : '',
      '_shared ' + item.at + ' from ' + (item.source || 'phone') + '_'].filter(Boolean).join('\n\n');
  }

  function checkConnection(conn) {
    if (!conn || !conn.type) return 'Choose where your saves go.';
    if (conn.type === 'sheet') {
      if (!/^https:\/\/\S+$/.test(conn.url || '')) return 'Paste the web app address from your Google Sheet. It starts with https://script.google.com/';
      if (!conn.key) return 'Paste the key from the sheet menu Capture > Show my key.';
      return '';
    }
    if (conn.type === 'github') {
      if (!/^[\w.-]+\/[\w.-]+$/.test(conn.repo || '')) return 'The repo looks like your-user/career-inbox.';
      if (!conn.token) return 'Paste a GitHub token for that repo.';
      return '';
    }
    return 'Choose Google Sheet or GitHub.';
  }

  function requestFor(conn, item) {
    if (conn.type === 'sheet') {
      return {
        url: conn.url,
        init: {
          method: 'POST',
          // text/plain keeps the browser from sending a preflight request Apps Script cannot answer.
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({ key: conn.key, action: 'save', link: item.link, text: item.text, note: item.note, source: item.source || 'phone' }),
        },
      };
    }
    var words = (item.text || item.link || '').replace(/\s+/g, ' ');
    return {
      url: (conn.api || 'https://api.github.com') + '/repos/' + conn.repo + '/issues',
      init: {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + conn.token,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ title: '[capture] ' + words.slice(0, 70), body: shareBody(item) }),
      },
    };
  }

  function refused(message) {
    var err = new Error(message);
    err.refused = true;
    return err;
  }

  // Resolves when the queue has the item. Throws err.refused for a setup problem the
  // person must fix; any other error means "try again later".
  function sendOne(fetchFn, conn, item) {
    var req = requestFor(conn, item);
    return fetchFn(req.url, req.init).then(function (res) {
      if (conn.type === 'github') {
        if (res.status === 401 || res.status === 403 || res.status === 404) throw refused('GitHub refused this. Check the repo and token in Settings.');
        if (!res.ok) throw new Error('GitHub answered ' + res.status + '.');
        return { duplicate: false };
      }
      if (!res.ok) throw new Error('The Sheet answered ' + res.status + '.');
      return res.text().then(function (txt) {
        var j;
        try { j = JSON.parse(txt); } catch (e) { throw refused('The Sheet did not answer with data. Check the web app address and that it is deployed for Anyone.'); }
        if (!j.ok && j.error === 'wrong-key') throw refused('The Sheet refused the key. Copy it again from Capture > Show my key.');
        if (!j.ok) throw new Error('The Sheet answered: ' + j.error);
        return { duplicate: !!j.duplicate };
      });
    });
  }

  root.CaptureSend = {
    firstLink: firstLink,
    splitInput: splitInput,
    shareBody: shareBody,
    checkConnection: checkConnection,
    requestFor: requestFor,
    sendOne: sendOne,
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
