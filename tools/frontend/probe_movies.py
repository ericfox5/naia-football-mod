# Read-only: describe the EA MoviePlayer (MVhd) entries of an archive: header fields and the chunk tags.
# usage: python -I probe_movies.py <archive.ast> <index.csv> [outdir to save the first 4 MB of each]
import sys, os, csv, struct
from collections import Counter
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

arc, idx = sys.argv[1], sys.argv[2]
out = sys.argv[3] if len(sys.argv) > 3 else None
rows = [r for r in csv.DictReader(open(idx)) if r['magic_txt'].startswith('MVhd')]
near = set()
for r in rows: near.update(range(int(r['index']) - 2, int(r['index']) + 3))
allrows = {int(r['index']): r for r in csv.DictReader(open(idx))}
with open(arc, 'rb') as f:
    for r in rows:
        off, size = int(r['off']), int(r['csize'])
        f.seek(off); b = f.read(min(size, 8 << 20))
        hdr = b[:0x40]
        tags = Counter(); p = 0; first = []
        while p + 8 <= len(b):
            tag = b[p:p + 4]; n = struct.unpack_from('<I', b, p + 4)[0]
            if n < 8 or not all(32 <= c < 127 for c in tag): break
            tags[tag.decode()] += 1
            if len(first) < 12: first.append((tag.decode(), n))
            p += n
        codec = hdr[8:12]
        w, h = struct.unpack_from('<HH', hdr, 12)
        nfr, = struct.unpack_from('<I', hdr, 16)
        largest, = struct.unpack_from('<I', hdr, 20)
        num, den = struct.unpack_from('<II', hdr, 24)
        print(f"#{r['index']} {r['hash']} {size:,} bytes codec={codec!r} {w}x{h} frames={nfr} rate={num}/{den}={num/den if den else 0:.3f} -> {nfr*den/num if num else 0:.1f}s")
        print('   hdr', hdr.hex())
        print('   first chunks', first)
        print('   tags in first 8MB', dict(tags))
        if out:
            os.makedirs(out, exist_ok=True)
            open(os.path.join(out, f"{r['index']}_{r['hash']}.head.bin"), 'wb').write(b[:4 << 20])
for i in sorted(near):
    if i in allrows and not allrows[i]['magic_txt'].startswith('MVhd'):
        r = allrows[i]; print('neighbour', i, r['hash'], r['csize'], r['magic_hex'], r['magic_txt'])
