// The division config loader for Node (.mjs and TypeScript; Python has division.py with the same rules).
// Everything that differs between Division III and another division lives in divisions/<key>/division.json and the
// CSVs in divisions/<key>/data. A tool picks the division from, in this order: a --division <key> argument, the
// DIVISION environment variable, "d3". See divisions/README.md.
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import { fileURLToPath } from 'node:url';

export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const DIVISIONS_DIR = path.join(REPO, 'divisions');

export function divisionKey(argv = process.argv) {
  const i = argv.indexOf('--division');
  return (i >= 0 && argv[i + 1]) || process.env.DIVISION || 'd3';
}

// Minimal CSV reader (quotes, CRLF, # comment lines), the same rules as tools/uniforms/src/csv.mjs.
export function parseCsv(text) {
  const rows = []; let row = [], f = '', q = false;
  text = text.replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) { const c = text[i]; if (q) { if (c === '"' && text[i + 1] === '"') { f += '"'; i++; } else if (c === '"') q = false; else f += c; } else if (c === '"') q = true; else if (c === ',') { row.push(f); f = ''; } else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; } else f += c; }
  if (f || row.length) { row.push(f); rows.push(row); }
  const [head, ...body] = rows.filter((r) => r.some((x) => x.trim()) && !r[0].trim().startsWith('#'));
  return head ? body.map((r) => Object.fromEntries(head.map((h, i) => [h.trim(), (r[i] ?? '').trim()]))) : [];
}

function localVars() {
  const p = path.join(DIVISIONS_DIR, 'local.json');
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')).vars ?? {} : {};
}

