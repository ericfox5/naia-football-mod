// RPCS3's two patch files as text in, text out (no file access here, so every rewrite is tested on samples):
//   patches/imported_patch.yml   "Version: 1.2", then one top-level key per executable hash (PPU-<sha1>:) holding the
//                                patch entries at two-space indent; each entry has a Games: map title -> serial ->
//                                [ app versions ]
//   config/patch_config.yml      hash -> entry name -> game title -> serial -> app version -> Enabled: true
// The D3 installer only ever adds or removes ITS OWN game (title + serial) inside an entry. Other games' lines (the
// original NCAA Football 14 listing, other mods), other hashes, comments and the file's line endings stay as they are.
// Based on football-sim-project installer/src/online/patch-files.ts, but that one replaces whole entries, which would
// drop the BLUS31159 lines; this one works per game.
import type { GameId } from './constants.ts';

export interface PatchEntry { name: string; block: string }

// ---- a small indentation tree: enough YAML for these two files ---------------------------------------------------
interface Node { line: string; indent: number; key: string | null; children: Node[] }
interface Doc { root: Node; eol: string }
const KEY = /^(\s*)("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^\s#'"\-[{][^#]*?)\s*:(?:\s|$)/;
const keyName = (raw: string) => (raw.startsWith('"') ? raw.slice(1, -1).replace(/\\(["\\])/g, '$1') : raw.startsWith("'") ? raw.slice(1, -1).replace(/''/g, "'") : raw);
const lineNode = (line: string): Node => {
  const m = KEY.exec(line), indent = line.length - line.trimStart().length;
  return { line, indent, key: m ? keyName(m[2]!) : null, children: [] };
};
function parse(text: string | null): Doc {
  const t = text ?? '', eol = t.includes('\r\n') ? '\r\n' : '\n', lines = t.split(/\r?\n/);
  if (lines.at(-1) === '') lines.pop();
  const root: Node = { line: '', indent: -1, key: null, children: [] }, stack: Node[] = [root];
  for (const line of lines) {
    if (!line.trim() || /^\s*#/.test(line)) { stack.at(-1)!.children.push({ line, indent: Infinity, key: null, children: [] }); continue; }
    const n = lineNode(line);
    while (stack.length > 1 && stack.at(-1)!.indent >= n.indent) stack.pop();
    stack.at(-1)!.children.push(n); stack.push(n);
  }
  return { root, eol };
}
function print(doc: Doc): string {
  const out: string[] = [];
  const walk = (n: Node) => { for (const c of n.children) { out.push(c.line); walk(c); } };
  walk(doc.root);
  while (out.length && !out.at(-1)!.trim()) out.pop();
  return out.length ? out.join(doc.eol) + doc.eol : '';
}
const printNodes = (children: Node[]) => print({ root: { line: '', indent: -1, key: null, children }, eol: '\n' });
const child = (n: Node | undefined, key: string) => n?.children.find((c) => c.key === key);
const keyed = (n: Node) => n.children.filter((c) => c.key !== null || (c.indent !== Infinity && c.line.trim()));
function removeChild(n: Node, c: Node) { const tail = takeTrailing(c); n.children.splice(n.children.indexOf(c), 1); deepest(n).children.push(...tail); }
// Blank and comment lines hang under the line before them, so the blank line that ends a section sits under its
// deepest last line. takeTrailing cuts those off; addChild/replaceChild put them back after the new lines.
function takeTrailing(n: Node): Node[] {
  const out: Node[] = [];
  for (let d: Node | undefined = n; d && d.children.length;) {
    let k = d.children.length; while (k > 0 && d.children[k - 1]!.indent === Infinity) k--;
    out.unshift(...d.children.splice(k));
    d = d.children.at(-1);
  }
  return out;
}
const deepest = (n: Node) => { let d = n; while (d.children.length) d = d.children.at(-1)!; return d; };
function addChild(parent: Node, c: Node) { const tail = takeTrailing(parent); parent.children.push(c); deepest(c).children.push(...tail); }
function replaceChild(parent: Node, old: Node, c: Node) { const tail = takeTrailing(old); parent.children.splice(parent.children.indexOf(old), 1, c); deepest(c).children.push(...tail); }
const pad = (n: number) => ' '.repeat(n);
const q = (s: string) => `"${s.replace(/(["\\])/g, '\\$1')}"`;
/** Parses an entry block (two-space indented text) into nodes. */
function blockNodes(block: string): Node[] { return parse(block).root.children.filter((c) => c.indent !== Infinity); }

function section(doc: Doc, hash: string, create: boolean): Node | undefined {
  let s = child(doc.root, hash);
  if (!s && create) {
    const d = deepest(doc.root);
    if (d !== doc.root && d.line.trim()) d.children.push({ line: '', indent: Infinity, key: null, children: [] });
    s = lineNode(`${hash}:`); doc.root.children.push(s);
  }
  return s;
}

// ---- patches/imported_patch.yml ------------------------------------------------------------------------------------
export type MergeResult = 'added' | 'game added' | 'already' | 'replaced';
/** Entry text as shipped for one game only: the Games map holds just that game. */
export function entryForGame(block: string, game: GameId): string {
  const [entry] = blockNodes(block); if (!entry?.key) throw new Error('not a patch entry block');
  const games = child(entry, 'Games'); if (!games) throw new Error(`"${entry.key}" has no Games:`);
  const gi = games.indent;
  games.children = [lineNode(`${pad(gi + 2)}${q(game.title)}:`)];
  games.children[0]!.children = [lineNode(`${pad(gi + 4)}${game.serial}: [ ${game.versions.join(', ')} ]`)];
  return print({ root: { line: '', indent: -1, key: null, children: [entry] }, eol: '\n' });
}
/** Lists `game` in each entry. Missing entries are added as shipped (their Games list only `game`). An entry that is
 *  already there keeps its own bytes and other games; only `game` is added to its Games list. With `replace` set, the
 *  entry is ours alone (the own-saves entry): a different copy is replaced by the shipped one. */
export function mergePatches(text: string | null, hash: string, entries: (PatchEntry & { replace?: boolean })[], game: GameId): { text: string; results: Record<string, MergeResult>; differs: string[] } {
  const doc = parse(text && text.trim() ? text : 'Version: 1.2\n');
  const sec = section(doc, hash, true)!, results: Record<string, MergeResult> = {}, differs: string[] = [];
  for (const e of entries) {
    const want = blockNodes(entryForGame(e.block, game))[0]!, have = child(sec, e.name);
    if (!have) { addChild(sec, want); results[e.name] = 'added'; continue; }
    if (e.replace) {
      if (printNodes([have]).trim() === printNodes([want]).trim()) { results[e.name] = 'already'; continue; }
      replaceChild(sec, have, want); results[e.name] = 'replaced'; continue;
    }
    const body = (n: Node) => printNodes(n.children.filter((c) => c.key !== 'Games'));
    if (body(have).trim() !== body(want).trim()) differs.push(e.name);
    let games = child(have, 'Games');
    if (!games) { games = lineNode(`${pad(have.indent + 2)}Games:`); have.children.unshift(games); }
    let title = child(games, game.title);
    const serialLine = `${pad(games.indent + 4)}${game.serial}: [ ${game.versions.join(', ')} ]`;
    if (!title) { title = lineNode(`${pad(games.indent + 2)}${q(game.title)}:`); addChild(games, title); }
    const s = child(title, game.serial);
    if (s && s.line === serialLine) { results[e.name] = 'already'; continue; }
    if (s) s.line = serialLine; else addChild(title, lineNode(serialLine));
    results[e.name] = 'game added';
  }
  const out = print(doc);
  return { text: text !== null && out === text ? text : out, results, differs };
}
/** Takes `game` out of each named entry; an entry left with no game at all is removed. */
export function unlistPatches(text: string | null, hash: string, names: string[], game: GameId): { text: string; removed: string[]; unlisted: string[] } {
  const doc = parse(text), sec = section(doc, hash, false), removed: string[] = [], unlisted: string[] = [];
  if (!sec || text === null) return { text: text ?? '', removed, unlisted };
  for (const name of names) {
    const e = child(sec, name), games = child(e, 'Games'), title = child(games, game.title), s = child(title, game.serial);
    if (!e || !games || !title || !s) continue;
    removeChild(title, s);
    if (!keyed(title).length) removeChild(games, title);
    if (!keyed(games).length) { removeChild(sec, e); removed.push(name); } else unlisted.push(name);
  }
  return { text: removed.length || unlisted.length ? print(doc) : text, removed, unlisted };
}
/** Which of the names list `game` in the patch file. */
export function listedFor(text: string | null, hash: string, names: string[], game: GameId): string[] {
  const sec = section(parse(text), hash, false);
  return names.filter((n) => !!child(child(child(child(sec, n), 'Games'), game.title), game.serial));
}

// ---- config/patch_config.yml ---------------------------------------------------------------------------------------
/** Turns each entry on for `game` (every version in game.versions); other games' switches are left alone. */
export function enablePatches(text: string | null, hash: string, names: string[], game: GameId): { text: string; changed: string[] } {
  const doc = parse(text), changed: string[] = [];
  const sec = section(doc, hash, true)!;
  for (const name of names) {
    let did = false;
    let e = child(sec, name); if (!e) { e = lineNode(`  ${q(name)}:`); addChild(sec, e); did = true; }
    let t = child(e, game.title); if (!t) { t = lineNode(`${pad(e.indent + 2)}${game.title}:`); addChild(e, t); did = true; }
    let s = child(t, game.serial); if (!s) { s = lineNode(`${pad(t.indent + 2)}${game.serial}:`); addChild(t, s); did = true; }
    for (const v of game.versions) {
      let vn = child(s, v); if (!vn) { vn = lineNode(`${pad(s.indent + 2)}${v}:`); addChild(s, vn); did = true; }
      const en = child(vn, 'Enabled'), line = `${pad(vn.indent + 2)}Enabled: true`;
      if (!en) { addChild(vn, lineNode(line)); did = true; } else if (!/:\s*true\s*$/.test(en.line)) { en.line = line; did = true; }
    }
    if (did) changed.push(name);
  }
  if (!changed.length && text !== null) return { text, changed };
  return { text: print(doc), changed };
}
/** Removes `game`'s switches from each entry; an entry left empty is removed. */
export function disablePatches(text: string | null, hash: string, names: string[], game: GameId): { text: string; changed: string[] } {
  const doc = parse(text), sec = section(doc, hash, false), changed: string[] = [];
  if (!sec || text === null) return { text: text ?? '', changed };
  for (const name of names) {
    const e = child(sec, name), t = child(e, game.title), s = child(t, game.serial);
    if (!e || !t || !s) continue;
    removeChild(t, s); if (!keyed(t).length) removeChild(e, t); if (!keyed(e).length) removeChild(sec, e);
    changed.push(name);
  }
  return { text: changed.length ? print(doc) : text, changed };
}
export function isEnabled(text: string | null, hash: string, name: string, game: GameId): boolean {
  const s = child(child(child(section(parse(text), hash, false), name), game.title), game.serial);
  return !!s && game.versions.every((v) => /:\s*true\s*$/.test(child(child(s, v), 'Enabled')?.line ?? ''));
}

/** be32/utf8 addresses an entry block writes (for the build-time overlap check). */
export const patchAddresses = (block: string) => [...block.matchAll(/^\s*- \[ *(?:be32|be16|byte|utf8|be64|bef32|bef64) *, *(0x[0-9a-fA-F]+)/gm)].map((m) => Number(m[1]));
