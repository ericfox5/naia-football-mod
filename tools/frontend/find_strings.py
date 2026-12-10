# Read-only: search every entry of an archive (inflated, nested BGFA bigfiles too) for a regex; prints context.
# usage: python -I find_strings.py <archive.ast> <regex> [maxEntryMB=64]
import sys, os, re, zlib
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from fe_bgfa import archive_toc, parse_toc, inflate

arc, pat = sys.argv[1], re.compile(sys.argv[2].encode(), re.I)
maxmb = float(sys.argv[3]) if len(sys.argv) > 3 else 64
seen = set()

def scan(buf, label, depth=0):
    for m in pat.finditer(buf):
        a = max(0, m.start() - 60); b = min(len(buf), m.end() + 60)
        ctx = re.sub(rb'[^\x20-\x7e]', b'.', buf[a:b]).decode()
        k = (label.split('/')[0], ctx)
        if k in seen: continue
        seen.add(k); print(label, '@', m.start(), '|', ctx)
    if depth < 2 and len(buf) > 64 and buf[:8] == b'BGFA1.05':
        try: ents = parse_toc(buf)
        except Exception: return
        for e in ents:
            raw = buf[e['off']:e['off'] + e['csize']]
            scan(inflate(raw), f"{label}/{e['index']}:{e['hash']:x}:{e['name']}", depth + 1)

with open(arc, 'rb') as f:
    for e in archive_toc(arc):
        if e['csize'] > maxmb * 1e6: continue
        f.seek(e['off']); raw = f.read(e['csize'])
        scan(inflate(raw), f"#{e['index']}:{e['hash']:016x}")
