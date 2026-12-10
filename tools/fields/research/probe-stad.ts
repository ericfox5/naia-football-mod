import { readSave } from '../../league/league.ts';
const f = readSave(process.argv[2]!).file; const S = f.table('STAD');
console.log(S.fields.map(x=>`${x.name}:${x.bits}`).join(' '));
for (let i=0;i<S.recordCount;i++){ const r=S.row(i); console.log(Object.entries(r).map(([k,v])=>`${k}=${v}`).join('|')); }
