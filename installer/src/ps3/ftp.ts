// A small FTP client for the PS3's webMAN FTP server (passive mode, binary). Only what the installer needs: sizes,
// listings, folders, upload with resume (APPE, as curl -C - does; REST + STOR if APPE is refused), download, rename.
import fs from 'node:fs';
import net from 'node:net';

export interface Reply { code: number; text: string }
export interface Entry { name: string; dir: boolean; size: number }
export class FtpError extends Error { constructor(msg: string, readonly code?: number) { super(msg); } }

export class Ftp {
  private buf = '';
  private multi: string | null = null;
  private lines: string[] = [];
  private replies: Reply[] = [];
  private waiters: { ok: (r: Reply) => void; fail: (e: Error) => void }[] = [];
  private closed: Error | null = null;
  private constructor(private readonly sock: net.Socket, readonly host: string, private readonly timeoutMs: number) {
    sock.setEncoding('latin1');
    sock.on('data', (d: string) => this.onData(d));
    const fail = (e: Error) => { this.closed ??= e; for (const w of this.waiters.splice(0)) w.fail(e); };
    sock.on('error', (e) => fail(new FtpError(`connection to ${host}: ${e.message}`)));
    sock.on('close', () => fail(new FtpError(`the PS3 (${host}) closed the connection`)));
    sock.on('timeout', () => sock.destroy(new Error(`no answer for ${Math.round(timeoutMs / 1000)} s`)));
    this.idle();
  }
  private idle() { this.sock.setTimeout(this.timeoutMs); }

  static async connect(host: string, o: { port?: number; user?: string; pass?: string; timeoutMs?: number } = {}): Promise<Ftp> {
    const timeoutMs = o.timeoutMs ?? 30000;
    const sock = await new Promise<net.Socket>((ok, fail) => {
      const s = net.connect({ host, port: o.port ?? 21 });
      const t = setTimeout(() => { s.destroy(); fail(new FtpError(`could not reach ${host} (no answer in ${Math.round(timeoutMs / 1000)} s). Is the PS3 on, on the same network, with webMAN running?`)); }, timeoutMs);
      s.once('connect', () => { clearTimeout(t); ok(s); });
      s.once('error', (e) => { clearTimeout(t); fail(new FtpError(`could not reach ${host}: ${e.message}. Is the PS3 on, on the same network, with webMAN running?`)); });
    });
    const f = new Ftp(sock, host, timeoutMs);
    const hello = await f.reply();
    if (hello.code !== 220) throw new FtpError(`unexpected greeting: ${hello.code} ${hello.text}`);
    let r = await f.cmd(`USER ${o.user ?? 'anonymous'}`);
    if (r.code === 331) r = await f.cmd(`PASS ${o.pass ?? ''}`);
    if (r.code !== 230) throw new FtpError(`login refused: ${r.code} ${r.text}`, r.code);
    await f.expect('TYPE I', [200]);
    return f;
  }

  private onData(d: string) {
    this.buf += d;
    for (let i; (i = this.buf.indexOf('\n')) >= 0;) {
      const line = this.buf.slice(0, i).replace(/\r$/, ''); this.buf = this.buf.slice(i + 1);
      this.lines.push(line);
      const m = /^(\d{3})([ -])/.exec(line);
      if (this.multi === null) {
        if (!m) continue;
        if (m[2] === '-') { this.multi = m[1]!; continue; }
      } else if (!(m && m[1] === this.multi && m[2] === ' ')) continue;
      const code = Number((m ?? [])[1]), text = this.lines.join('\n'); this.lines = []; this.multi = null;
      const r = { code, text: text.replace(/^\d{3}[ -]/, '') };
      const w = this.waiters.shift(); if (w) w.ok(r); else this.replies.push(r);
    }
  }
  private reply(): Promise<Reply> {
    const r = this.replies.shift(); if (r) return Promise.resolve(r);
    if (this.closed) return Promise.reject(this.closed);
    return new Promise((ok, fail) => this.waiters.push({ ok, fail }));
  }
  async cmd(line: string): Promise<Reply> { if (this.closed) throw this.closed; this.sock.write(`${line}\r\n`); return this.reply(); }
  async expect(line: string, codes: number[]): Promise<Reply> {
    const r = await this.cmd(line);
    if (!codes.includes(r.code)) throw new FtpError(`${line.split(' ')[0]} ${line.slice(5)}: ${r.code} ${r.text}`, r.code);
    return r;
  }

