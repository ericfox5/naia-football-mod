# Read-only: one row per entry of a qkl_*.ast archive with the magic of its (inflated) first bytes.
# usage: python -I index_archive.py <archive.ast> <out.csv>
import sys, os, csv, zlib
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from fe_bgfa import archive_toc

def head(f, e, n=4096):
    f.seek(e['off']); b = f.read(min(e['csize'], n))
    if b[:1] == b'\x78' and e['csize'] != e['usize']:
        try: b = zlib.decompressobj().decompress(b)
        except Exception: pass
    return b

def magic(b):
    m = b[:8]
    printable = ''.join(chr(c) if 32 <= c < 127 else '.' for c in m)
    return m.hex(), printable

def main():
    arc, out = sys.argv[1], sys.argv[2]
    ents = archive_toc(arc)
    with open(arc, 'rb') as f, open(out, 'w', newline='') as o:
        w = csv.writer(o); w.writerow(['index', 'hash', 'off', 'csize', 'usize', 'magic_hex', 'magic_txt', 'inner_count'])
        for e in ents:
            b = head(f, e)
            hx, tx = magic(b)
            inner = ''
            if b[:8] == b'BGFA1.05' and len(b) >= 16: inner = int.from_bytes(b[12:16], 'little')
            w.writerow([e['index'], f"{e['hash']:016x}", e['off'], e['csize'], e['usize'], hx, tx, inner])
    print(len(ents), 'entries')

main()
