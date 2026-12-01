// Settings live in one file in your home folder: ~/.career-cockpit/config.json
//
//   {
//     "queues": {
//       "sheet":  { "url": "https://script.google.com/macros/s/.../exec", "key": "..." },
//       "github": { "repo": "your-user/career-inbox", "token": "..." },
//       "folder": { "path": "/full/path/to/career-inbox" }
//     },
//     "careerOps": "/full/path/to/career-ops",
//     "cv": "/full/path/to/cv.md"
//   }
//
// Every key is optional. Connect one queue or several.
// The data folder is <career-ops data_root>/data/cockpit/ when careerOps is set, else
// ~/CareerCockpit/data/. CAREER_COCKPIT_HOME replaces the home folder in both paths
// (tests and trial runs use it so they never touch the real files).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { locateCareerOps } from './careerops.mjs';
import { writeFileAtomic } from './tsv.mjs';

export const homeDir = () => process.env.CAREER_COCKPIT_HOME || os.homedir();
export const configFile = () => path.join(homeDir(), '.career-cockpit', 'config.json');

export function loadConfig() {
  let txt;
  try { txt = fs.readFileSync(configFile(), 'utf8'); } catch (e) {
    if (e.code === 'ENOENT') return { queues: {} };
    throw e;
  }
  let cfg;
  try { cfg = JSON.parse(txt.replace(/^﻿/, '')); } catch (e) {
    throw new Error(`${configFile()} is not valid JSON: ${e.message}`);
  }
  if (!cfg || typeof cfg !== 'object') cfg = {};
  if (!cfg.queues || typeof cfg.queues !== 'object') cfg.queues = {};
  return cfg;
}

export function saveConfig(cfg) {
  writeFileAtomic(configFile(), `${JSON.stringify(cfg, null, 2)}\n`);
  try { fs.chmodSync(configFile(), 0o600); } catch { /* not supported on every system */ }
}

const SETTABLE = {
  'sheet.url': ['queues', 'sheet', 'url'],
  'sheet.key': ['queues', 'sheet', 'key'],
  'github.repo': ['queues', 'github', 'repo'],
  'github.token': ['queues', 'github', 'token'],
  'folder.path': ['queues', 'folder', 'path'],
  careerOps: ['careerOps'],
  cv: ['cv'],
};
export const SETTABLE_KEYS = Object.keys(SETTABLE);

/** Set one value ("" removes it). Returns the new config. */
export function setValue(cfg, key, value) {
  const where = SETTABLE[key];
  if (!where) throw new Error(`Unknown setting "${key}". Use one of: ${SETTABLE_KEYS.join(', ')}`);
  let v = String(value ?? '').trim();
  if (key === 'github.repo') v = v.replace(/^https:\/\/github\.com\//, '').replace(/\/+$/, '');
  if (key === 'github.repo' && v && !/^[\w.-]+\/[\w.-]+$/.test(v)) throw new Error('The repo looks like your-user/career-inbox.');
  if (key === 'sheet.url' && v && !/^https:\/\//.test(v)) throw new Error('The Sheet web app address starts with https://');
  if (['folder.path', 'careerOps', 'cv'].includes(key) && v) v = path.resolve(v);
  let node = cfg;
  for (const k of where.slice(0, -1)) node = node[k] = node[k] && typeof node[k] === 'object' ? node[k] : {};
  if (v) node[where.at(-1)] = v; else delete node[where.at(-1)];
  for (const name of ['sheet', 'github', 'folder']) if (cfg.queues?.[name] && !Object.keys(cfg.queues[name]).length) delete cfg.queues[name];
  return cfg;
}

/** The config with secrets shortened, for printing. */
export function redacted(cfg) {
  const copy = JSON.parse(JSON.stringify(cfg));
  for (const [q, k] of [['sheet', 'key'], ['github', 'token']]) {
    const v = copy.queues?.[q]?.[k];
    if (v) copy.queues[q][k] = `${String(v).slice(0, 4)}...(${String(v).length} characters)`;
  }
  return copy;
}

/** Which queues are fully connected. */
export function connectedQueues(cfg) {
  const q = cfg.queues || {};
  const out = [];
  if (q.sheet?.url && q.sheet?.key) out.push('sheet');
  if (q.github?.repo) out.push('github');
  if (q.folder?.path) out.push('folder');
  return out;
}

/**
 * Where capture keeps its files, and what career-ops gave us.
 * { dataDir, careerOps: null | { folder, dataRoot, projectRoot }, cv }
 */
export function resolvePaths(cfg) {
  if (cfg.careerOps) {
    const found = locateCareerOps(cfg.careerOps);
    const cv = cfg.cv || (fs.existsSync(path.join(found.dataRoot, 'cv.md')) ? path.join(found.dataRoot, 'cv.md') : '');
    return { dataDir: path.join(found.dataRoot, 'data', 'cockpit'), careerOps: { folder: path.resolve(cfg.careerOps), ...found }, cv };
  }
  return { dataDir: path.join(homeDir(), 'CareerCockpit', 'data'), careerOps: null, cv: cfg.cv || '' };
}
