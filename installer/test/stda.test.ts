// The generic-roster re-key of the standard-data DB (lib/ncaa14/stda.ts) on small synthetic DBs (no game data): a DB
// the serializer reproduces byte for byte, and DBs it does not (a mod's DB with old bytes left after its end, a gap
// before the first table), which the re-key must change only inside PLST / DCST record data and their checksums.
// With D3_STDA_DB set to a ';'-separated list of standard-data DB files (entry b57b5e0ae8e74714 read from a game's
// qkl_boot.ast; never in git), the same checks also run on those.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseTdb, serializeTdb, verifyTdb, tdbChecksum, FILE_HEADER_SIZE, DIR_ENTRY_SIZE, TABLE_HEADER_SIZE, FIELD_DEF_SIZE, EOF_CRC_SIZE } from '../src/lib/tdb/index.ts';
import { editStandardData, genericRosterStride, rekeyGenericRosters, rewriteStandardData, spliceTableData } from '../src/lib/ncaa14/stda.ts';

// ---- a small big-endian DB (the PS3 game's byte order) ---------------------------------------------------------------
interface Table { name: string; fields: { name: string; bits: number }[]; max: number; current?: number }
const rev = (s: string) => Buffer.from([...s].reverse().join(''), 'latin1'); // a big-endian DB stores names reversed
const TABLES: Record<string, Table> = {
  TEAM: { name: 'TEAM', fields: [{ name: 'TGID', bits: 10 }, { name: 'TTYP', bits: 2 }], max: 8 },
  DCST: { name: 'DCST', fields: [{ name: 'PGID', bits: 16 }, { name: 'TGID', bits: 10 }, { name: 'PPOS', bits: 6 }], max: 12 },
  PLST: { name: 'PLST', fields: [{ name: 'PGID', bits: 16 }, { name: 'POID', bits: 16 }, { name: 'TGID', bits: 10 }, { name: 'PFNA', bits: 22 }], max: 12, current: 10 },
  WKON: { name: 'WKON', fields: [{ name: 'PWGT', bits: 8 }, { name: 'PHGT', bits: 7 }], max: 6 },
};
const lengthBytes = (t: Table) => Math.ceil(t.fields.reduce((a, f) => a + f.bits, 0) / 32) * 4;
/** The DB's bytes as the game writes them: made by serializeTdb, so every checksum is right and it round-trips. */
function makeDb(order = ['TEAM', 'DCST', 'PLST', 'WKON']): Uint8Array {
  const tables = order.map((n) => TABLES[n]!);
  const sizes = tables.map((t) => TABLE_HEADER_SIZE + t.fields.length * FIELD_DEF_SIZE + lengthBytes(t) * t.max);
  const dataStart = FILE_HEADER_SIZE + tables.length * DIR_ENTRY_SIZE, dbSize = dataStart + sizes.reduce((a, b) => a + b, 0) + EOF_CRC_SIZE;
  const b = Buffer.alloc(dbSize);
  b.write('DB', 0, 'latin1'); b.writeUInt16BE(8, 2); b[4] = 1; b.writeUInt32BE(dbSize, 8); b.writeUInt32BE(tables.length, 16);
  let off = 0;
  tables.forEach((t, i) => {
    const e = FILE_HEADER_SIZE + i * DIR_ENTRY_SIZE; rev(t.name).copy(b, e); b.writeUInt32BE(off, e + 4);
    const p = dataStart + off, lb = lengthBytes(t);
    b.writeUInt32BE(2, p + 4); b.writeUInt32BE(lb, p + 8); b.writeUInt32BE(lb * 8, p + 12); b.writeUInt16BE(t.max, p + 20); b.writeUInt16BE(t.current ?? t.max, p + 22);
    b.writeUInt32BE(0xffff, p + 24); b[p + 28] = t.fields.length;
    let bit = 0;
    t.fields.forEach((f, j) => { const q = p + TABLE_HEADER_SIZE + j * FIELD_DEF_SIZE; b.writeUInt32BE(3, q); b.writeUInt32BE(bit, q + 4); rev(f.name).copy(b, q + 8); b.writeUInt32BE(f.bits, q + 12); bit += f.bits; });
    off += sizes[i]!;
  });
  const file = parseTdb(b);
  // TEAM: two generic teams; DCST / PLST: their rows keyed at 70 (TGID * 70 + slot); WKON: arbitrary bytes, including
  // bits no field covers, which must come through untouched
  const team = file.table('TEAM'); [160, 161].forEach((g, i) => { team.set(i, 'TGID', g); team.set(i, 'TTYP', 1); });
  const plst = file.table('PLST'), dcst = file.table('DCST');
  for (let i = 0; i < 10; i++) { const g = 160 + (i % 2), slot = i >> 1; plst.set(i, 'TGID', g); plst.set(i, 'PGID', g * 70 + slot); plst.set(i, 'POID', g * 70 + slot); plst.set(i, 'PFNA', 1000 + i); }
  for (let i = 0; i < 12; i++) { const g = 160 + (i % 2), slot = i % 5; dcst.set(i, 'TGID', g); dcst.set(i, 'PGID', g * 70 + slot); dcst.set(i, 'PPOS', i % 6); }
  const wk = file.table('WKON'); for (let i = 0; i < wk.data.length; i++) wk.data[i] = (i * 37 + 11) & 255;
  return serializeTdb(file, { padTo: dbSize });
}
/** What 1.0.1 did: parse, re-key, serialize the whole DB at the same length. */
function wholeRewrite(bytes: Uint8Array): Uint8Array { const f = parseTdb(bytes); rekeyGenericRosters(f, { to: 100 }); return serializeTdb(f, { padTo: bytes.length }); }
/** The byte ranges an image may differ in after a re-key: PLST / DCST record data and the checksum word after each. */
function allowedRanges(bytes: Uint8Array): [number, number][] {
  const f = parseTdb(bytes), ds = FILE_HEADER_SIZE + f.directory.length * DIR_ENTRY_SIZE, out: [number, number][] = [];
  const posOf = (k: number) => ds + f.directory.find((d) => Buffer.from(d.nameRaw).equals(Buffer.from(f.tables[k]!.nameRaw)))!.offset;
  for (const n of ['PLST', 'DCST']) {
    const k = f.tables.findIndex((t) => t.name === n), t = f.tables[k]!, start = posOf(k) + TABLE_HEADER_SIZE + t.fieldDefsRaw.length;
    out.push([start, start + t.data.length]);
    const at = k + 1 < f.tables.length ? posOf(k + 1) : f.header.dbSize - EOF_CRC_SIZE; out.push([at, at + 4]);
  }
  return out;
}
/** The first byte where `after` differs from `before` outside the ranges a re-key may change (-1: none), as 1.0.1 checked. */
function firstOutside(before: Uint8Array, after: Uint8Array): number {
  const allowed = allowedRanges(before);
  for (let i = 0; i < Math.max(before.length, after.length); i++) if (after[i] !== before[i] && !allowed.some(([a, b]) => i >= a && i < b)) return i;
  return -1;
}
function checkRekeyed(before: Uint8Array, after: Uint8Array, synthetic = true) {
  assert.equal(after.length, before.length, 'same length');
  assert.deepEqual(verifyTdb(after, parseTdb(after)), [], 'the result verifies');
  assert.equal(genericRosterStride(parseTdb(after)), 100);
  const allowed = allowedRanges(before); let changed = 0;
  for (let i = 0; i < after.length; i++) if (after[i] !== before[i]) { changed++; assert.ok(allowed.some(([a, b]) => i >= a && i < b), `byte ${i} changed outside PLST / DCST and their checksums`); }
  assert.ok(changed > 0);
  if (!synthetic) return;
  const p = parseTdb(after).table('PLST'); assert.equal(p.get(3, 'PGID'), 161 * 100 + 1); assert.equal(p.get(3, 'POID'), 161 * 100 + 1); assert.equal(p.get(3, 'PFNA'), 1003);
  assert.deepEqual([...parseTdb(after).table('WKON').data], [...parseTdb(before).table('WKON').data], 'WKON untouched');
}

