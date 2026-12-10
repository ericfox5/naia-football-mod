// The league database for the control roster save (d3-league for Division III). The division comes from
// --division <key> or the DIVISION environment variable (default d3): divisions/<key>/division.json.
//   build    [--layout slots12|brief14] [--base <save folder>] [--out <control dir>] [--save-name D3CTRL]
//   verify   [--layout ...] [--base ...] [--out ...] [--save-name ...]
//   research [--out <control dir>]   (CONF/DIVI/schedule tables of the FCS base, an FBS roster and the dynasty template)
//   stadiums [--out <control dir>]  (stadium + field plan reports only, control\stadiums; build writes them into the save;
//                                    run `node stadium-names.mjs` first for real names, see stadiums.ts)
//   boot-stadiums [--archive <qkl_boot.ast>]  (qkl_boot default roster entry with the stadium plan's STAD rows, control\stadiums)
//   boot-stadiums-verify
//   template [--layout slots12]       (rewritten dynasty template entry of qkl_misc.ast, see template.ts)
//   template-verify
// Run from football-sim-project so that its tsx resolves:
//   cd <Desktop>\football-sim-project
//   npx tsx ..\ncaa-14-d3-mod\tools\league\cli.ts build
// Reads only: the base save (a copy in the ncaa-bridge backups), the locked team list, an FBS roster save for the name
// check, the installed game copy's qkl_misc.ast (dynasty template, research only). Writes only under --out.
import { build, verify, research, flags, stadiums } from './league.ts';
import { templateBuild, templateVerify } from './template.ts';
import { bootStadiums, bootStadiumsVerify } from './boot-stadiums.ts';

const [cmd, ...rest] = process.argv.slice(2); const fl = flags(rest);
if (cmd === 'build') build(fl); else if (cmd === 'verify') verify(fl); else if (cmd === 'research') research(fl); else if (cmd === 'stadiums') stadiums(fl); else if (cmd === 'boot-stadiums') bootStadiums(fl); else if (cmd === 'boot-stadiums-verify') bootStadiumsVerify(fl);
else if (cmd === 'template') templateBuild(fl); else if (cmd === 'template-verify') templateVerify(fl);
else { console.log('usage: cli.ts build|verify|research|stadiums|boot-stadiums|boot-stadiums-verify|template|template-verify [--division d3] [--layout <name>] [--base <save>] [--out <dir>] [--save-name <NAME>]'); process.exitCode = 2; }
