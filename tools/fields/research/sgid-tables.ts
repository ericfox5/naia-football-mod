// research (read only): every table in every saved DB (and the installed roster save) that has an SGID column, with
// the rows that mention SGID 280 (Legion Field / Magic City Classic) or the given TGID
import { readdirSync, readFileSync } from 'node:fs'; import { join } from 'node:path';
import { parseTdb } from '../../league/lib.ts';
const dir = 'C:/Users/YOU/OneDrive/Desktop/ncaa-14-d3-mod/.build/fields/dbs';
const files = readdirSync(dir).map((f) => join(dir, f)).concat(['C:/Users/YOU/OneDrive/Desktop/desktop2/Desktop1/rpcs3-v0.0.29-15767-57324f17_win64/dev_hdd0/home/00000001/savedata/DIII00026-ROSTER-D3FB2026/USR-DATA']);
const SG = Number(process.env.SG ?? 280), TG = Number(process.env.TG ?? 91);
for (const f of files) {
  let db; try { db = parseTdb(new Uint8Array(readFileSync(f))); } catch { continue; }
  for (const t of db.tables) {
    const names = t.fields.map((x) => x.name);
    const sgCols = names.filter((n) => /SGID|STID|SITE|STAD/i.test(n) && n !== 'STAD');
    if (!sgCols.length || t.name === 'STAD') continue;
    const hits: string[] = [];
    for (let i = 0; i < t.recordCount; i++) { const r = t.row(i) as any; const tgs = names.filter((n) => /TGID|TID|HTG|ATG|GHTG|GATG|TGI|TIDR/.test(n)).map((n) => Number(r[n])); if (sgCols.some((c) => Number(r[c]) === SG) || tgs.includes(TG)) hits.push(JSON.stringify(Object.fromEntries(Object.entries(r).filter(([k]) => sgCols.includes(k) || /TGID|TID|HTG|ATG|GHTG|GATG|BNME|SGNM|SEWN|GTOD/.test(k))))); }
    console.log(`${f.split(/[\/]/).pop()} ${t.name} (${t.recordCount} rows; ${sgCols.join(',')} | ${names.length} fields)${hits.length ? '\n    ' + hits.slice(0, 6).join('\n    ') : ''}`);
  }
}
