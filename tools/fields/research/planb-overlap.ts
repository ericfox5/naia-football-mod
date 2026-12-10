import { readFileSync } from 'node:fs';
import { readSave } from '../../league/league.ts';
const base = readSave('C:/Users/YOU/AppData/Local/ncaa-bridge/backups/2026-11-29-d3-proof-saves/BLUS31159-ROSTER-STABLEV1').file.table('STAD');
const slots = readFileSync('C:/Users/YOU/OneDrive/Desktop/FCS/Rosters/d3-2026/control/slots.csv', 'utf8').trim().split(/\r?\n/).slice(1).map((l) => l.split(','));
const home = new Set(slots.map((s) => Number(s[s.length - 3])));
const fl = new Map<string, number[]>(); for (let i = 0; i < base.recordCount; i++) { const f = String(base.get(i, 'FLID')); fl.set(f, [...(fl.get(f) ?? []), Number(base.get(i, 'SGID'))]); }
for (const [f, sgs] of fl) if (sgs.some((s) => home.has(s)) && sgs.length > 1) console.log('shared', f, sgs.map((s) => `${s}${home.has(s) ? '*' : ''}`).join(','));
const out = slots.map((s) => { const sg = Number(s[s.length - 3]); for (let i = 0; i < base.recordCount; i++) if (Number(base.get(i, 'SGID')) === sg) return `${s[0]}=${base.get(i, 'FLID')}`; });
console.log(out.join(' '));
