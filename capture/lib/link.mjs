// Link handling on the laptop. These must answer exactly as the pure helpers at the end
// of sheet/Code.gs, so a link the Sheet calls a duplicate is a duplicate here too.
// test/link.test.mjs runs one table through both.

const TRACKING = /^(utm_\w+|trk|trkInfo|trackingId|refId|lipi|si|rcm|fbclid|gclid|gh_src|mc_cid|mc_eid|igshid|ref|src|originalSubdomain|lici|midToken|midSig|eid|otpToken)$/i;

export function firstLink(text) {
  const m = String(text || '').match(/https?:\/\/[^\s<>"']+/);
  return m ? m[0].replace(/[),.;!?]+$/, '') : '';
}

/** The same page shared twice is one item, whatever tracking the sharing app appended. */
export function normaliseLink(link) {
  const s = String(link || '').trim();
  const m = s.match(/^(https?):\/\/([^/?#]+)([^?#]*)(\?[^#]*)?(#.*)?$/i);
  if (!m) return s;
  const host = m[2].toLowerCase().replace(/^www\./, '').replace(/^[a-z]{2}\.linkedin\.com$/, 'linkedin.com');
  const path = m[3].replace(/\/+$/, '');
  const query = (m[4] || '').slice(1).split('&').filter((p) => p && !TRACKING.test(p.split('=')[0]));
  return `https://${host}${path}${query.length ? `?${query.join('&')}` : ''}`;
}

export function splitShare(raw, link) {
  let text = String(raw || '');
  const url = String(link || '').trim() || firstLink(text);
  if (url) text = text.split(url).join(' ');
  return {
    link: url ? normaliseLink(url) : '',
    text: text.replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim(),
  };
}
