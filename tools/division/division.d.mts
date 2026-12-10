// Types of division.mjs (the loader is plain JavaScript so that the .mjs tools can use it without a build step).
export interface Group { key: string; name: string; aliases?: string[]; cnam: string; short: string; logo?: string; logoOnWhite?: boolean; label?: string; cardTitle?: string; cardWord?: string; logoWord?: string }
export interface LayoutSlot { cgid: number; cnam: string; members: { key: string; dgid: number; division?: string }[]; style?: string; largerLogo?: string[]; atLarge: boolean }
export interface DivisionLayout { name: string; note: string; cgidNote: string; cgidRange: [number, number] | null; slots: LayoutSlot[] }
export interface Identity {
  titleId: string; title: string; wordLong: string; wordShort: string; wordSentence: string; teamClassText: string;
  saves: { control: string; roster: string; rosterListName: string };
  dlcPrefix: string; backupTag: string; installerExe: string; installerBundle: string; dataFolder: string; dataZip: string;
  repo: string; toolName: string; leagueTool: string; introFile: string;
  ps3?: { dataName: string; installerExe: string; installerBundle: string };
}
export interface UnusedSlots { treatment: 'filler'; cgid: number; name: string; abbr: string; nickname: string; primary: string; secondary: string }
export interface Division {
  key: string; dir: string; dataDir: string; identity: Identity;
  conferences: Group[]; atLarge: Group | null; groups: Group[]; groupByName: Map<string, Group>; groupByKey: Map<string, Group>;
  conferencePatchMode: string; defaultLayout: string; layoutNames: string[];
  ported?: { team: string; csat: string; why: string; uniforms?: string; uniformsNote?: string; archiveXml?: string; logoDds?: string }[];
  unusedSlots?: UnusedSlots;
  payload?: { logos?: { scorebug?: boolean; ddsOverrides?: { team: string; dds: string }[] }; conference?: { shared?: string }; frontend?: { hold?: string[] }; uniforms?: { extraSets?: { from: string; folder: string; match: string }[] }; side?: string[] };
  sources: { statsHub: string; masseyId: number; pollColumns: string[]; pollNames: string };
  ratings: Record<string, unknown>; frontend: Record<string, unknown>; files: Record<string, string>;
  paths: Record<string, unknown>;
  pathOf(name: string, ...more: string[]): string; pathOrNull(name: string, ...more: string[]): string | null;
  buildDir(name: string, ...more: string[]): string; rosterDir(...more: string[]): string; rosterFile(name: string): string;
  usrdir(which: string, ...more: string[]): string;
  table(name: string): Record<string, string>[]; tablePath(name: string): string; map(name: string, k: string, v: string): Record<string, string>;
  expand(s: string): string; resolve(s: string): string; conferenceLogo(logo: string): string; layout(name?: string): DivisionLayout;
}
export const REPO: string;
export const DIVISIONS_DIR: string;
export function divisionKey(argv?: string[]): string;
export function parseCsv(text: string): Record<string, string>[];
export function loadDivision(key?: string): Division;
export function tileRows(n: number, per: number): { row: number; col: number; inRow: number }[];