const cache = new Map();
/** The division: the JSON as written, plus resolved paths and helpers. */
export function loadDivision(key = divisionKey()) {
  if (cache.has(key)) return cache.get(key);
  const dir = path.join(DIVISIONS_DIR, key), file = path.join(dir, 'division.json');
  if (!fs.existsSync(file)) throw new Error(`no division "${key}": ${file} is missing (divisions/README.md says how to add one)`);
  const cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (cfg.key !== key) throw new Error(`${file}: "key" is ${cfg.key}, the folder is ${key}`);
  const local = localVars();
  const vars = { REPO, DESKTOP: path.dirname(REPO), HOME: os.homedir(), LOCALAPPDATA: process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local') };
  const lookup = (name) => vars[name] ?? process.env[name] ?? local[name];
  /** ${NAME} tokens filled in; a token nobody defines is left as it is (pathOf then says which one). */
  const fill = (s) => { let v = String(s); for (let i = 0; i < 5; i++) { const w = v.replace(/\$\{([A-Z0-9_]+)\}/g, (m, n) => lookup(n) ?? m); if (w === v) break; v = w; } return v; };
  const abs = (s) => { const v = fill(s); return path.isAbsolute(v) || v.startsWith('${') ? path.normalize(v) : path.resolve(REPO, v); };
  const need = (what, v) => { const m = /\$\{([A-Z0-9_]+)\}/.exec(v); if (m) throw new Error(`${what}: ${m[1]} is not set (environment variable, or "vars" in divisions/local.json)`); return v; };

  const d = { ...cfg, dir, dataDir: path.join(dir, 'data') };
  /** A path of "paths" (roster, gameCopy, baseGame, modDrop, rpcs3, baseSave, simProject), absolute. */
  d.pathOf = (name, ...more) => { const v = name.split('.').reduce((o, k) => o?.[k], cfg.paths); if (typeof v !== 'string') throw new Error(`division ${key}: no path "${name}"`); return path.join(need(`path ${name}`, abs(v)), ...more); };
  /** Like pathOf but null instead of an error when a token is not set. */
  d.pathOrNull = (name, ...more) => { try { return d.pathOf(name, ...more); } catch { return null; } };
  /** A build folder of "paths.build"; DIVISION_BUILD_<NAME> redirects it (test builds). */
  d.buildDir = (name, ...more) => { const v = process.env[`DIVISION_BUILD_${name.toUpperCase()}`] ?? cfg.paths.build[name]; if (v === undefined) throw new Error(`division ${key}: no build folder "${name}"`); return path.join(abs(v), ...more); };
  /** A path written in the config (tokens filled; relative = inside the repo). */
  d.resolve = (s) => need(`path ${s}`, abs(s));
  d.rosterDir = (...more) => d.pathOf('roster', ...more);
  /** A file of "files", inside the roster folder. */
  d.rosterFile = (name) => { const v = cfg.files[name]; if (v === undefined) throw new Error(`division ${key}: no file "${name}"`); return d.rosterDir(...v.split('/')); };
  d.usrdir = (which, ...more) => d.pathOf(which, 'PS3_GAME', 'USRDIR', ...more);
  /** Rows of divisions/<key>/data/<name>.csv ([] when the file is absent: every table is optional). */
  d.table = (name) => { const p = path.join(d.dataDir, `${name}.csv`); return fs.existsSync(p) ? parseCsv(fs.readFileSync(p, 'utf8')) : []; };
  d.tablePath = (name) => path.join(d.dataDir, `${name}.csv`);
  /** A two-column table as an object. */
  d.map = (name, k, v) => Object.fromEntries(d.table(name).map((r) => [r[k], r[v]]));
  /** Tokens in a data value (a logo path in a CSV): ${ROSTER}, ${SIM}, ${REPO} ... with forward slashes. */
  const fwd = (p) => p.split(path.sep).join('/');
  d.expand = (s) => String(s ?? '').replace(/\$\{([A-Z0-9_]+)\}/g, (m, n) => (n === 'ROSTER' ? fwd(d.rosterDir()) : n === 'SIM' ? fwd(d.pathOf('simProject')) : lookup(n) !== undefined ? fwd(fill(String(lookup(n)))) : m));

  // ---- conferences and layouts
  d.atLarge = cfg.atLarge ?? null;
  /** Conferences plus the at-large group (when the division has one): every group a team can be "selected as". */
  d.groups = [...cfg.conferences, ...(d.atLarge ? [d.atLarge] : [])];
  // by the name in the team list's selected_as; a group's "aliases" are further selected_as values that mean the same
  // group (Division II: Northeastern State, an independent, is listed as seated with the MIAA)
  d.groupByName = new Map(d.groups.flatMap((g) => [g.name, ...(g.aliases ?? [])].map((n) => [n, g])));
  d.groupByKey = new Map(d.groups.map((g) => [g.key, g]));
  d.conferenceLogo = (logo) => d.rosterDir(...cfg.files.conferenceLogos.split('/'), `${logo}.png`);
  d.defaultLayout = cfg.layouts.default;
  d.layoutNames = Object.keys(cfg.layouts).filter((k) => k !== 'default');
  d.layout = (name = d.defaultLayout) => {
    const l = cfg.layouts[name]; if (!l || name === 'default') throw new Error(`unknown layout ${name} (${d.layoutNames.join(', ')})`);
    const slots = l.slots.map((s) => {
      // a member may be one of a conference's own divisions ("division": matched against division=<name> in the team's
      // notes), so one conference can fill both divisions of its slot
      const members = s.members.map((m) => { if (!d.groupByKey.has(m.key)) throw new Error(`layout ${name}: unknown conference key ${m.key}`); return { key: m.key, dgid: m.dgid ?? 30, ...(m.division ? { division: m.division } : {}) }; });
      if (new Set(members.map((m) => m.key)).size > 1 && !s.cnam) throw new Error(`layout ${name}: the shared slot CGID ${s.cgid} needs a "cnam"`);
      return { ...s, cgid: s.cgid, cnam: s.cnam ?? d.groupByKey.get(members[0].key).cnam, members, atLarge: !!d.atLarge && members.some((m) => m.key === d.atLarge.key) };
    });
    return { name, note: l.note, cgidNote: l.cgidNote ?? '', cgidRange: l.cgidRange ?? null, slots };
  };
  cache.set(key, d); return d;
}

/** Lays n items out in rows of at most `per`, each row centred: [{ row, col, inRow }] in order. Used wherever art
 *  shows one tile per conference, so a division with more or fewer conferences still fits. */
export function tileRows(n, per) {
  const out = [], rows = Math.ceil(n / per);
  for (let k = 0; k < n; k++) { const row = Math.floor(k / per); out.push({ row, col: k % per, inRow: row < rows - 1 ? per : n - per * (rows - 1) }); }
  return out;
}