test('re-key: a DB that round-trips is re-keyed 70 -> 100, the same bytes the old whole-DB rewrite gave', () => {
  for (const order of [['TEAM', 'DCST', 'PLST', 'WKON'], ['TEAM', 'PLST', 'WKON', 'DCST'], ['DCST', 'PLST', 'TEAM', 'WKON'], ['WKON', 'TEAM', 'DCST', 'PLST']]) {
    const db = makeDb(order);
    assert.deepEqual(verifyTdb(db, parseTdb(db)), []);
    assert.equal(genericRosterStride(parseTdb(db)), 70);
    const rw = rewriteStandardData(db, { to: 100 });
    assert.equal(rw.result.from, 70); assert.equal(rw.result.cells, 10 + 10 + 12); assert.deepEqual(rw.result.teams, [160, 161]);
    checkRekeyed(db, rw.bytes);
    assert.ok(Buffer.from(rw.bytes).equals(Buffer.from(wholeRewrite(db))), `${order.join(' ')}: same bytes as the whole-DB rewrite`);
    const again = rewriteStandardData(rw.bytes, { to: 100 });
    assert.equal(again.changed.length, 0, 'a second run changes nothing'); assert.equal(again.bytes, rw.bytes);
  }
});

test('re-key: old bytes left after the end of the DB (a smaller DB written over a larger one) are kept', () => {
  const db = makeDb(), leftover = Buffer.alloc(301); for (let i = 0; i < leftover.length; i++) leftover[i] = (i * 13 + 7) | 1;
  const image = new Uint8Array(Buffer.concat([Buffer.from(db), leftover]));
  assert.deepEqual(verifyTdb(image, parseTdb(image)), [], 'the DB itself verifies');
  // the whole-DB rewrite zeroes those bytes: this is where 1.0.1 refused ("byte N changed outside PLST / DCST")
  assert.equal(firstOutside(image, wholeRewrite(image)), db.length, 'the whole-DB rewrite changes the first byte after the DB');
  const rw = rewriteStandardData(image, { to: 100 });
  checkRekeyed(image, rw.bytes);
  assert.ok(Buffer.from(rw.bytes.subarray(db.length)).equals(leftover), 'the bytes after the DB are unchanged');
  assert.ok(Buffer.from(rw.bytes.subarray(0, db.length)).equals(Buffer.from(rewriteStandardData(db, { to: 100 }).bytes)), 'the DB part is what the same DB without them gets');
});

