# Read-only: list every large texture (DDS or p3R, top-level or inside a nested bigfile) of an archive, with name,
# and decode the ones whose name does not look like uniform/equipment art into contact sheets.
# usage: python -I survey_big_textures.py <archive.ast> <outDir> [minPixels=131072] [skipNameRegex]
import sys, os, io, csv, struct, re, hashlib
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from fe_bgfa import archive_toc, parse_toc, inflate
from PIL import Image, ImageDraw

arc, out = sys.argv[1], sys.argv[2]
minpx = int(sys.argv[3]) if len(sys.argv) > 3 else 131072
skip = re.compile(sys.argv[4] if len(sys.argv) > 4 else r'JERSEY|PANTS|HELMET|SOCK|SHOE|GLOVE|FACE|HEAD|BODY|_NORM|_SPEC|FIELD|STAD|CROWD|ARM|LEG|HAND|SLEEVE|TOWEL|BAND|PAD|VISOR|MASK|SKIN|HAIR|TATTOO|EYE|MOUTH|CLEAT|SHIRT|HAT|CAP|COACH|REF')
os.makedirs(out, exist_ok=True)

def as_dds(d):
    if d[:4] == b'DDS ': return d
    if d[:3] == b'p3R':
        h, w = struct.unpack_from('<II', d, 12); fourcc = d[84:88]; mips = struct.unpack_from('<I', d, 28)[0] or 1
        hdr = bytearray(128); hdr[0:4] = b'DDS '; struct.pack_into('<IIIIIII', hdr, 4, 124, 0x1007 | 0x20000, h, w, 0, 0, mips)
        struct.pack_into('<II', hdr, 76, 32, 4); hdr[84:88] = fourcc; struct.pack_into('<I', hdr, 108, 0x1000)
        return bytes(hdr) + d[128:]
    return None

def dims(d):
    h, w = struct.unpack_from('<II', d, 12); return w, h

rows, thumbs = [], []
def consider(d, label, name):
    dd = as_dds(d[:64] if len(d) > 64 else d)
    if dd is None: return
    w, h = dims(d)
    if w * h < minpx: return
    kind = 'DDS' if d[:4] == b'DDS ' else 'p3R'
    fourcc = d[84:88].decode('latin1', 'replace')
    rows.append([label, name, kind, w, h, fourcc, len(d), hashlib.sha256(d).hexdigest()])
    if skip.search(name or ''): return
    try:
        im = Image.open(io.BytesIO(as_dds(d))); im.load(); im = im.convert('RGBA'); t = im.copy(); t.thumbnail((240, 160))
        thumbs.append((f'{label} {name[:28]} {w}x{h}', t))
    except Exception as ex:
        rows[-1].append('decode error ' + str(ex))

with open(arc, 'rb') as f:
    for e in archive_toc(arc):
        if e['csize'] > 200e6: continue
        f.seek(e['off']); raw = f.read(e['csize'])
        buf = inflate(raw) if e['csize'] != e['usize'] else raw
        top = f'#{e["index"]}:{e["hash"]:016x}'
        if buf[:8] == b'BGFA1.05':
            try: ents = parse_toc(buf)
            except Exception: continue
            for s in ents:
                d = inflate(buf[s['off']:s['off'] + s['csize']])
                if d[:4] == b'DDS ' or d[:3] == b'p3R': consider(d, f'{top}/{s["index"]}:{s["hash"]:x}', s['name'])
        elif buf[:4] == b'DDS ' or buf[:3] == b'p3R':
            consider(buf, top, '')
with open(os.path.join(out, 'big_textures.csv'), 'w', newline='') as o:
    w = csv.writer(o); w.writerow(['where', 'name', 'kind', 'w', 'h', 'fourcc', 'bytes', 'sha256']); w.writerows(rows)
cols, per = 6, 36
for p in range(0, len(thumbs), per):
    ch = thumbs[p:p + per]; rr = (len(ch) + cols - 1) // cols
    sh = Image.new('RGBA', (cols * 250, rr * 190), (40, 40, 40, 255)); dr = ImageDraw.Draw(sh)
    for i, (lab, t) in enumerate(ch):
        x, y = (i % cols) * 250 + 5, (i // cols) * 190 + 2
        sh.alpha_composite(t, (x, y)); dr.text((x, y + 165), lab[:44], fill=(255, 255, 0, 255))
    sh.save(os.path.join(out, f'sheet_{p:04d}.png'))
print(len(rows), 'big textures,', len(thumbs), 'shown')
