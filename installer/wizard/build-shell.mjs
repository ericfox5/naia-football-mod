// Build steps of the installer wizard that the mods share (the FCS mod's installer/build-wizard.mjs; ncaa-14-d3-mod
// keeps a copy of this folder):
//   buildShell()  compiles the wizard's window (shell/Shell.cs + Shell.xaml, WPF) with the C# compiler that ships with
//                 Windows, with the mod's logo and icon and the "Built by Fox Bros" script (art/foxbros-script.png)
//                 inside it. Nothing to install: csc.exe and .NET Framework 4 are
//                 part of Windows 10 and 11.
//   stampExe()    gives a copy of node.exe the mod's icon and name, and makes it a window program, so starting the
//                 installer opens no console window.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import * as PE from 'pe-library';
import * as ResEdit from 'resedit';

const here = path.dirname(fileURLToPath(import.meta.url));
const systemRoot = process.env.SystemRoot || 'C:\\Windows';
function framework() {
  for (const bits of ['Framework64', 'Framework']) {
    const dir = path.join(systemRoot, 'Microsoft.NET', bits, 'v4.0.30319');
    if (fs.existsSync(path.join(dir, 'csc.exe'))) return dir;
  }
  throw new Error(`csc.exe not found under ${path.join(systemRoot, 'Microsoft.NET')} (.NET Framework 4 is part of Windows 10 and 11)`);
}
function run(file, args) {
  const r = spawnSync(file, args, { encoding: 'utf8', shell: false, windowsHide: true });
  if (r.status !== 0) throw new Error(`${path.basename(file)} failed:\n${r.stdout ?? ''}${r.stderr ?? ''}`);
  return r.stdout;
}

// credit pictures ("pic" items of the wizard's credit rows): each one that is in art/ is put into the shell. None is in this
// repository: the release build had Fang's picture (fang.png) in art/ locally. Without it the credit row shows his name only.
const CREDIT_PICS = ['fang.png', 'tfm.png', 'rsn.png'];
/** Compiles the window program. logo: a PNG with a transparent background. Returns { exe, ico, logo } in outDir. */
export function buildShell({ outDir, logo, title, version = '1.0.0' }) {
  if (!fs.existsSync(logo)) throw new Error(`logo not found: ${logo}`);
  fs.mkdirSync(outDir, { recursive: true });
  const fw = framework(), csc = path.join(fw, 'csc.exe'), src = path.join(here, 'shell');
  const mkart = path.join(outDir, 'mkart.exe'), ico = path.join(outDir, 'app.ico'), art = path.join(outDir, 'logo.png'), exe = path.join(outDir, 'wizard-shell.exe');
  run(csc, ['/nologo', '/target:exe', '/optimize+', `/out:${mkart}`, '/r:System.Drawing.dll', path.join(src, 'MkArt.cs')]);
  run(mkart, [logo, art, ico]);
  fs.rmSync(mkart, { force: true });
  // the program's name and version, as Windows shows them (Task Manager, the file's Properties)
  const info = path.join(outDir, 'AssemblyInfo.cs'), q = (s) => JSON.stringify(String(s));
  fs.writeFileSync(info, `using System.Reflection;\n[assembly: AssemblyTitle(${q(title)})]\n[assembly: AssemblyProduct(${q(title)})]\n[assembly: AssemblyVersion(${q(`${version}.0`)})]\n[assembly: AssemblyFileVersion(${q(`${version}.0`)})]\n`);
  run(csc, ['/nologo', '/target:winexe', '/platform:anycpu', '/optimize+', '/warn:3', `/out:${exe}`, `/win32icon:${ico}`,
    `/resource:${path.join(src, 'Shell.xaml')},shell.xaml`, `/resource:${art},logo.png`, `/resource:${ico},app.ico`, `/resource:${path.join(here, 'art', 'foxbros-script.png')},foxbros.png`, ...CREDIT_PICS.filter((n) => fs.existsSync(path.join(here, 'art', n))).map((n) => `/resource:${path.join(here, 'art', n)},${n}`),
    `/r:${path.join(fw, 'WPF', 'PresentationFramework.dll')}`, `/r:${path.join(fw, 'WPF', 'PresentationCore.dll')}`, `/r:${path.join(fw, 'WPF', 'WindowsBase.dll')}`,
    '/r:System.Xaml.dll', '/r:System.Web.Extensions.dll', '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll',
    path.join(src, 'Shell.cs'), info]);
  fs.rmSync(info, { force: true });
  return { exe, ico, logo: art };
}

/** Rewrites exe (a copy of node.exe) with the icon, the name Windows shows for it, and the "window program" flag. */
export function stampExe(exe, { ico, title, version = '1.0.0', fileName = path.basename(exe) }) {
  const pe = PE.NtExecutable.from(fs.readFileSync(exe), { ignoreCert: true });
  const res = PE.NtExecutableResource.from(pe);
  const groups = ResEdit.Resource.IconGroupEntry.fromEntries(res.entries);
  const icons = ResEdit.Data.IconFile.from(fs.readFileSync(ico)).icons.map((i) => i.data);
  // every icon the exe had becomes the mod's (node.exe has one group)
  for (const g of groups.length ? groups : [{ id: 1, lang: 1033 }]) ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, g.id, g.lang, icons);
  const [maj = 1, min = 0, pat = 0] = version.split('.').map(Number);
  const vi = ResEdit.Resource.VersionInfo.fromEntries(res.entries)[0] ?? ResEdit.Resource.VersionInfo.createEmpty();
  const lang = vi.getAllLanguagesForStringValues()[0] ?? { lang: 1033, codepage: 1200 };
  vi.removeAllStringValues(lang);
  vi.setFileVersion(maj, min, pat, 0, lang.lang); vi.setProductVersion(maj, min, pat, 0, lang.lang);
  vi.setStringValues(lang, { FileDescription: title, ProductName: title, InternalName: fileName, OriginalFilename: fileName, FileVersion: version, ProductVersion: version, CompanyName: '', LegalCopyright: 'Fan project. Runs on Node.js (nodejs.org).' });
  vi.outputToResourceEntries(res.entries);
  res.outputResource(pe, false, true); // allowShrink: the section on disk shrinks with its contents (postject's reader warns about relocations otherwise)
  pe.newHeader.optionalHeader.subsystem = 2; // IMAGE_SUBSYSTEM_WINDOWS_GUI: no console window
  fs.writeFileSync(exe, Buffer.from(pe.generate()));
}
