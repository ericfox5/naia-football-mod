# Read-only: find byte strings in archives (raw scan, chunked) and report which TOC entry holds each hit.
# usage: python -I scan_strings.py <archive> <needle> [<needle> ...]
import sys, struct, re
exec(open(__file__.replace('scan_strings.py', 'survey_logos.py')).read().split('def read_bigfile')[0])
path, needles = sys.argv[1], [n.encode() for n in sys.argv[2:]]
with open(path, 'rb') as f:
    head = f.read(64); tocoff, tocsize = struct.unpack_from('<I', head, 16)[0], struct.unpack_from('<I', head, 24)[0]
    f.seek(0); ents = toc(f.read(tocoff + tocsize))
    def owner(o):
        for e in ents:
            if e[2] <= o < e[2] + e[3]: return f'#{e[0]} {e[1]:016x} off {e[2]} csize {e[3]} usize {e[4]}'
        return '?'
    pat = re.compile(b'|'.join(re.escape(n) for n in needles), re.I)
    f.seek(0); pos = 0; CH = 64 << 20; prev = b''; seen = {}
    while True:
        b = f.read(CH)
        if not b: break
        buf = prev + b; base = pos - len(prev)
        for m in pat.finditer(buf):
            o = base + m.start(); ow = owner(o)
            k = (ow, m.group().lower())
            if k in seen: continue
            seen[k] = o; print(o, m.group().decode('latin1'), ow, flush=True)
        prev = buf[-64:]; pos += len(b)
