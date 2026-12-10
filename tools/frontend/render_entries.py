# Read-only: decode every texture (DDS or p3R) in the given top-level entries of an archive (the entry itself or the
# slots of a nested bigfile) to PNG plus one contact sheet.
# usage: python -I render_entries.py <archive.ast> <outDir> <index>[,<index>...]   (index or a-b range)
import sys, os, io, struct
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from fe_bgfa import archive_toc, parse_toc, inflate
from PIL import Image, ImageDraw

def as_dds(d):
    if d[:4] == b'DDS ': return d
    if d[:3] == b'p3R':
        h, w = struct.unpack_from('<II', d, 12); mips = struct.unpack_from('<I', d, 28)[0] or 1
        hdr = bytearray(128); hdr[0:4] = b'DDS '; struct.pack_into('<IIIIIII', hdr, 4, 124, 0x1007 | 0x20000, h, w, 0, 0, mips)
        struct.pack_into('<II', hdr, 76, 32, 4); hdr[84:88] = d[84:88]; struct.pack_into('<I', hdr, 108, 0x1000)
        return bytes(hdr) + d[128:]
    return None

arc, out, sel = sys.argv[1], sys.argv[2], sys.argv[3]
want = set()
for part in sel.split(','):
    a, _, b = part.partition('-'); want.update(range(int(a), int(b or a) + 1))
os.makedirs(out, exist_ok=True); thumbs = []
with open(arc, 'rb') as f:
    for e in archive_toc(arc):
        if e['index'] not in want: continue
        f.seek(e['off']); raw = f.read(e['csize']); buf = inflate(raw) if e['csize'] != e['usize'] else raw
        items = [(f'{e["index"]}', '', buf)]
        if buf[:8] == b'BGFA1.05': items = [(f'{e["index"]}/{s["index"]}', s['name'], inflate(buf[s['off']:s['off'] + s['csize']])) for s in parse_toc(buf)]
        for lab, name, d in items:
            dd = as_dds(d)
            if not dd: continue
            try: im = Image.open(io.BytesIO(dd)); im.load(); im = im.convert('RGBA')
            except Exception as ex: print(lab, 'decode error', ex); continue
            im.save(os.path.join(out, f'{lab.replace("/", "_")}.png'))
            t = im.copy(); t.thumbnail((300, 200)); thumbs.append((f'{lab} {name[:24]} {im.width}x{im.height} {d[:3].decode("latin1")}', t))
cols = 5; rows = (len(thumbs) + cols - 1) // cols
sh = Image.new('RGBA', (cols * 310, max(1, rows) * 225), (40, 40, 40, 255)); dr = ImageDraw.Draw(sh)
for i, (lab, t) in enumerate(thumbs):
    x, y = (i % cols) * 310 + 5, (i // cols) * 225 + 2
    sh.alpha_composite(t, (x, y)); dr.text((x, y + 205), lab[:50], fill=(255, 255, 0, 255))
sh.save(os.path.join(out, 'sheet.png')); print(len(thumbs), 'textures')
