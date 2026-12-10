# Read-only on the archive: decode every DDS slot of a texture bigfile entry to PNG, plus slots.csv and contact sheets.
# usage: python -I dump_bigfile.py <archive.ast> <entryHashHex> <outDir> [thumb=160]
import sys, os, io, csv, struct, hashlib
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from fe_bgfa import read_entry, parse_toc, inflate
from PIL import Image, ImageDraw

arc, h, out = sys.argv[1], int(sys.argv[2], 16), sys.argv[3]
T = int(sys.argv[4]) if len(sys.argv) > 4 else 160
os.makedirs(out, exist_ok=True)
raw, e = read_entry(arc, h)
big = inflate(raw) if e['csize'] != e['usize'] else raw
ents = parse_toc(big)
rows, thumbs = [], []
for s in ents:
    r = big[s['off']:s['off'] + s['csize']]
    d = inflate(r)
    info = ['', '', '', '']
    im = None
    if d[:4] == b'DDS ':
        hh, ww = struct.unpack_from('<II', d, 12); mips = struct.unpack_from('<I', d, 28)[0]
        pf = struct.unpack_from('<I', d, 80)[0]
        fourcc = d[84:88].decode('latin1') if pf & 4 else f"RGB{struct.unpack_from('<I', d, 88)[0]}"
        info = [ww, hh, fourcc, mips]
        try:
            im = Image.open(io.BytesIO(d)); im.load(); im = im.convert('RGBA')
            im.save(os.path.join(out, f"{s['index']:04d}_{s['hash']:x}.png"))
        except Exception as ex:
            info.append(str(ex))
    rows.append([s['index'], f"{s['hash']:x}", s['csize'], len(d), *info[:4], hashlib.sha256(r).hexdigest(), hashlib.sha256(d).hexdigest()])
    t = Image.new('RGBA', (T, T), (255, 0, 255, 255))
    if im:
        c = im.copy(); c.thumbnail((T, T)); t = Image.new('RGBA', (T, T), (60, 60, 60, 255)); t.alpha_composite(c, ((T - c.width) // 2, (T - c.height) // 2))
    thumbs.append((s['index'], t, f"{info[0]}x{info[1]}"))
with open(os.path.join(out, 'slots.csv'), 'w', newline='') as f:
    w = csv.writer(f); w.writerow(['index', 'inner_hash', 'csize', 'usize', 'w', 'h', 'fourcc', 'mips', 'stream_sha256', 'dds_sha256']); w.writerows(rows)
per, cols = 48, 8
for p in range(0, len(thumbs), per):
    chunk = thumbs[p:p + per]; rws = (len(chunk) + cols - 1) // cols
    sh = Image.new('RGBA', (cols * (T + 6), rws * (T + 20)), (30, 30, 30, 255)); dr = ImageDraw.Draw(sh)
    for i, (idx, t, dim) in enumerate(chunk):
        x, y = (i % cols) * (T + 6) + 3, (i // cols) * (T + 20) + 2
        sh.alpha_composite(t, (x, y)); dr.text((x, y + T + 2), f'{idx} {dim}', fill=(255, 255, 0, 255))
    sh.save(os.path.join(out, f'sheet_{p:04d}.png'))
print(len(ents), 'slots; entry', f'{h:016x}', 'index', e['index'], 'sha256', hashlib.sha256(raw).hexdigest())
