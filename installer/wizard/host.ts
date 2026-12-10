// The installer wizard, Node side. It wraps the command-line installer that is in the same exe: the wizard's window
// (installer/wizard/shell, a small WPF program carried as the asset "wizard-shell.exe") asks and shows; every check
// and the install itself are the command-line installer, started as a second copy of this exe with the flags a user
// would type, its output read line by line. Nothing here writes to the game or to RPCS3.
//
// A mod supplies a Driver (its texts, its fields, which flags to pass, how to read its installer's output).
// The same file is used by the FCS mod's wizard and by the division mods' (ncaa-14-d3-mod keeps a copy).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sea from 'node:sea';
import type { ChildProcess, SpawnOptions } from 'node:child_process';

export type Spawn = (command: string, args: readonly string[], options: SpawnOptions) => ChildProcess;
export type Values = Record<string, string>;
export interface Field { id: string; label: string; kind: 'folder' | 'file' | 'secret' | 'text'; /** the label in front of the box, not over it */ inline?: boolean; /** a folder or file that is only read (a test run's folder rule does not apply) */ readOnly?: boolean; value?: string; browseTitle?: string; filter?: string; hint?: string }
export interface Question { text: string; detail?: string; yes: string; no?: string; defaultNo?: boolean; /** the answer is kept as values['answer-<id>'] = 'yes' | 'no' (for run and for later questions) */ id?: string; /** a No is a choice too: the questions go on */ noContinues?: boolean; /** asked only when this says so */ when?: (values: Values) => boolean }
export interface Check {
  /** true: the install may start (after the questions, if any) */
  ok: boolean;
  status: { kind: 'ok' | 'warn' | 'error' | 'busy'; text: string };
  info?: [string, string][];
  /** field values to fill in (a default the check worked out) */
  values?: Values;
  /** asked one after the other when Next is pressed; a No keeps the user on the page */
  questions?: Question[];
  /** the Next button's label for this choice (default: the page's nextLabel) */
  nextLabel?: string;
}
/** One answer of the "new or update" page. */
export interface Choice { id: string; label: string; detail?: string }
export interface EngineResult { code: number | null; lines: string[]; errors: string[]; stopped: boolean }
export interface Progress { value?: number; step?: string; line?: string; cancellable?: boolean; /** another heading and text for the Install page from here on (downloading, then installing) */ heading?: string; body?: string[] }
export interface Finish { ok: boolean; heading: string; body: string[]; notes?: string[] }
export type CreditItem = string | ['b', string] | ['pic', string, 'circle' | 'plain'];
export interface Driver {
  /** "D3 Football Installer": the window title */
  title: string;
  /** credits: rows at the bottom of Welcome; a row is a list of items: 'text', ['b', 'bold text'] or ['pic', 'name.png' (art/, built into the window), 'circle' | 'plain'] */
  welcome: { heading: string; body: string[]; credits?: CreditItem[][] };
  /** a page between Welcome and Destination with one question and a few answers to pick from; the answer is kept as
   *  values[have.id]. detect() preselects one (it may look at the disk; read-only) and may add a line saying why. */
  have?: { id: string; step: string; heading: string; body: string[]; choices: Choice[]; detect(): Promise<{ choice: string; note?: string }> | { choice: string; note?: string } };
  dest: { heading: string; body: string[]; nextLabel: string };
  /** another Destination heading, text and button for these values (the answer of the page before) */
  destFor?(values: Values): { heading: string; body: string[]; nextLabel: string } | null;
  /** the Destination page's fields, worked out when the page is first shown (may look for RPCS3) */
  fields(tools: Tools): Promise<Field[]> | Field[];
  /** read-only: is this choice usable? Called when the page opens, when a field changes and when Next is pressed */
  check(values: Values, tools: Tools): Promise<Check>;
  install: { heading: string; body: string[] };
  /** another Install page for these values (a restore instead of an install) */
  installFor?(values: Values): { heading: string; body: string[] } | null;
  /** the command-line installer's arguments (and what to send to its standard input) for these values */
  run(values: Values): { args: string[]; stdin?: string };
  /** one line of the installer's output -> what the Install page shows */
  onLine(line: string): Progress | null;
  /** asked when Cancel is pressed during a part of the install that may be stopped */
  stopQuestion: Question;
  /** shown when Cancel is pressed during a part that may not be stopped */
  cannotStop: string;
  finish(result: EngineResult, values: Values): Finish;
}
export interface Tools {
  /** runs the command-line installer in this exe with these arguments; `until` ends it early at a line */
  engine(args: string[], opts?: { stdin?: string; until?: (line: string) => boolean }): Promise<EngineResult>;
}

