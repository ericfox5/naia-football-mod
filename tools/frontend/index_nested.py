# Read-only: for every nested BGFA bigfile entry of an archive, list its inner entries (name, size, magic,
# DDS/p3R dims). usage: python -I index_nested.py <archive.ast> <out.csv>
import sys, os, csv, struct, zlib
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from fe_bgfa import archive_toc, parse_toc, inflate

def tex_info(d):
    if d[:4] == b'DDS ':
        h, w = struct.unpack_from('<II', d, 12); mips = struct.unpack_from('<I', d, 28)[0]
        fourcc = d[84:88].decode('latin1', 'replace') if struct.unpack_from('<I', d, 80)[0] & 4 else f"rgb{struct.unpack_from('<I', d, 88)[0]}"
        return f'DDS {w}x{h} {fourcc} mips{mips}'
    if d[:3] == b'p3R':
        return 'p3R'
    return ''

arc, out = sys.argv[1], sys.argv[2]
with open(arc, 'rb') as f, open(out, 'w', newline='') as o:
    w = csv.writer(o); w.writerow(['outer_index', 'outer_hash', 'outer_csize', 'inner_count', 'inner_index', 'inner_hash', 'name', 'csize', 'usize', 'magic', 'tex'])
    for e in archive_toc(arc):
        f.seek(e['off']); h = f.read(min(e['csize'], 16))
        if e['csize'] > 200e6: continue
        if h[:8] != b'BGFA1.05' and h[:1] != b'\x78': continue
        f.seek(e['off']); raw = f.read(e['csize'])
        buf = inflate(raw) if e['csize'] != e['usize'] else raw
        if buf[:8] != b'BGFA1.05': continue
        try: ents = parse_toc(buf)
        except Exception as ex: w.writerow([e['index'], f"{e['hash']:016x}", e['csize'], 'ERR', '', '', str(ex)]); continue
        for i in ents:
            r = buf[i['off']:i['off'] + min(i['csize'], 4096)]
            d = r
            if r[:1] == b'\x78':
                try: d = zlib.decompressobj().decompress(r)
                except Exception: pass
            mg = ''.join(chr(c) if 32 <= c < 127 else '.' for c in d[:8])
            w.writerow([e['index'], f"{e['hash']:016x}", e['csize'], len(ents), i['index'], f"{i['hash']:x}", i['name'], i['csize'], i['usize'], mg, tex_info(d)])
print('done')
