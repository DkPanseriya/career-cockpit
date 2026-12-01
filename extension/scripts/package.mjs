#!/usr/bin/env node
// Builds the zip to upload to the Chrome Web Store.
//   node scripts/package.mjs            -> dist/application-tracker-<version>.zip
//
// What it does, and why:
//   - copies only what the extension loads (no tests, no backend, no node_modules, no docs);
//   - removes "key" from the manifest: the store rejects it and assigns its own extension id
//     (the key only pins the id of the unpacked development build);
//   - leaves out the files of the features that are switched off (mail scan, autofill), and
//     stops if anything that ships still imports one of them, so a reviewer never finds
//     code for something the listing says the extension does not do;
//   - writes the zip itself (no dependency), with forward slashes in every entry name.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHIP = ['manifest.json', 'background.js', 'content_script.js', 'popup.html', 'popup.css', 'popup.js', 'welcome.html', 'icons', 'lib'];
// Dormant while FEATURES.mailScan and FEATURES.autofill are false (lib/config.js).
const DORMANT = ['content_autofill.js', 'content_gmail.js', 'profile.html', 'profile-page.js',
  'lib/autofill.js', 'lib/autofill-background.js', 'lib/mail-scan.js', 'lib/mailscan-background.js', 'lib/app-index.js', 'lib/profile.js'];
const SKIP_NAMES = new Set(['.DS_Store', 'Thumbs.db', 'icon.svg']);

function walk(rel, out = []) {
  const abs = path.join(ROOT, rel);
  if (!fs.existsSync(abs)) throw new Error(`Missing ${rel}`);
  if (fs.statSync(abs).isDirectory()) {
    for (const name of fs.readdirSync(abs).sort()) walk(path.posix.join(rel, name), out);
  } else if (!SKIP_NAMES.has(path.basename(rel)) && !DORMANT.includes(rel)) {
    out.push(rel);
  }
  return out;
}

const features = fs.readFileSync(path.join(ROOT, 'lib/config.js'), 'utf8');
for (const f of ['mailScan', 'autofill']) {
  if (!new RegExp(`${f}:\\s*false`).test(features)) throw new Error(`FEATURES.${f} is not false: this script packages the build without it. Ship that feature's files and update PRIVACY.md and the store listing first.`);
}
if (/REPLACE_WITH_GOOGLE_CLIENT_ID/.test(features)) console.warn('WARNING: lib/config.js still has the placeholder Google client id. Google Sheets sign-in will not work in this build.');

const files = SHIP.flatMap((rel) => walk(rel));
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
delete manifest.key;
const version = manifest.version;

// Nothing that ships may load a dormant file.
const dormantNames = DORMANT.map((d) => path.basename(d));
for (const rel of files.filter((f) => /\.(js|html|json)$/.test(f))) {
  const text = rel === 'manifest.json' ? JSON.stringify(manifest) : fs.readFileSync(path.join(ROOT, rel), 'utf8');
  for (const name of dormantNames) {
    const re = new RegExp(`(import[^;\\n]*|src=|href=|files:\\s*\\[[^\\]]*|getURL\\()["'][^"']*${name.replace('.', '\\.')}["']`);
    if (re.test(text)) throw new Error(`${rel} still loads ${name}, which is not packaged.`);
  }
}

// ---- a small zip writer (deflate), entry names with forward slashes
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const DOS_TIME = 0;
const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;       // fixed date: the same input gives the same zip

const parts = [];
const central = [];
let offset = 0;
for (const rel of files) {
  const data = rel === 'manifest.json' ? Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`) : fs.readFileSync(path.join(ROOT, rel));
  const comp = zlib.deflateRawSync(data, { level: 9 });
  const name = Buffer.from(rel, 'utf8');
  const head = Buffer.alloc(30);
  head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x0800, 6); head.writeUInt16LE(8, 8);
  head.writeUInt16LE(DOS_TIME, 10); head.writeUInt16LE(DOS_DATE, 12); head.writeUInt32LE(crc32(data), 14);
  head.writeUInt32LE(comp.length, 18); head.writeUInt32LE(data.length, 22); head.writeUInt16LE(name.length, 26); head.writeUInt16LE(0, 28);
  const cen = Buffer.alloc(46);
  cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(0x0800, 8); cen.writeUInt16LE(8, 10);
  cen.writeUInt16LE(DOS_TIME, 12); cen.writeUInt16LE(DOS_DATE, 14); cen.writeUInt32LE(crc32(data), 16);
  cen.writeUInt32LE(comp.length, 20); cen.writeUInt32LE(data.length, 24); cen.writeUInt16LE(name.length, 28);
  cen.writeUInt32LE(offset, 42);
  parts.push(head, name, comp);
  central.push(cen, name);
  offset += head.length + name.length + comp.length;
}
const centralSize = central.reduce((n, b) => n + b.length, 0);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
end.writeUInt32LE(centralSize, 12); end.writeUInt32LE(offset, 16);

const outDir = path.join(ROOT, 'dist');
fs.mkdirSync(outDir, { recursive: true });
const out = path.join(outDir, `application-tracker-${version}.zip`);
fs.writeFileSync(out, Buffer.concat([...parts, ...central, end]));
console.log(`${path.relative(ROOT, out)}: ${files.length} files, ${fs.statSync(out).size} bytes, version ${version}, manifest without "key".`);
console.log(`Left out (features off): ${DORMANT.join(', ')}`);