  private async pasv(): Promise<net.Socket> {
    const r = await this.expect('PASV', [227]);
    const m = /(\d+),(\d+),(\d+),(\d+),(\d+),(\d+)/.exec(r.text);
    if (!m) throw new FtpError(`PASV: cannot read ${r.text}`);
    const port = Number(m[5]) * 256 + Number(m[6]);
    return new Promise((ok, fail) => {
      // the control connection's address, not the one in the reply (the PS3 may name another interface)
      const s = net.connect({ host: this.host, port });
      s.once('connect', () => ok(s)); s.once('error', (e) => fail(new FtpError(`data connection: ${e.message}`)));
      s.setTimeout(this.timeoutMs, () => s.destroy(new Error('data connection stalled')));
    });
  }
  /** Runs a transfer command on a new data connection. */
  private async transfer<T>(line: string, run: (data: net.Socket) => Promise<T>): Promise<T> {
    const data = await this.pasv();
    const pre = await this.cmd(line);
    if (pre.code !== 125 && pre.code !== 150) { data.destroy(); throw new FtpError(`${line.split(' ')[0]} ${line.slice(5)}: ${pre.code} ${pre.text}`, pre.code); }
    let result: T;
    // the control connection is quiet while a big file moves: its idle timer is off until the transfer ends (the data
    // connection has its own)
    this.sock.setTimeout(0);
    try { result = await run(data); } catch (e) { data.destroy(); this.idle(); await this.reply().catch(() => undefined); throw e; }
    this.idle();
    const done = await this.reply();
    if (done.code !== 226 && done.code !== 250) throw new FtpError(`${line.split(' ')[0]} ${line.slice(5)}: ${done.code} ${done.text}`, done.code);
    return result;
  }
  private readAll(data: net.Socket): Promise<Buffer> {
    return new Promise((ok, fail) => { const parts: Buffer[] = []; data.on('data', (b: Buffer) => parts.push(b)); data.once('end', () => ok(Buffer.concat(parts))); data.once('error', fail); });
  }

  /** The raw listing of `dir`. Never proof that `dir` exists: with a game mounted, webMAN answers a LIST of a
   *  missing folder with the mounted game's files (seen 2026-12-02). Use Remote for existence. */
  async list(dir: string): Promise<Entry[]> {
    const raw = await this.transfer(`LIST ${dir}`, (d) => this.readAll(d));
    return parseList(raw.toString('utf8'));
  }
  async mkd(dir: string): Promise<Reply> { return this.cmd(`MKD ${dir}`); }
  async download(p: string): Promise<Buffer> { return this.transfer(`RETR ${p}`, (d) => this.readAll(d)); }
  async rename(from: string, to: string): Promise<void> { await this.expect(`RNFR ${from}`, [350]); await this.expect(`RNTO ${to}`, [250]); }
  async delete(p: string): Promise<void> { await this.expect(`DELE ${p}`, [250]); }

  /** Sends a local file (or bytes); from `offset` on with APPE when the remote file already holds that many bytes. */
  async upload(src: string | Buffer, remote: string, o: { offset?: number; onBytes?: (n: number) => void } = {}): Promise<void> {
    const offset = o.offset ?? 0;
    const send = (data: net.Socket) => new Promise<void>((ok, fail) => {
      const stream = typeof src === 'string' ? fs.createReadStream(src, { start: offset, highWaterMark: 1 << 20 }) : null;
      data.once('error', fail);
      if (!stream) { data.end((src as Buffer).subarray(offset), () => ok()); return; }
      stream.on('data', (b) => o.onBytes?.(b.length));
      stream.once('error', fail);
      data.once('close', () => ok());
      stream.pipe(data);
    });
    if (!offset) return this.transfer(`STOR ${remote}`, send);
    try { return await this.transfer(`APPE ${remote}`, send); } catch (e) {
      if (!(e instanceof FtpError) || !e.code || e.code < 500) throw e;
      await this.expect(`REST ${offset}`, [350]);
      return this.transfer(`STOR ${remote}`, send);
    }
  }
  async close(): Promise<void> {
    if (!this.closed) { try { this.sock.write('QUIT\r\n'); } catch { /* gone */ } }
    this.sock.end(); this.sock.destroy();
  }
}

