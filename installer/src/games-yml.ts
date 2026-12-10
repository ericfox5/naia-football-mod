// RPCS3's games.yml as text in, text out: one "SERIAL: path" line per game. Other lines, their order and the file's
// line endings stay as they are.
const eolOf = (text: string) => (text.includes('\r\n') ? '\r\n' : '\n');
const linesOf = (text: string) => { const l = text.split(/\r?\n/); if (l.at(-1) === '') l.pop(); return l; };
const lineFor = (serial: string) => new RegExp(`^${serial}:(?:\\s+(.*?))?\\s*$`);
const unquote = (v: string) => (/^".*"$/.test(v) ? v.slice(1, -1).replace(/\\(["\\])/g, '$1') : /^'.*'$/.test(v) ? v.slice(1, -1).replace(/''/g, "'") : v);
// a plain YAML value may not start with an indicator character or hold ": " or " #"
const needsQuotes = (v: string) => /^[\s[\]{}&*!|>'"%@`#,?-]/.test(v) || /: | #|\s$/.test(v);

/** RPCS3 writes game folders with forward slashes and a trailing slash. */
export const gamePathValue = (dir: string) => dir.replace(/\\/g, '/').replace(/\/+$/, '') + '/';

/** The folder games.yml lists for a serial, or null. */
export function findGame(text: string | null, serial: string): string | null {
  if (!text) return null;
  for (const l of linesOf(text)) { const m = lineFor(serial).exec(l); if (m?.[1]) return unquote(m[1]); }
  return null;
}

/** Adds the serial's line, or changes it in place when it is already there (one line per serial). */
export function setGame(text: string | null, serial: string, dir: string): { text: string; changed: boolean } {
  const value = gamePathValue(dir);
  const line = `${serial}: ${needsQuotes(value) ? `"${value.replace(/(["\\])/g, '\\$1')}"` : value}`;
  const eol = eolOf(text ?? ''), lines = linesOf(text ?? ''), re = lineFor(serial);
  const hits = lines.filter((l) => re.test(l));
  if (hits.length === 1 && hits[0] === line) return { text: text!, changed: false };
  const first = lines.findIndex((l) => re.test(l));
  const out = lines.filter((l, i) => i === first || !re.test(l));
  if (first >= 0) out[out.findIndex((l) => re.test(l))] = line; else out.push(line);
  return { text: out.join(eol) + eol, changed: true };
}

export function removeGame(text: string | null, serial: string): { text: string; removed: boolean } {
  if (!text) return { text: text ?? '', removed: false };
  const lines = linesOf(text), out = lines.filter((l) => !lineFor(serial).test(l));
  if (out.length === lines.length) return { text, removed: false };
  return { text: out.length ? out.join(eolOf(text)) + eolOf(text) : '', removed: true };
}
