# Read-only survey of the 1,024-entry logo bigfile (entry 094ba24caa97c28d of qkl_interface.ast).
# usage: python -I survey_logos.py <archive.ast> <outDir> [entryHashHex, default the team logo bigfile]
# Writes a CSV of every slot (index, size, dims, format, sha) and contact sheets of 128 slots each.
import sys, os, struct, zlib, hashlib, io, csv
from PIL import Image, ImageDraw

LOGO = 0x094ba24caa97c28d

def toc(buf):
    assert buf[:8] == b'BGFA1.05'
    count, tocoff = struct.unpack_from('<I', buf, 12)[0], struct.unpack_from('<I', buf, 16)[0]
    w8, w9, pw, nw = struct.unpack_from('<IIII', buf, 32)
    fw, hw, ow = ((w8 >> 8) & 255) + 1, (w8 >> 16) & 255, (w8 >> 24) & 255
    cw, uw, shift = w9 & 255, (w9 >> 8) & 255, (w9 >> 16) & 255  # byte 36 csize width, 37 (usize-csize) width, 38 offset shift
    rec = fw + hw + ow + cw + uw + nw
    num = lambda p, w: int.from_bytes(buf[p:p + w], 'little')
    out = []
    p = tocoff + pw * 4
    for k in range(count):
        q = p + fw
        h = num(q, hw); q += hw
        off = num(q, ow) << shift; q += ow
        cs = num(q, cw); q += cw
        us = cs + num(q, uw)
        out.append((k, h, off, cs, us, p))
        p += rec
    return out

def read_bigfile(path, LOGO):
    with open(path, 'rb') as f:
        head = f.read(64)
        tocoff, tocsize = struct.unpack_from('<I', head, 16)[0], struct.unpack_from('<I', head, 24)[0]
        f.seek(0); hdr = f.read(tocoff + tocsize)
        for (k, h, off, cs, us, _) in toc(hdr):
            if h == LOGO:
                f.seek(off); return f.read(cs)
    raise SystemExit('no logo bigfile')

def slot_dds(big, e):
    raw = big[e[2]:e[2] + e[3]]
    return zlib.decompress(raw) if raw[:1] == b'\x78' else raw

def main():
    arch, out = sys.argv[1], sys.argv[2]
    want = int(sys.argv[3], 16) if len(sys.argv) > 3 else LOGO
    os.makedirs(out, exist_ok=True)
    big = read_bigfile(arch, want)
    ents = toc(big)
    rows, thumbs = [], []
    shas = {}
    for e in ents:
        d = slot_dds(big, e)
        sha = hashlib.sha256(d).hexdigest()[:12]
        h, w = struct.unpack_from('<II', d, 12) if d[:4] == b'DDS ' else (0, 0)
        fourcc = d[84:88].decode('latin1') if d[:4] == b'DDS ' else d[:4].hex()
        mips = struct.unpack_from('<I', d, 28)[0] if d[:4] == b'DDS ' else 0
        first = shas.setdefault(sha, e[0])
        rows.append([e[0], hex(e[1]), e[3], len(d), w, h, fourcc, mips, sha, first])
        try:
            im = Image.open(io.BytesIO(d)); im.load(); im = im.convert('RGBA')
        except Exception as ex:
            im = Image.new('RGBA', (64, 64), (255, 0, 255, 255))
        thumbs.append(im.resize((96, 96)))
    with open(os.path.join(out, 'slots.csv'), 'w', newline='') as f:
        c = csv.writer(f); c.writerow(['index', 'hash', 'csize', 'usize', 'w', 'h', 'fourcc', 'mips', 'sha12', 'first_index_with_sha']); c.writerows(rows)
    per = 128
    for s in range(0, len(thumbs), per):
        sheet = Image.new('RGBA', (16 * 104, 8 * 116), (90, 90, 90, 255))
        dr = ImageDraw.Draw(sheet)
        for i, t in enumerate(thumbs[s:s + per]):
            x, y = (i % 16) * 104 + 4, (i // 16) * 116 + 2
            sheet.alpha_composite(t, (x, y))
            dr.text((x, y + 98), str(s + i), fill=(255, 255, 0, 255))
        sheet.save(os.path.join(out, f'sheet_{s:04d}.png'))
    print(len(ents), 'slots')

main()