const STEPS = ['Welcome', 'Destination', 'Install', 'Finish'], PAGES = ['welcome', 'dest', 'install', 'finish'];
// For test runs of the built exe: with INSTALLER_WIZARD_ONLY_UNDER=<folder> the wizard accepts only folders inside
// that folder (a scratch copy), and a folder it found by itself anywhere else is not filled in.
const ONLY_UNDER = process.env.INSTALLER_WIZARD_ONLY_UNDER ? path.resolve(process.env.INSTALLER_WIZARD_ONLY_UNDER) : null;
const outsideTestFolder = (v: string | undefined): boolean => { if (!ONLY_UNDER || !v) return false; const r = path.relative(ONLY_UNDER, path.resolve(v)); return r.startsWith('..') || path.isAbsolute(r); };
type Msg = Record<string, unknown>;

/** The window program: the asset inside the exe, written to a folder of its own under the temp folder (removed at the
 *  end); from a source run, the file named by WIZARD_SHELL. */
function shellProgram(title: string): { exe: string; remove: () => void } {
  let inExe = false; try { inExe = sea.isSea(); } catch { /* not a single-executable build */ }
  if (!inExe) {
    const exe = process.env.WIZARD_SHELL;
    if (!exe || !fs.existsSync(exe)) throw new Error('the wizard window is only in the built exe (set WIZARD_SHELL to wizard-shell.exe for a source run)');
    return { exe: path.resolve(exe), remove: () => { /* not ours */ } };
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'installer-wizard-'));
  const exe = path.join(dir, `${title.replace(/[^A-Za-z0-9 ]/g, '').trim() || 'Installer'}.exe`);
  fs.writeFileSync(exe, Buffer.from(sea.getRawAsset('wizard-shell.exe') as ArrayBuffer));
  const remove = () => {
    for (let i = 0; i < 20; i++) {
      try { fs.rmSync(dir, { recursive: true, force: true }); if (!fs.existsSync(dir)) return; } catch { /* still open: try again */ }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    }
  };
  return { exe, remove };
}

/** This exe again, as the command-line installer. */
function engineCommand(args: string[]): { file: string; args: string[] } {
  let inExe = false; try { inExe = sea.isSea(); } catch { /* source run */ }
  return inExe ? { file: process.execPath, args } : { file: process.execPath, args: [...process.execArgv, process.argv[1]!, ...args] };
}

function lineReader(onLine: (line: string) => void): { push: (chunk: Buffer | string) => void; end: () => void } {
  let rest = '';
  return {
    push(chunk) { rest += chunk.toString(); let i; while ((i = rest.indexOf('\n')) >= 0) { onLine(rest.slice(0, i).replace(/\r$/, '')); rest = rest.slice(i + 1); } },
    end() { if (rest) { onLine(rest.replace(/\r$/, '')); rest = ''; } },
  };
}

