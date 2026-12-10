// Helper of single-file.test.ts, run as its own process (the division is fixed when the installer's modules load):
// asks the wizard's driver (src/wizard.ts) what it would do for the values in argv[2] (JSON), with the real
// command-line installer (src/main.ts, a dry run) behind it. Prints the answer as JSON.
import path from 'node:path';
import { spawn } from 'node:child_process';
import type { EngineResult, Tools, Values } from '../wizard/host.ts';
import { DRIVER } from '../src/wizard.ts';

const main = path.join(import.meta.dirname, '..', 'src', 'main.ts');
const tools: Tools = {
  engine: (args, opts = {}) => new Promise<EngineResult>((res) => {
    const child = spawn(process.execPath, ['--experimental-transform-types', '--no-warnings', main, ...args], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let out = '', err = '';
    child.stdout.on('data', (c) => { out += String(c); }); child.stderr.on('data', (c) => { err += String(c); });
    child.stdin.end(opts.stdin ?? '');
    child.on('close', (code) => { let lines = out.split(/\r?\n/); const cut = opts.until ? lines.findIndex(opts.until) : -1; if (cut >= 0) lines = lines.slice(0, cut + 1); res({ code: cut >= 0 ? 0 : code, lines, errors: err.split(/\r?\n/), stopped: false }); });
  }),
};
const values = JSON.parse(process.argv[2] ?? '{}') as Values;
const fields = (await DRIVER.fields(tools)).map((f) => ({ id: f.id, label: f.label, value: f.value ?? '', inline: !!f.inline }));
const c = await DRIVER.check(values, tools);
// the questions Next would ask, for each way of answering the ones that carry an answer id
const asked = (answers: Values) => (c.questions ?? []).filter((q) => !q.when || q.when({ ...values, ...answers })).map((q) => ({ text: q.text, yes: q.yes, no: q.no ?? 'Cancel', detail: q.detail ?? '' }));
const run = (answers: Values) => { try { return DRIVER.run({ ...values, ...answers }).args; } catch (e) { return [String(e)]; } };
console.log(JSON.stringify({
  ok: c.ok, status: c.status, nextLabel: c.nextLabel ?? null, info: c.info ?? [], have: DRIVER.have ? { heading: DRIVER.have.heading, choices: DRIVER.have.choices } : null, welcome: DRIVER.welcome.body,
  fields, runStdin: (() => { try { return DRIVER.run(values).stdin ?? ''; } catch { return ''; } })(),
  asked: asked({}), askedRepair: asked({ 'answer-how': 'no' }), run: run({}), runRepair: run({ 'answer-how': 'no' }),
  page: (DRIVER.installFor?.(values) ?? DRIVER.install).heading, pageRepair: (DRIVER.installFor?.({ ...values, 'answer-how': 'no' }) ?? DRIVER.install).heading,
}));
