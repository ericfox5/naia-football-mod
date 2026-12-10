// A stand-in for GitHub's release downloads, for the tests: a server on 127.0.0.1 that answers
//   GET /<owner>/<repo>/releases/download/<tag>/<name>   with a redirect (as github.com does), and
//   GET /blob/<tag>/<name>?signed=1                       with the file, honouring Range (as the asset host does).
// Switches make it misbehave. Nothing here leaves this PC.
import http from 'node:http';
import type { AddressInfo } from 'node:net';

export interface FakeGitHub {
  origin: string;
  requests: { url: string; headers: http.IncomingHttpHeaders }[];
  /** bytes of file content written so far */
  sent: number;
  put(repo: string, tag: string, name: string, bytes: Buffer): void;
  /** cut the connection once, this many bytes into a file */
  cutAfter: number;
  /** answer 200 with the whole file whatever Range says */
  ignoreRange: boolean;
  /** answer every file request with this status instead */
  status: number;
  /** send the redirect here instead of to this server's own /blob/ address */
  redirectTo: string;
  /** send the file in small pieces with pauses */
  slow: boolean;
  close(): Promise<void>;
}
export async function fakeGitHub(): Promise<FakeGitHub> {
  const files = new Map<string, Buffer>(), wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const gh: FakeGitHub = { origin: '', requests: [], sent: 0, cutAfter: 0, ignoreRange: false, status: 0, redirectTo: '', slow: false, put: (repo, tag, name, bytes) => { files.set(`/${repo}/releases/download/${tag}/${name}`, bytes); files.set(`/blob/${tag}/${name}`, bytes); }, close: () => new Promise((r) => { server.closeAllConnections(); server.close(() => r()); }) };
  const server = http.createServer((req, res) => {
    void (async () => {
      gh.requests.push({ url: req.url ?? '', headers: req.headers });
      const u = new URL(req.url ?? '/', 'http://x'), body = files.get(u.pathname);
      if (!body || req.method !== 'GET') { res.writeHead(404).end('Not Found'); return; }
      if (!u.pathname.startsWith('/blob/')) { res.writeHead(302, { Location: gh.redirectTo || `/blob/${u.pathname.split('/').slice(-2).join('/')}?signed=1` }).end(); return; }
      if (gh.status) { res.writeHead(gh.status).end(); return; }
      const m = gh.ignoreRange ? null : /^bytes=(\d+)-$/.exec(String(req.headers.range ?? '')), from = m ? Number(m[1]) : 0;
      if (m && from >= body.length) { res.writeHead(416, { 'Content-Range': `bytes */${body.length}` }).end(); return; }
      const part = body.subarray(from);
      res.writeHead(m ? 206 : 200, { 'Content-Type': 'application/octet-stream', 'Content-Length': part.length, 'Accept-Ranges': 'bytes', ...(m ? { 'Content-Range': `bytes ${from}-${body.length - 1}/${body.length}` } : {}) });
      if (gh.cutAfter && gh.cutAfter < part.length) {
        const n = gh.cutAfter; gh.cutAfter = 0; gh.sent += n;
        res.write(part.subarray(0, n)); await wait(250); res.destroy(); return; // the bytes arrive, then the line drops
      }
      if (!gh.slow) { gh.sent += part.length; res.end(part); return; }
      for (let p = 0; p < part.length && !res.destroyed; p += 20000) { const c = part.subarray(p, p + 20000); gh.sent += c.length; res.write(c); await wait(12); }
      res.end();
    })().catch(() => { res.destroy(); });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  gh.origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return gh;
}
