// Real stadium names for the division's teams from the Wikipedia infobox of each program's football article.
//   node stadium-names.mjs [--refresh]
// Reads research-teams-locked.csv, fetches "<school> <nickname> football" (hyphen and en dash spellings, redirects
// followed; a Wikipedia search for the rest) and reads `Stadium` and `StadCapacity` from the article's
// "Infobox college football team". Season articles ("1966 ...") are never used.
// whose title is a football program article naming the nickname, and reads `stadium` (and `capacity` if present) from
// its infobox wikitext. Writes control\stadiums\stadium-names.csv (team, name, capacity, source article, status) and a
// raw cache (wiki-cache.json) so reruns do not hit the network. A name is only "ok" when the article title contains
// the nickname and "football"; everything else stays a placeholder for review.
import fs from 'node:fs'; import path from 'node:path';
import { loadDivision } from '../division/division.mjs';
const DIV = loadDivision();
const TEAMS = DIV.rosterFile('teams');
const OUT = DIV.rosterDir('control', 'stadiums');
const CACHE = path.join(OUT, 'wiki-cache.json');
const UA = `${DIV.identity.leagueTool}-stadium-names/1.0 (research script)`;

function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; continue; }
    if (c === '"') q = true; else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); cell = ''; if (row.some((x) => x !== '')) rows.push(row); row = []; }
    else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  const head = rows.shift().map((h) => h.replace(/^\uFEFF/, ''));
  return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}
const csvCell = (v) => { const s = String(v ?? ''); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const api = async (params) => {
  const u = 'https://en.wikipedia.org/w/api.php?' + new URLSearchParams({ format: 'json', formatversion: '2', ...params });
  for (let k = 0; k < 6; k++) { const r = await fetch(u, { headers: { 'User-Agent': UA } }); if (r.ok) return r.json(); await new Promise((s) => setTimeout(s, 20000 * (k + 1))); }
  throw new Error(`wikipedia ${u}`);
};
// infobox value: `| stadium = [[A|B]]` -> B; strip refs, templates, html, footnotes
function infobox(wt, key) {
  const m = new RegExp(`\\|\\s*${key}\\s*=([^\\n]*)`, 'i').exec(wt); if (!m) return '';
  let v = m[1].replace(/<ref[^>]*\/>/g, '').replace(/<ref[\s\S]*?<\/ref>/g, '').replace(/<br\s*\/?>.*$/i, '').replace(/<[^>]+>/g, '');
  v = v.replace(/\[https?:\S+\s([^\]]+)\]/g, '$1').replace(/\{\{[^}]*\}\}/g, '').replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1').replace(/'''?/g, '').replace(/\s+/g, ' ').trim();
  return v.replace(/[,;]\s*$/, '');
}

