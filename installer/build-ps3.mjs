// Builds the division's real-PS3 installer (Division III: installer/dist/d3/ps3/D3-Football-PS3-Installer.exe), a Node
// single executable like the RPCS3 installer. It uses the same payload (installer/payload[-<key>], from gather.mjs)
// and the same data zip at run time (D3-Football-data.zip next to the exe), so build the RPCS3 installer first.
//   node installer/build-ps3.mjs [--division d3] [--patches <rpcs3-patches.yml>] [--stock <EBOOT.elf>]
//                                [--keys <dir with self-keys.json, save-keys.json>] [--edat-keys <json>]
//                                [--version 1.0.x] [--no-exe]
// Inputs that are never in git (see .gitignore):
//   --patches    the private RPCS3 patch file (as build.mjs); only the SHARED_PATCHES entries are taken
//   --stock      the decrypted stock 01.02 program, to read each patch word's original value
//   --keys       fcs-ps3-patcher/private: self-keys.json (APP key revision 0004 + loader curve), save-keys.json
//   --edat-keys  installer/private/edat-keys.json: EDAT_KEY_0, NP_OMAC_KEY_2, NP_OMAC_KEY_3
// All of them end up inside the exe (generated[-<key>]/ps3.json, a SEA asset): publishing the exe publishes the keys.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { build } from 'esbuild';
import { loadDivision } from '../tools/division/division.mjs';
import { assertNoLeaks } from './leak-guard.mjs';
const DIV = loadDivision(); process.env.DIVISION = DIV.key; const ID = DIV.identity;
if (!ID.ps3) throw new Error(`division ${DIV.key} has no identity.ps3 block`);
const { SHARED_PATCHES, SOURCE, mayShip } = await import('./src/constants.ts');
const { be32Words, withOriginals, buildConsoleElf, sha256: sha } = await import('./src/ps3/eboot.ts');
const { checkKeyPair } = await import('./src/ps3/self.ts');

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '..');
const args = process.argv.slice(2);
const opt = (n) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined; };
const run = (cmd, a) => { const r = spawnSync(cmd, a, { cwd: root, stdio: 'inherit', shell: false }); if (r.status !== 0) throw new Error(`${cmd} ${a.join(' ')} failed (exit ${r.status})`); };
const version = opt('version') ?? JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
if (!/^1\.0\.\d+$/.test(version)) throw new Error(`version ${version}: releases are 1.0.x`);
const readJson = (f, what) => { if (!fs.existsSync(f)) throw new Error(`${what} not found: ${f}`); return JSON.parse(fs.readFileSync(f, 'utf8')); };

// ---- patch words (with the original word at each address, read from the stock program)
const ymlFile = path.resolve(opt('patches') ?? process.env.D3_PATCH_SOURCE ?? DIV.pathOf('simProject', 'spike', 'blaze', 'private', 'rpcs3-patches.yml'));
const yml = fs.readFileSync(ymlFile, 'utf8');
const blocks = []; let hash = null, cur = null;
for (const line of yml.split(/\r?\n/)) {
  const top = /^(PPU-[0-9a-f]{40}):\s*$/.exec(line);
  if (top) { hash = top[1]; cur = null; continue; }
  if (/^\S/.test(line)) { hash = null; cur = null; continue; }
  const h = /^  "(.+)":\s*$/.exec(line);
  if (h) { cur = { hash, name: h[1], lines: [line] }; blocks.push(cur); } else if (cur && line.startsWith('    ')) cur.lines.push(line);
}
const entries = SHARED_PATCHES.map((name) => {
  if (!mayShip(name)) throw new Error(`"${name}" may never be shipped`);
  const b = blocks.find((x) => x.name === name && x.hash === SOURCE.ppuHash);
  if (!b) throw new Error(`"${name}" is not under ${SOURCE.ppuHash} in ${ymlFile}`);
  return { name, words: be32Words(b.lines.join('\n')) };
});
const stockFile = path.resolve(opt('stock') ?? DIV.pathOf('simProject', 'spike', 'blaze', 'private', 'EBOOT.elf'));
const stock = fs.readFileSync(stockFile);
const patches = withOriginals(stock, entries);
const r = buildConsoleElf(stock, patches, ID.titleId, ID.ps3.dataName);
console.log(`program: ${patches.length} entries, ${r.words} words, ${r.strings} title strings (${ID.titleId}, data ${ID.ps3.dataName}); console program ${sha(r.elf)}`);

// ---- keys
const keyDir = path.resolve(opt('keys') ?? path.join(path.dirname(root), 'fcs-ps3-patcher', 'private'));
const selfKeys = readJson(path.join(keyDir, 'self-keys.json'), 'APP signing keys'), saveKeys = readJson(path.join(keyDir, 'save-keys.json'), 'save keys');
const edatKeys = readJson(path.resolve(opt('edat-keys') ?? path.join(here, 'private', 'edat-keys.json')), 'EDAT keys');
const app04 = { erk: selfKeys.app04.erk, riv: selfKeys.app04.riv, pub: selfKeys.app04.pub, priv: selfKeys.app04.priv };
if (!checkKeyPair(selfKeys.curve, app04)) throw new Error('self-keys.json: the private key does not match the public key');
for (const k of ['EDAT_KEY_0', 'NP_OMAC_KEY_2', 'NP_OMAC_KEY_3']) if (!/^[0-9a-f]{32}$/i.test(edatKeys[k] ?? '')) throw new Error(`edat keys: ${k} missing`);
for (const k of ['sysconManagerKey', 'keygenKey', 'secureFileId']) if (!saveKeys[k]) throw new Error(`save-keys.json: ${k} missing`);