test('re-key: a gap before the first table (offsets not packed from 0) is kept', () => {
  const db = makeDb(), f = parseTdb(db), ds = FILE_HEADER_SIZE + f.directory.length * DIR_ENTRY_SIZE, GAP = 32;
  // move every table GAP bytes further, fill the gap, fix the directory offsets, the header's dbSize and both header checksums
  const b = Buffer.alloc(db.length + GAP); Buffer.from(db.subarray(0, ds)).copy(b); for (let i = 0; i < GAP; i++) b[ds + i] = 0xa0 + i;
  Buffer.from(db.subarray(ds)).copy(b, ds + GAP);
  f.directory.forEach((d, i) => b.writeUInt32BE(d.offset + GAP, FILE_HEADER_SIZE + i * DIR_ENTRY_SIZE + 4));
  b.writeUInt32BE(f.header.dbSize + GAP, 8);
  b.writeUInt32BE(tdbChecksum(b, 0, 0x14), 20);
  b.writeUInt32BE(tdbChecksum(b, FILE_HEADER_SIZE, ds), ds + GAP); // the first table's priorCrc covers the directory
  const image = new Uint8Array(b);
  assert.deepEqual(verifyTdb(image, parseTdb(image)), [], 'the gapped DB verifies');
  assert.notEqual(firstOutside(image, wholeRewrite(image)), -1, 'the whole-DB rewrite moves the tables');
  const rw = rewriteStandardData(image, { to: 100 });
  checkRekeyed(image, rw.bytes);
  assert.ok(Buffer.from(rw.bytes.subarray(ds, ds + GAP)).equals(b.subarray(ds, ds + GAP)), 'the gap is unchanged');
});

