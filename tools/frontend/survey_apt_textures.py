# Read-only: decode the larger DDS textures stored in every nested bigfile of an archive (Apt movie packages and
# texture bigfiles) into contact sheets labelled <outer index>/<inner index>, plus a CSV.
# usage: python -I survey_apt_textures.py <archive.ast> <outDir> [minPixels=32768] [skipOuterHashes,comma]
import sys, os, io, csv, struct, hashlib
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from fe_bgfa import archive_toc, parse_toc, inflate
from PIL import Image, ImageDraw

arc, out = sys.argv[1], sys.argv[2]
minpx = int(sys.argv[3]) if len(sys.argv) > 3 else 32768
skip = set(sys.argv[4].split(',')) if len(sys.argv) > 4 else set()
os.makedirs(out, exist_ok=True)
T = 200; items = []; rows = []
with open(arc, 'rb') as f:
    for e in archive_toc(arc):
        hx = f'{e["hash"]:016x}'
        if hx in skip or e['csize'] > 60e6: continue
        f.seek(e['off']); raw = f.read(e['csize'])
        buf = inflate(raw) if e['csize'] != e['usize'] else raw
        if buf[:8] != b'BGFA1.05': continue
        try: ents = parse_toc(buf)
        except Exception: continue
        napt = sum(1 for s in ents if inflate(buf[s['off']:s['off'] + min(s['csize'], 64)])[:3] == b'Apt')
        for s in ents:
            d = inflate(buf[s['off']:s['off'] + s['csize']])
            if d[:4] != b'DDS ': continue
            hh, ww = struct.unpack_from('<II', d, 12)
            if ww * hh < minpx: continue
            mips = struct.unpack_from('<I', d, 28)[0]; pf = struct.unpack_from('<I', d, 80)[0]
            fourcc = d[84:88].decode('latin1') if pf & 4 else f"RGB{struct.unpack_from('<I', d, 88)[0]}"
            try:
                im = Image.open(io.BytesIO(d)); im.load(); im = im.convert('RGBA')
            except Exception as ex:
                rows.append([e['index'], hx, s['index'], f'{s["hash"]:x}', ww, hh, fourcc, mips, len(d), 'decode error ' + str(ex)]); continue
            name = f'{e["index"]:04d}_{s["index"]:03d}.png'
            im.save(os.path.join(out, name))
            rows.append([e['index'], hx, s['index'], f'{s["hash"]:x}', ww, hh, fourcc, mips, len(d), name, napt, hashlib.sha256(d).hexdigest()])
            t = im.copy(); t.thumbnail((T, T)); items.append((f'{e["index"]}/{s["index"]} {ww}x{hh}', t))
with open(os.path.join(out, 'textures.csv'), 'w', newline='') as o:
    w = csv.writer(o); w.writerow(['outer_index', 'outer_hash', 'inner_index', 'inner_hash', 'w', 'h', 'fourcc', 'mips', 'dds_bytes', 'png', 'apt_parts', 'dds_sha256']); w.writerows(rows)
cols, per = 8, 48
for p in range(0, len(items), per):
    ch = items[p:p + per]; rr = (len(ch) + cols - 1) // cols
    sh = Image.new('RGBA', (cols * (T + 6), rr * (T + 18)), (45, 45, 45, 255)); dr = ImageDraw.Draw(sh)
    for i, (lab, t) in enumerate(ch):
        x, y = (i % cols) * (T + 6) + 3, (i // cols) * (T + 18) + 2
        bg = Image.new('RGBA', t.size, (90, 90, 90, 255)); bg.alpha_composite(t)
        sh.alpha_composite(bg, (x + (T - t.width) // 2, y + (T - t.height) // 2)); dr.text((x, y + T + 2), lab, fill=(255, 255, 0, 255))
    sh.save(os.path.join(out, f'sheet_{p:04d}.png'))
print(len(items), 'textures')