/** Folders that always exist on a PS3 with webMAN; everything below them is checked from its parent's listing. */
export const ANCHORS = ['/dev_hdd0/GAMES', '/dev_hdd0/game', '/dev_hdd0/home'];
const parentOf = (p: string) => { const i = p.lastIndexOf('/'); return [p.slice(0, i) || '/', p.slice(i + 1)] as const; };

/** What is on the PS3, decided only from parent folders' listings, walking down from an anchor folder: a path exists
 *  when its name is in its parent's listing, and the parent is known to exist the same way. Folders are made with an
 *  explicit MKD and checked in the parent's listing afterwards. Listings are cached per folder. */
export class Remote {
  private readonly lists = new Map<string, Map<string, Entry>>();
  private readonly known = new Set<string>(ANCHORS);
  constructor(public ftp: Ftp) {}
  private anchored(p: string) { return ANCHORS.some((a) => p === a || p.startsWith(`${a}/`)); }
  private async entries(dir: string, fresh = false): Promise<Map<string, Entry>> {
    let m = fresh ? undefined : this.lists.get(dir);
    if (!m) { m = new Map((await this.ftp.list(dir)).map((e) => [e.name, e])); this.lists.set(dir, m); }
    return m;
  }
  forget(dir?: string) { if (dir) this.lists.delete(dir); else this.lists.clear(); }
  /** true only when every folder from the anchor down is in its parent's listing */
  async dirExists(dir: string): Promise<boolean> {
    dir = dir.replace(/\/+$/, '');
    if (this.known.has(dir)) return true;
    if (!this.anchored(dir)) throw new FtpError(`${dir} is not under ${ANCHORS.join(', ')}`);
    const [par, name] = parentOf(dir);
    if (!(await this.dirExists(par))) return false;
    const ok = (await this.entries(par)).get(name)?.dir === true;
    if (ok) this.known.add(dir);
    return ok;
  }
  /** a file's size from its folder's listing; null when it (or its folder) is not there */
  async fileSize(file: string, fresh = false): Promise<number | null> {
    const [par, name] = parentOf(file);
    if (!(await this.dirExists(par))) return null;
    const e = (await this.entries(par, fresh)).get(name);
    return e && !e.dir ? e.size : null;
  }
  /** the folder's files and subfolders, or [] when it is not there */
  async listDir(dir: string, fresh = false): Promise<Entry[]> { return (await this.dirExists(dir)) ? [...(await this.entries(dir, fresh)).values()] : []; }
  /** makes the folder and any missing parent with MKD, each checked in its parent's listing */
  async ensureDir(dir: string): Promise<void> {
    dir = dir.replace(/\/+$/, '');
    if (await this.dirExists(dir)) return;
    const [par, name] = parentOf(dir);
    await this.ensureDir(par);
    const r = await this.ftp.mkd(dir);
    this.forget(par);
    if ((await this.entries(par)).get(name)?.dir !== true) throw new FtpError(`MKD ${dir}: ${r.code} ${r.text}`, r.code);
    this.known.add(dir); this.lists.set(dir, new Map());
  }
  /** records a finished upload in the cached listing (no new LIST per file: webMAN is slow with many) */
  noteFile(file: string, size: number) { const [par, name] = parentOf(file); this.lists.get(par)?.set(name, { name, dir: false, size }); }
  /** after an upload: the file's size as its folder now lists it */
  async sizeAfter(file: string): Promise<number | null> { const [par] = parentOf(file); this.forget(par); return this.fileSize(file); }
}

/** Unix-style LIST lines ("drwxrwxrwx 1 root root 4096 Jan 01 00:00 name"); names may hold spaces. */
export function parseList(text: string): Entry[] {
  const out: Entry[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^([dl-])[rwxsStT-]{9}\S*\s+\d+\s+\S+\s+\S+\s+(\d+)\s+\w{3}\s+\d{1,2}\s+(?:\d{1,2}:\d{2}|\d{4})\s(.+)$/.exec(line);
    if (!m) continue;
    const name = m[3]!;
    if (name === '.' || name === '..') continue;
    out.push({ name, dir: m[1] === 'd', size: Number(m[2]) });
  }
  return out;
}
