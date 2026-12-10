// check-credits.mts: the credits screen in the test copy's qkl_boot (legal/loading Apt a885092ba7c5454f, screen A tiles
// 494cb56163900003..06) decoded and compared with the artwork PNG. Read only; writes the decoded screen as a PNG.
//   npx tsx ${NAIA_WORK}/install/check-credits.mts [art.png]
import { createRequire } from 'node:module'; import { createHash } from 'node:crypto'; import fs from 'node:fs';
import { readBigfile, slotDds } from 'file:///${REPO}/installer/src/bgfa.ts';
const req = createRequire(import.meta.url); const C = req('${REPO}/tools/uniforms/src/codec.cjs'); const sharp = req('${SIM}/node_modules/sharp');
const art = process.argv[2] ?? '${SCRATCH}/foxbros-branding/repro/naia-credits.png'; const BOOT = '${GAMES}/NAIA Football 138/NAIA Football 138/PS3_GAME/USRDIR/qkl_boot.ast';
const AT: Record<string, [number, number]> = { '1024x512': [0, 0], '256x512': [1024, 0], '1024x256': [0, 512], '256x256': [1024, 512] };
const { bytes, toc } = readBigfile(BOOT, 0xa885092ba7c5454fn); const out = Buffer.alloc(1280 * 768 * 4);
for (const x of ['3', '4', '5', '6']) { const r = toc.entries.find((e: any) => e.hash === BigInt('0x494cb5616390000' + x)); if (!r) throw new Error('no slot ' + x); const t = C.fromDDS(new Uint8Array(slotDds(bytes, r)));
  const img = C.decodeMip(t, 0); const px = img.rgba ?? img.data ?? img; const [ox, oy] = AT[`${t.width}x${t.height}`]!; for (let y = 0; y < t.height; y++) Buffer.from(px.buffer, px.byteOffset + y * t.width * 4, t.width * 4).copy(out, ((oy + y) * 1280 + ox) * 4);
  console.log('tile', x, `${t.width}x${t.height}`, t.fourcc, 'mips', t.mips); }
const src = await sharp(art).ensureAlpha().raw().toBuffer({ resolveWithObject: true }); if (src.info.width !== 1280 || src.info.height !== 720) throw new Error('art is not 1280x720');
let sum = 0, max = 0, over = 0; for (let i = 0; i < 1280 * 720 * 4; i++) { if (i % 4 === 3) continue; const d = Math.abs(out[i]! - src.data[i]!); sum += d; if (d > max) max = d; if (d > 48) over++; }
const mean = sum / (1280 * 720 * 3); console.log(`art ${art} sha256 ${createHash('sha256').update(fs.readFileSync(art)).digest('hex')}`);
console.log(`installed screen vs art: mean abs difference ${mean.toFixed(2)} of 255, max ${max}, channel values off by more than 48: ${(over / (1280 * 720 * 3) * 100).toFixed(3)}%`);
await sharp(out, { raw: { width: 1280, height: 768, channels: 4 } }).extract({ left: 0, top: 0, width: 1280, height: 720 }).removeAlpha().png().toFile('${NAIA_WORK}/build/credits-installed-decoded.png');
console.log(mean < 4 ? 'OK   the installed credits screen decodes to this artwork (DXT loss only)' : 'FAIL the installed screen is NOT this artwork'); process.exit(mean < 4 ? 0 : 1);