test('re-key guards: an unverified DB, edits outside PLST / DCST, a changed record count', () => {
  const db = makeDb(), f = parseTdb(db), wk = f.table('WKON');
  const bad = new Uint8Array(db); const ds = FILE_HEADER_SIZE + f.directory.length * DIR_ENTRY_SIZE;
  const wkPos = ds + f.directory.find((d) => Buffer.from(d.nameRaw).equals(rev('WKON')))!.offset + TABLE_HEADER_SIZE + wk.fieldDefsRaw.length;
  bad[wkPos + 3] = bad[wkPos + 3]! ^ 0x40;
  assert.throws(() => rewriteStandardData(bad, { to: 100 }), /does not verify before the change/);
  assert.throws(() => rewriteStandardData(db, { to: 100, edit: (x) => { x.table('WKON').data[0] = x.table('WKON').data[0]! ^ 1; } }), /the records of WKON changed.*refusing/);
  assert.throws(() => rewriteStandardData(db, { to: 100, edit: (x) => { x.table('PLST').appendRecord({ TGID: 160, PGID: 16099, POID: 16099 }); } }), /the header of PLST changed.*refusing/);
  assert.throws(() => rewriteStandardData(db, { to: 100, edit: (x) => { x.table('TEAM').header.maxRecords = 9; } }), /the header of TEAM changed.*refusing/);
  assert.throws(() => spliceTableData(db, parseTdb(db), ['NOPE']), /no table NOPE/);
  // an edit inside PLST is allowed, under the same checks
  const rw = rewriteStandardData(db, { to: 100, edit: (x) => { x.table('PLST').set(0, 'PFNA', 4242); } });
  assert.equal(parseTdb(rw.bytes).table('PLST').get(0, 'PFNA'), 4242);
  checkRekeyed(db, rw.bytes, false);
});

test('edit (trophy names): only the named tables\' records and their checksums change; old bytes after the DB are kept', () => {
  const db = makeDb(['TEAM', 'WKON', 'DCST', 'PLST']), leftover = Buffer.alloc(97); for (let i = 0; i < leftover.length; i++) leftover[i] = (i * 29 + 3) | 1;
  const image = new Uint8Array(Buffer.concat([Buffer.from(db), leftover]));
  const ed = editStandardData(image, ['WKON'], (x) => { x.table('WKON').set(1, 'PWGT', 201); });
  assert.equal(parseTdb(ed.bytes).table('WKON').get(1, 'PWGT'), 201);
  assert.deepEqual(verifyTdb(ed.bytes, parseTdb(ed.bytes)), []);
  assert.ok(Buffer.from(ed.bytes.subarray(db.length)).equals(leftover), 'the bytes after the DB are unchanged');
  assert.ok(ed.changed.length > 0 && ed.changed.every(([a, b]) => b <= db.length), 'changes only inside the DB');
  assert.throws(() => editStandardData(image, ['WKON'], (x) => { x.table('TEAM').set(0, 'TTYP', 0); }), /the records of TEAM changed.*refusing/);
  assert.throws(() => editStandardData(image, ['WKON'], (x) => { x.table('WKON').header.maxRecords = 9; }), /the header of WKON changed.*refusing/);
  assert.equal(editStandardData(image, ['WKON'], () => {}).changed.length, 0, 'no edit, no change');
});

// real standard-data DBs (CFBR's, the FCS mod's, stock), when given; never in git
const REAL = (process.env.D3_STDA_DB ?? '').split(';').filter(Boolean);
test('re-key on real standard-data DBs (D3_STDA_DB)', { skip: !REAL.length && 'D3_STDA_DB not set' }, () => {
  for (const file of REAL) {
    const db = new Uint8Array(fs.readFileSync(file));
    const rw = rewriteStandardData(db, { to: 100 });
    if (genericRosterStride(parseTdb(db)) === 100) { assert.equal(rw.changed.length, 0); continue; }
    checkRekeyed(db, rw.bytes, false);
    // where 1.0.1's whole-DB rewrite was accepted (it changed nothing else), the splice writes the same bytes
    const whole = wholeRewrite(db);
    if (firstOutside(db, whole) === -1) assert.ok(Buffer.from(whole).equals(Buffer.from(rw.bytes)), `${file}: same bytes as the whole-DB rewrite`);
    // the same DB with old bytes after its end, as a smaller DB written over a larger one would leave them
    const tail = Buffer.alloc(4096); for (let i = 0; i < tail.length; i++) tail[i] = db[db.length - 1 - (i % db.length)]! | 1;
    const image = new Uint8Array(Buffer.concat([Buffer.from(db), tail]));
    const rw2 = rewriteStandardData(image, { to: 100 });
    checkRekeyed(image, rw2.bytes, false);
    assert.ok(Buffer.from(rw2.bytes.subarray(db.length)).equals(tail));
    assert.equal(rewriteStandardData(rw.bytes, { to: 100 }).changed.length, 0, `${file}: a second run changes nothing`);
  }
});
