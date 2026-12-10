// research (read only): every saved DB in .build\fields\dbs (+ the roster saves): does it have STAD/TEAM, and what
// Mount Union's row holds (TEAM TGID 66 -> SGID; STAD row of that SGID)
import { readdirSync, readFileSync } from 'node:fs'; import { join } from 'node:path';
import { parseTdb } from '../../league/lib.ts';
const dir = 'C:/Users/YOU/OneDrive/Desktop/ncaa-14-d3-mod/.build/fields/dbs';
const files = readdirSync(dir).map((f) => join(dir, f)).concat(process.argv.slice(2));
const TG = Number(process.env.TGID ?? 66);
for (const f of files) {
  let db; try { const b = readFileSync(f); db = parseTdb(new Uint8Array(f.endsWith('USR-DATA') ? b : b)); } catch (e) { console.log(f.split(/[\/]/).pop(), 'parse fail', String(e).slice(0, 60)); continue; }
  const names = db.tables.map((t) => `${t.name}${t.recordCount}`);
  const has = (n: string) => db.tables.some((t) => t.name === n);
  let line = `${f.split(/[\/]/).pop()}: ${db.tables.length} tables` + (has('STAD') ? ` STAD ${db.table('STAD').recordCount}` : ' no STAD') + (has('TEAM') ? ` TEAM ${db.table('TEAM').recordCount}` : '');
  let sg = -1;
  if (has('TEAM')) { const T = db.table('TEAM'); for (let i = 0; i < T.recordCount; i++) if (Number(T.get(i, 'TGID')) === TG) { sg = Number(T.get(i, 'SGID')); line += ` | TEAM ${TG}: ${T.get(i, 'TDNA')} SGID ${sg}`; } }
  if (has('STAD')) { const S = db.table('STAD'); const want = sg >= 0 ? sg : 65; for (let i = 0; i < S.recordCount; i++) if (Number(S.get(i, 'SGID')) === want) line += ` | STAD ${want}: ${S.get(i, 'SNAM')} STAA ${S.get(i, 'STAA')} FLID ${S.get(i, 'FLID')} EZTA "${S.get(i, 'EZTA')}"`; }
  if (!has('STAD') && !has('TEAM')) line += ` [${names.slice(0, 12).join(' ')}]`;
  console.log(line);
}
