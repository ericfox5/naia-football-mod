// <division>-Football-Setup.exe: the installer with a window (node installer/build.mjs --wizard builds it).
//   D3-Football-Setup.exe                double-click: the wizard (wizard.ts)
//   D3-Football-Setup.exe --dry-run ...  with any argument it is D3-Football-Installer.exe: the command-line
//                                        installer, main.ts, unchanged. The wizard runs its checks and the install
//                                        this way too.
// The exe is a window program, so a command-line run prints only where its output is sent (a file, a pipe): for work
// in a console window use D3-Football-Installer.exe.
if (process.argv[2] === 'league') void import('./online.ts').then((m) => m.runLeagueHere()); // the online league part (FCS Football)
else if (process.argv.length > 2) void import('./main.ts');
else void import('./wizard.ts').then((m) => m.start());