const D3 = DIV.key === 'd3';
const gen = path.join(here, D3 ? 'generated' : `generated-${DIV.key}`); fs.mkdirSync(gen, { recursive: true });
const ps3 = {
  version, builtAt: new Date().toISOString().slice(0, 16).replace('T', ' '), patches,
  fcsElfSha256: sha(r.fcsElf), consoleElfSha256: sha(r.elf), titleId: ID.titleId, dataName: ID.ps3.dataName,
  selfKeys: { app04, curve: selfKeys.curve },
  saveKeys: { sysconManagerKey: saveKeys.sysconManagerKey, keygenKey: saveKeys.keygenKey, secureFileId: saveKeys.secureFileId },
  edatKeys: { EDAT_KEY_0: edatKeys.EDAT_KEY_0, NP_OMAC_KEY_2: edatKeys.NP_OMAC_KEY_2, NP_OMAC_KEY_3: edatKeys.NP_OMAC_KEY_3 },
};
fs.writeFileSync(path.join(gen, 'ps3.json'), JSON.stringify(ps3));

// ---- payload index: the same rule as build.mjs (side steps stay in the data zip, the rest goes in the exe)
const SIDE_OVER = 48 << 20, side = DIV.payload?.side ?? ['uniforms', 'fields'];
const payloadDir = path.join(here, D3 ? 'payload' : `payload-${DIV.key}`);
const index = { steps: {} }, embedded = [];
for (const step of fs.existsSync(payloadDir) ? fs.readdirSync(payloadDir) : []) {
  const dir = path.join(payloadDir, step); if (!fs.statSync(dir).isDirectory() || !fs.existsSync(path.join(dir, 'manifest.json'))) continue;
  const files = []; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (e.name !== '.gitkeep') files.push(path.relative(dir, p).split(path.sep).join('/')); } };
  walk(dir);
  const bytes = files.reduce((a, f) => a + fs.statSync(path.join(dir, f)).size, 0);
  const mode = side.includes(step) || bytes > SIDE_OVER ? 'side' : 'embedded';
  index.steps[step] = { mode, files, bytes };
  if (mode === 'embedded') for (const f of files) embedded.push([`payload/${step}/${f}`, path.join(dir, f)]);
  console.log(`payload ${step}: ${files.length} files, ${(bytes / 1048576).toFixed(1)} MB, ${mode === 'side' ? `from ${ID.dataZip} at run time` : 'inside the exe'}`);
}
fs.writeFileSync(path.join(gen, 'ps3-payload-index.json'), JSON.stringify(index));

// ---- bundle and exe
const dist = path.join(here, 'dist', DIV.key, 'ps3'); fs.mkdirSync(dist, { recursive: true });
const bundle = path.join(dist, ID.ps3.installerBundle);
await build({
  entryPoints: [path.join(here, 'src', 'ps3', 'main.ts')], bundle: true, platform: 'node', format: 'cjs', target: 'node24', outfile: bundle,
  logLevel: 'warning', legalComments: 'none', define: { BUILD_VERSION: JSON.stringify(version), BUILD_DIVISION: JSON.stringify(JSON.stringify({ key: DIV.key, identity: ID })), 'import.meta.dirname': '__dirname' },
});
console.log(`bundle: ${bundle} (${(fs.statSync(bundle).size / 1024).toFixed(0)} KB)`);
if (args.includes('--no-exe')) process.exit(0);
const assets = { 'generated/ps3.json': path.join(gen, 'ps3.json'), 'generated/payload-index.json': path.join(gen, 'ps3-payload-index.json') };
for (const [key, file] of embedded) assets[key] = file;
const seaCfg = path.join(dist, 'sea-config.json'), blob = path.join(dist, 'sea-prep.blob');
// main without its folder (node runs in dist): the full path would put this PC's folder names into the exe
fs.writeFileSync(seaCfg, JSON.stringify({ main: path.basename(bundle), output: blob, disableExperimentalSEAWarning: true, useCodeCache: false, assets }, null, 1));
{ const r = spawnSync(process.execPath, ['--experimental-sea-config', seaCfg], { cwd: dist, stdio: 'inherit', shell: false }); if (r.status !== 0) throw new Error(`node --experimental-sea-config failed (exit ${r.status})`); }
const exe = path.join(dist, ID.ps3.installerExe);
fs.copyFileSync(process.execPath, exe);
run(process.execPath, [path.join(root, 'node_modules', 'postject', 'dist', 'cli.js'), exe, 'NODE_SEA_BLOB', blob, '--sentinel-fuse', 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2']);
fs.rmSync(blob); fs.rmSync(seaCfg);
// no home folder, user name, C:\Users\, OneDrive or this folder in the exe, in ASCII or UTF-16LE (stops the build)
assertNoLeaks([exe], [root, path.dirname(root)]);
const sum = createHash('sha256').update(fs.readFileSync(exe)).digest('hex');
fs.writeFileSync(`${exe}.sha256`, `${sum} *${path.basename(exe)}\n`);
console.log(`exe: ${exe} (${(fs.statSync(exe).size / 1048576).toFixed(0)} MB) version ${version}; sha256 ${sum}`);
console.log('NOTE: this exe carries the PS3 APP signing key, the save keys and the EDAT keys.');