/** Runs the wizard; resolves with the exit code (0: installed, or closed before anything was installed). */
export function runWizard(d: Driver, sys: { spawn: Spawn }): Promise<number> {
  return new Promise<number>((resolve) => {
    const shell = shellProgram(d.title);
    // windowsHide must be false: with it the window program's first window would start hidden
    const ui = sys.spawn(shell.exe, [], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: false, cwd: path.dirname(shell.exe) });
    const send = (m: Msg) => { try { ui.stdin!.write(`${JSON.stringify(m)}\n`); } catch { /* the window is gone */ } };
    ui.stdin!.on('error', () => { /* the window is gone */ });

    let page: 'welcome' | 'have' | 'dest' | 'install' | 'finish' = 'welcome';
    let haveShown = false, nextLabel: string | undefined; // the "new or update" page: asked once; the last check's button label
    let values: Values = {}, fieldsShown = false, checkNo = 0, busy = false;
    const paths = new Set<string>(); // ids of the folder and file fields
    let running: ChildProcess | null = null, cancellable = false, stopped = false, exitCode = 0, done = false;
    const answers = new Map<string, (yes: boolean) => void>(); let askNo = 0;
    const ask = (q: Question) => new Promise<boolean>((res) => { const id = `q${++askNo}`; answers.set(id, res); send({ t: 'ask', id, text: q.text, detail: q.detail ?? '', yes: q.yes, no: q.no ?? 'Cancel', defaultNo: !!q.defaultNo }); });

    const engine = (args: string[], opts: { stdin?: string; until?: (line: string) => boolean; live?: (line: string, err: boolean) => void; track?: boolean } = {}) => new Promise<EngineResult>((res) => {
      const cmd = engineCommand(args), lines: string[] = [], errors: string[] = [];
      let child: ChildProcess, cut = false;
      try { child = sys.spawn(cmd.file, cmd.args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env: { ...process.env, INSTALLER_WIZARD: '1' } }); }
      catch (e) { res({ code: 1, lines, errors: [(e as Error).message], stopped: false }); return; }
      if (opts.track) running = child;
      const out = lineReader((l) => { lines.push(l); opts.live?.(l, false); if (!cut && opts.until?.(l)) { cut = true; child.kill(); } });
      const err = lineReader((l) => { errors.push(l); opts.live?.(l, true); });
      child.stdout!.on('data', out.push); child.stderr!.on('data', err.push);
      child.stdin!.on('error', () => { /* it ended before reading */ });
      child.stdin!.end(opts.stdin ?? '');
      child.on('error', (e) => { errors.push(e.message); });
      child.on('close', (code) => { out.end(); err.end(); if (opts.track) running = null; res({ code: cut ? 0 : code, lines, errors, stopped: false }); });
    });
    const tools: Tools = { engine: (args, opts) => engine(args, opts) };

    const destPage = () => d.destFor?.(values) ?? d.dest;
    const destButtons = () => ({ back: !busy, next: !busy, cancel: true, nextLabel: nextLabel ?? destPage().nextLabel, nextArrow: false, cancelLabel: 'Cancel' });
    async function runCheck(): Promise<Check | null> {
      const no = ++checkNo; busy = true;
      send({ t: 'update', status: { kind: 'busy', text: 'Checking…' }, ...destButtons() });
      let c: Check;
      const outside = [...paths].find((id) => outsideTestFolder(values[id]));
      try { c = outside ? { ok: false, status: { kind: 'error', text: `Test run: only folders inside ${ONLY_UNDER} are accepted.` } } : await d.check(values, tools); }
      catch (e) { c = { ok: false, status: { kind: 'error', text: (e as Error).message } }; }
      if (no !== checkNo || page !== 'dest') return null; // a newer check is on its way
      busy = false; nextLabel = c.nextLabel;
      if (c.values) values = { ...values, ...c.values };
      send({ t: 'update', status: c.status, info: c.info ?? [], ...(c.values ? { values: c.values } : {}), ...destButtons() });
      return c;
    }
    async function showDest() {
      page = 'dest'; busy = true; nextLabel = undefined;
      send({ t: 'show', page, heading: destPage().heading, body: destPage().body, ...(fieldsShown ? {} : { fields: [], info: [], status: { kind: 'busy', text: 'Looking for RPCS3…' } }), ...destButtons() });
      if (!fieldsShown) {
        let fields: Field[] = [];
        try { fields = await d.fields(tools); } catch { /* the user types the folders */ }
        for (const f of fields) {
          if ((f.kind === 'folder' || f.kind === 'file') && !f.readOnly) { paths.add(f.id); if (outsideTestFolder(f.value)) f.value = ''; }
          values[f.id] = f.value ?? '';
        }
        fieldsShown = true;
        send({ t: 'update', fields });
      }
      await runCheck();
    }
    const welcome = () => send({ t: 'show', page: 'welcome', heading: d.welcome.heading, body: d.welcome.body, ...(d.welcome.credits?.length ? { credits: d.welcome.credits } : {}), back: false, next: true, cancel: true, nextLabel: 'Next', nextArrow: true, cancelLabel: 'Cancel' });
    /** the "new or update" page; the first time, the driver looks for an install and preselects the answer */
    async function showHave() {
      const h = d.have!; page = 'have';
      const show = (extra: Msg) => send({ t: 'show', page, heading: h.heading, body: h.body, choices: h.choices, back: true, cancel: true, nextLabel: 'Next', nextArrow: true, cancelLabel: 'Cancel', ...extra });
      if (haveShown) { show({ choice: values[h.id] ?? h.choices[0]!.id, next: true }); return; }
      show({ choice: '', note: 'Looking on this computer…', next: false });
      await new Promise((r) => setTimeout(r, 30)); // the page is drawn before the disk is searched
      let found: { choice: string; note?: string } = { choice: h.choices[0]!.id };
      try { found = await h.detect(); } catch { /* the user picks */ }
      haveShown = true; values[h.id] = found.choice;
      if (page === 'have') send({ t: 'update', choice: found.choice, note: found.note ?? '', next: true });
    }
    async function startInstall() {
      page = 'install'; stopped = false; cancellable = true; // the installer writes nothing before it names its first step
      const run = d.run(values);
      send({ t: 'show', page, heading: (d.installFor?.(values) ?? d.install).heading, body: (d.installFor?.(values) ?? d.install).body, back: false, next: false, cancel: true, nextLabel: 'Next', nextArrow: true, step: 'Starting…', value: 0, line: '', details: true });
      let shown = 0;
      const r = await engine(run.args, {
        stdin: run.stdin, track: true,
        live(line, isErr) {
          send({ t: 'log', line });
          if (isErr) return;
          const p = d.onLine(line);
          if (p?.cancellable !== undefined) cancellable = p.cancellable;
          const quiet = p?.line ?? (line.trim() ? line.trim() : undefined);
          if (p?.value !== undefined) shown = Math.max(shown, p.value);
          if (p || quiet) send({ t: 'update', ...(p?.heading ? { heading: p.heading } : {}), ...(p?.body ? { body: p.body } : {}), ...(p?.step ? { step: p.step } : {}), ...(p?.value !== undefined ? { value: shown } : {}), ...(quiet ? { line: quiet } : {}) });
        },
      });
      const f = d.finish({ ...r, stopped }, values);
      exitCode = f.ok ? 0 : 1; page = 'finish';
      if (done) return;
      send({ t: 'show', page, heading: f.heading, body: f.body, notes: f.notes ?? [], back: false, next: true, cancel: false, nextLabel: f.ok ? 'Finish' : 'Close', nextArrow: false, details: true, showLog: false });
    }
    function quit() {
      if (done) return; done = true;
      send({ t: 'quit' });
      setTimeout(() => { try { ui.kill(); } catch { /* already gone */ } }, 3000).unref();
    }

    async function onMessage(m: Msg) {
      switch (m.t) {
        case 'ready':
          // with a "new or update" page the window gets five steps and is told which page is which step
          send(d.have ? { t: 'init', title: d.title, steps: [STEPS[0], d.have.step, ...STEPS.slice(1)], pages: [PAGES[0], 'have', ...PAGES.slice(1)] } : { t: 'init', title: d.title, steps: STEPS });
          welcome();
          break;
        case 'answer': { const f = answers.get(String(m.id)); answers.delete(String(m.id)); f?.(m.yes === true); break; }
        case 'next':
          if (page === 'welcome') await (d.have ? showHave() : showDest());
          else if (page === 'have') { if (!haveShown) return; const c = String(m.choice ?? ''); if (d.have!.choices.some((x) => x.id === c)) values[d.have!.id] = c; await showDest(); }
          else if (page === 'dest' && !busy) {
            values = { ...values, ...(m.values as Values) };
            const c = await runCheck();
            if (!c?.ok) return;
            values = Object.fromEntries(Object.entries(values).filter(([k]) => !k.startsWith('answer-'))); // answers of an earlier try do not count
            for (const q of c.questions ?? []) { if (q.when && !q.when(values)) continue; const a = await ask(q); if (page !== 'dest') return; if (q.id) values = { ...values, [`answer-${q.id}`]: a ? 'yes' : 'no' }; if (!a && !q.noContinues) return; }
            await startInstall();
          } else if (page === 'finish') quit();
          break;
        case 'back':
          if (page === 'dest') { checkNo++; busy = false; if (d.have) await showHave(); else { page = 'welcome'; welcome(); } }
          else if (page === 'have') { page = 'welcome'; welcome(); }
          break;
        case 'change':
          if (page === 'dest') { values = { ...values, ...(m.values as Values) }; await runCheck(); }
          break;
        case 'cancel':
          // nothing has been written before the install starts, and nothing more is written after it ends
          if (page !== 'install') { quit(); break; }
          if (!cancellable) { await ask({ text: d.cannotStop, yes: 'OK', no: '' }); break; }
          if (await ask(d.stopQuestion) && page === 'install' && running && cancellable) { stopped = true; send({ t: 'update', step: 'Stopping…', cancel: false }); running.kill(); }
          break;
      }
    }
    const reader = lineReader((l) => { let m: Msg; try { m = JSON.parse(l) as Msg; } catch { return; } void onMessage(m).catch(() => { /* a page that could not be shown is not worth a crash */ }); });
    ui.stdout!.on('data', reader.push);
    ui.on('error', () => { shell.remove(); resolve(1); });
    ui.on('close', () => {
      done = true;
      const end = () => { shell.remove(); resolve(exitCode); };
      // the window is gone while the installer works: a copy can be stopped; a step that rewrites game files is left
      // to finish, so no archive is cut off half-way
      const child = running as ChildProcess | null;
      if (child) { if (cancellable) { stopped = true; child.kill(); } child.on('close', end); } else end();
    });
  });
}