// infobox names too long for STAD.SNAM (39 characters), shortened from the same infobox text
const SHORT = DIV.map('stadium-names', 'team', 'stadium'); // hand corrections: data/stadium-names.csv
const refresh = process.argv.includes('--refresh');
fs.mkdirSync(OUT, { recursive: true });
// cache: { pages: { title: wikitext|'' }, search: { team: [titles] }, resolved: { team: title } }
let cache = !refresh && fs.existsSync(CACHE) ? JSON.parse(fs.readFileSync(CACHE, 'utf8')) : {};
if (!cache.pages) cache = { pages: {}, search: {}, resolved: {} }; // (older per-team cache layout is dropped)
const save = () => fs.writeFileSync(CACHE, JSON.stringify(cache, null, 1));
const teams = parseCsv(fs.readFileSync(TEAMS, 'utf8'));
const school = (t) => t.team.replace(/\s*\([^)]*\)/g, '');
const guesses = (t) => [...new Set([`${school(t)} ${t.nickname} football`, `${school(t).replace(/-/g, '–')} ${t.nickname} football`])];
const okTitle = (title, t) => /football$/i.test(title) && !/^\d{4}\b/.test(title) && title.toLowerCase().includes(t.nickname.toLowerCase().split(/\s+/).pop());
// 1. guessed titles, 40 per request (redirects followed)
async function fetchPages(titles) {
  for (let i = 0; i < titles.length; i += 40) {
    const chunk = titles.slice(i, i + 40);
    const r = await api({ action: 'query', titles: chunk.join('|'), prop: 'revisions', rvprop: 'content', rvslots: 'main', redirects: '1' });
    const map = new Map(); for (const x of r.query?.normalized ?? []) map.set(x.from, x.to); for (const x of r.query?.redirects ?? []) map.set(x.from, x.to);
    const got = new Map((r.query?.pages ?? []).map((p) => [p.title, p.missing ? '' : p.revisions?.[0]?.slots?.main?.content ?? '']));
    for (const t of chunk) { let k = t; for (let n = 0; n < 3 && map.has(k); n++) k = map.get(k); cache.pages[t] = got.get(k) ?? ''; if (k !== t) cache.pages[`→${t}`] = k; }
    save(); await new Promise((s) => setTimeout(s, 1500));
  }
}
await fetchPages(teams.flatMap(guesses).filter((x) => !(x in cache.pages)));
for (const t of teams) { const g = guesses(t).find((x) => cache.pages[x]); if (g) cache.resolved[t.team] = g; }
// 2. search for the rest, one by one
for (const t of teams) {
  const r0 = cache.resolved[t.team]; if (r0 && infobox(cache.pages[r0], 'Stadium')) continue; // a page with a stadium
  if (!cache.search[t.team]) { const s = await api({ action: 'query', list: 'search', srsearch: `${school(t)} ${t.nickname} football`, srlimit: '8' }); cache.search[t.team] = (s.query?.search ?? []).map((h) => h.title); save(); await new Promise((r) => setTimeout(r, 1500)); }
  const title = cache.search[t.team].find((h) => okTitle(h, t));
  if (title) { if (!(title in cache.pages)) await fetchPages([title]); if (cache.pages[title] && infobox(cache.pages[title], 'Stadium')) cache.resolved[t.team] = title; }
}
save();
const rows = [];
for (const t of teams) {
  const key = cache.resolved[t.team] ?? ''; const wt = key ? cache.pages[key] : ''; const title = cache.pages[`→${key}`] ?? key;
  const stadium = SHORT[t.team] ?? (wt ? infobox(wt, 'Stadium') : '').replace(/[–—]/g, '-');
  const capacity = ((wt ? infobox(wt, 'StadCapacity') || infobox(wt, 'stadium_capacity') : '').match(/\d[\d,]*/)?.[0] ?? '').replace(/,/g, '');
  const schoolWord = school(t).split(/[\s\-–]/)[0].toLowerCase();
  // the football article, or the athletics-programme article Wikipedia redirects "<school> <nickname> football" to
  // (its infobox Stadium is the football stadium); never a university article or a season article
  const tl = (title || '').toLowerCase().replace(/–/g, '-'), nick = t.nickname.toLowerCase();
  const titleOk = !!title && !/^\d{4}/.test(title) && tl.includes(nick.split(/\s+/).pop()) && (tl.includes(schoolWord) || /football$/.test(tl));
  const ok = titleOk && !!stadium;
  rows.push({ team: t.team, stadium: ok ? stadium : '', capacity: ok ? capacity : '', note: ok && !/football$/i.test(title) ? 'athletics-programme article (football title redirects here)' : '', status: ok ? 'ok' : title ? (stadium ? 'article title does not match the school' : 'no stadium in infobox') : 'no article found', article: title, source: title ? `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}` : '', raw: stadium });
}
const head = ['team', 'stadium', 'capacity', 'status', 'note', 'article', 'source', 'raw'];
fs.writeFileSync(path.join(OUT, 'stadium-names.csv'), [head.join(','), ...rows.map((r) => head.map((k) => csvCell(r[k])).join(','))].join('\r\n') + '\r\n');
console.log(`${rows.filter((r) => r.status === 'ok').length}/${rows.length} stadium names from Wikipedia infoboxes -> ${path.join(OUT, 'stadium-names.csv')}`);
for (const r of rows.filter((r) => r.status !== 'ok')) console.log(`  ${r.team}: ${r.status} (${r.article || '-'}) ${r.raw}`);
