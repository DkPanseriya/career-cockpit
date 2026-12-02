// Small line icons drawn here, 16 px on a 16 grid, stroke in currentColor. No icon font, no network.
import { svg } from './dom.js';

const P = {
  today: [['circle', { cx: 8, cy: 8, r: 6 }], ['path', { d: 'M2.5 8.6h3.2M10.3 8.6h3.2M6.4 8.6 8 10.2l1.6-1.6' }]],
  board: [['rect', { x: 2, y: 2.5, width: 3.2, height: 11, rx: 1 }], ['rect', { x: 6.4, y: 2.5, width: 3.2, height: 7.5, rx: 1 }], ['rect', { x: 10.8, y: 2.5, width: 3.2, height: 9, rx: 1 }]],
  people: [['circle', { cx: 6, cy: 5.5, r: 2.4 }], ['path', { d: 'M1.8 13.5c.5-2.4 2.2-3.8 4.2-3.8s3.7 1.4 4.2 3.8' }], ['path', { d: 'M10.6 3.4a2.3 2.3 0 0 1 0 4.4M12 9.9c1.2.5 2 1.7 2.3 3.6' }]],
  events: [['rect', { x: 2, y: 3.2, width: 12, height: 10.6, rx: 1.6 }], ['path', { d: 'M2 6.6h12M5.2 1.8v2.8M10.8 1.8v2.8' }]],
  pin: [['path', { d: 'M8 14s4.5-4.2 4.5-7.6A4.5 4.5 0 0 0 3.5 6.4C3.5 9.8 8 14 8 14Z' }], ['circle', { cx: 8, cy: 6.4, r: 1.5 }]],
  clock: [['circle', { cx: 8, cy: 8, r: 6 }], ['path', { d: 'M8 4.8V8l2.2 1.4' }]],
  arrow: [['path', { d: 'M3 8h9.5M9 4.5 12.5 8 9 11.5' }]],
  via: [['path', { d: 'M3 12.5 12.5 3M6.5 3h6v6' }]],
  check: [['path', { d: 'M3.2 8.4 6.6 11.6 12.8 4.6' }]],
  link: [['path', { d: 'M6.6 9.4a2.6 2.6 0 0 0 3.7 0l2.2-2.2a2.6 2.6 0 0 0-3.7-3.7l-.7.7M9.4 6.6a2.6 2.6 0 0 0-3.7 0L3.5 8.8a2.6 2.6 0 0 0 3.7 3.7l.7-.7' }]],
  job: [['rect', { x: 2, y: 4.8, width: 12, height: 8.4, rx: 1.4 }], ['path', { d: 'M5.8 4.8V3.4c0-.5.4-.9.9-.9h2.6c.5 0 .9.4.9.9v1.4M2 8.4h12' }]],
  person: [['circle', { cx: 8, cy: 5.6, r: 2.6 }], ['path', { d: 'M3 13.6c.6-2.6 2.6-4 5-4s4.4 1.4 5 4' }]],
  event: [['rect', { x: 2.4, y: 3.4, width: 11.2, height: 10, rx: 1.4 }], ['path', { d: 'M2.4 6.6h11.2M5.4 2v2.6M10.6 2v2.6M6.6 9.6h2.8' }]],
  lead: [['path', { d: 'M2 9.2 3.8 3.5h8.4L14 9.2v3.3c0 .5-.4.9-.9.9H2.9a.9.9 0 0 1-.9-.9V9.2Zm0 0h3.4l.9 1.6h3.4l.9-1.6H14' }]],
  inbox: [['path', { d: 'M2 9.2 3.8 3.5h8.4L14 9.2v3.3c0 .5-.4.9-.9.9H2.9a.9.9 0 0 1-.9-.9V9.2Zm0 0h3.4l.9 1.6h3.4l.9-1.6H14' }]],
  plus: [['path', { d: 'M8 3v10M3 8h10' }]],
  display: [['circle', { cx: 8, cy: 8, r: 5.8 }], ['path', { d: 'M8 2.2v11.6' }], ['path', { d: 'M8 2.2a5.8 5.8 0 0 1 0 11.6Z', class: 'fill' }]],
  trash: [['path', { d: 'M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.7 9h5.6l.7-9' }]],
  search: [['circle', { cx: 7, cy: 7, r: 4.5 }], ['path', { d: 'M10.4 10.4 14 14' }]],
  keys: [['rect', { x: 1.5, y: 4, width: 13, height: 8.5, rx: 1.5 }], ['path', { d: 'M4 7h.01M6.5 7h.01M9 7h.01M11.5 7h.01M5 10h6' }]],
};

/** An icon by name, hidden from assistive tech (the control carries the words). */
export function icon(name, cls = '') {
  const parts = P[name] || [];
  return svg('svg', { viewBox: '0 0 16 16', width: 16, height: 16, class: `ico ${cls}`.trim(), 'aria-hidden': 'true', focusable: 'false' },
    parts.map(([tag, attrs]) => svg(tag, attrs)));
}

/** The brand mark: an attitude indicator, horizon slightly banked. */
export function brandMark() {
  return svg('svg', { viewBox: '0 0 24 24', width: 22, height: 22, class: 'mark', 'aria-hidden': 'true', focusable: 'false' },
    svg('circle', { cx: 12, cy: 12, r: 10, class: 'mark-ring' }),
    svg('path', { d: 'M3.2 13.6 20.8 10.4', class: 'mark-horizon' }),
    svg('path', { d: 'M8 15.4h2.6l1.4 1.6 1.4-1.6H16', class: 'mark-wing' }));
}
