# Conference art of the division: conference logos (conflogos bigfile) and conference title-game logos (bowllogos
# bigfile). Which conference sits on which slot comes from the division's default layout (divisions/<key>/division.json).
#
# usage (from anywhere; the game archive is only read; every path has a default from the division config):
#   python -I build.py [--division d3] [--archive <base qkl_interface.ast>] [--logos <roster folder>\logos\conf]
#       [--bowl-csv <roster folder>\control\template\BOWL.csv] [--out <build folder>] [--shared combined|larger]
#
# Writes to --out:
#   payload/conflogos/<id>.zdds, payload/bowllogos/<id>.zdds   zlib-compressed DDS, one per slot (the installer payload)
#   manifest.json                                               what goes where, with sha guards
#   preview/*.png                                               every new slot, contact sheets, before/after
#   check/<entry>.bin                                           the whole rebuilt bigfile entries (for a hand test and to
#                                                               prove the insertion; NOT for shipping: holds stock art)
#   alt/                                                        the other choice for the two shared slots
import argparse, csv, io, json, os, struct, sys, zlib
from PIL import Image, ImageDraw, ImageFont, ImageFilter
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from bgfa import Bigfile, archive_entry, sha256
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'division'))
from division import load_division, strip_division_arg
DIV = load_division(); strip_division_arg()
ON_WHITE = {c['logo'] for c in DIV.conferences if c.get('logoOnWhite')}   # logos shipped on a white square


def slot_rows():
    """One row per conference slot of the default layout: cgid, conference (the slot's name), logos (file keys joined
    by +, or @independents for the at-large group's own mark), title_label, larger (the logo of the larger conference
    of a shared slot)."""
    rows = []
    for s in DIV.layout()['slots']:
        groups = [DIV.group_by_key[k] for k in dict.fromkeys(m['key'] for m in s['members'])]   # one conference split into its own divisions counts once
        if s['atLarge']: rows.append({'cgid': str(s['cgid']), 'conference': s['cnam'], 'logos': '@independents', 'title_label': '', 'larger': []}); continue
        larger = [DIV.group_by_key[k]['logo'] for k in s.get('largerLogo', [])] or [groups[0]['logo']]
        rows.append({'cgid': str(s['cgid']), 'conference': s['cnam'], 'logos': '+'.join(g['logo'] for g in groups), 'title_label': s['cnam'], 'larger': larger})
    return rows

CONFLOGOS = 0x305ae6dd00ddc25c   # fnv1a64("ION\NCAA\ART\COMMON\SWAPPABLES\CONFLOGOS")
BOWLLOGOS = 0xe3f9a2f5efa33906   # fnv1a64("ION\NCAA\ART\COMMON\SWAPPABLES\BOWLLOGOS")
CONF_PREFIX, BOWL_PREFIX = 0x945c232c, 0xfed68f7a   # inner entry hash = prefix << 32 | id
HERE = os.path.dirname(os.path.abspath(__file__))
FONT = r'C:\Windows\Fonts\bahnschrift.ttf'
NAVY, WHITE = (16, 32, 64, 255), (255, 255, 255, 255)

def font(size, style='Bold'):
    f = ImageFont.truetype(FONT, size)
    try: f.set_variation_by_name(style)
    except Exception: pass
    return f

# ---- source art ---------------------------------------------------------------------------------------------------
def key_white(im, tol=28):
    """Makes the near-white background connected to the border transparent (for logos shipped on white)."""
    im = im.convert('RGBA'); w, h = im.size; px = im.load()
    seen = bytearray(w * h); stack = [(x, y) for x in range(w) for y in (0, h - 1)] + [(x, y) for y in range(h) for x in (0, w - 1)]
    while stack:
        x, y = stack.pop()
        if not (0 <= x < w and 0 <= y < h) or seen[y * w + x]: continue
        seen[y * w + x] = 1
        r, g, b, a = px[x, y]
        if a and min(r, g, b) < 255 - tol: continue
        px[x, y] = (r, g, b, 0)
        stack += [(x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)]
    return im

def load_logo(logos_dir, key):
    im = Image.open(os.path.join(logos_dir, key + '.png')).convert('RGBA')
    if key in ON_WHITE: im = key_white(im)   # a source on a white square (logos research: transparent=no)
    bbox = im.getchannel('A').point(lambda a: 255 if a > 8 else 0).getbbox()
    return im.crop(bbox) if bbox else im

def fit(im, bw, bh):
    s = min(bw / im.width, bh / im.height)
    return resize(im, max(1, round(im.width * s)), max(1, round(im.height * s)))

def resize(im, w, h):
    """Premultiplied resize, so transparent pixels do not bleed colour into edges."""
    return im.convert('RGBa').resize((w, h), Image.LANCZOS).convert('RGBA')

def paste_center(canvas, im, cx, cy):
    canvas.alpha_composite(im, (round(cx - im.width / 2), round(cy - im.height / 2)))

def compose(ims, W, H, gap=10):
    """One logo, or two logos stacked or side by side (whichever lets the smaller one be bigger), on W x H."""
    c = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    if len(ims) == 1:
        paste_center(c, fit(ims[0], W, H), W / 2, H / 2); return c
    a, b = ims
    stacked = [fit(a, W, (H - gap) / 2), fit(b, W, (H - gap) / 2)]
    side = [fit(a, (W - gap) / 2, H), fit(b, (W - gap) / 2, H)]
    area = lambda pair: min(p.width * p.height for p in pair)
    if area(stacked) >= area(side):
        hs = sum(p.height for p in stacked) + gap; y = (H - hs) / 2
        for p in stacked: paste_center(c, p, W / 2, y + p.height / 2); y += p.height + gap
    else:
        ws = sum(p.width for p in side) + gap; x = (W - ws) / 2
        for p in side: paste_center(c, p, x + p.width / 2, H / 2); x += p.width + gap
    return c

def text_center(d, cx, y, s, f, fill, stroke=0, stroke_fill=None):
    w = d.textlength(s, font=f)
    d.text((cx - w / 2, y), s, font=f, fill=fill, stroke_width=stroke, stroke_fill=stroke_fill)

def independents_mark(W, H):
    """The at-large group's mark: text only, drawn here (not anyone's trademark)."""
    c = Image.new('RGBA', (W, H), (0, 0, 0, 0)); d = ImageDraw.Draw(c)
    big = font(round(H * 0.50), 'Bold Condensed'); small = font(round(H * 0.135), 'Bold SemiCondensed')
    text_center(d, W / 2, H * 0.12, DIV.identity['wordShort'], big, NAVY, stroke=max(2, W // 64), stroke_fill=WHITE)
    # bar with the word, so it reads on light and dark menus
    bw, bh, by = W * 0.94, H * 0.21, H * 0.68
    d.rounded_rectangle((W / 2 - bw / 2, by, W / 2 + bw / 2, by + bh), radius=bh * 0.2, fill=NAVY, outline=WHITE, width=max(2, W // 96))
    text_center(d, W / 2, by + bh * 0.10, DIV.at_large['logoWord'], small, WHITE)
    return c

def title_badge(ims, label, W=256, H=256):
    """Title-game art: the conference mark over a ribbon reading CHAMPIONSHIP (our own simple design)."""
    c = Image.new('RGBA', (W, H), (0, 0, 0, 0)); d = ImageDraw.Draw(c)
    logo = compose(ims, round(W * 0.90), round(H * 0.64))
    paste_center(c, logo, W / 2, H * 0.36)
    rh, ry = H * 0.19, H * 0.74
    d.polygon([(W * 0.02, ry + rh * 0.5), (W * 0.08, ry), (W * 0.92, ry), (W * 0.98, ry + rh * 0.5), (W * 0.92, ry + rh), (W * 0.08, ry + rh)], fill=NAVY, outline=WHITE)
    d.line([(W * 0.08, ry + 2), (W * 0.92, ry + 2)], fill=WHITE, width=2); d.line([(W * 0.08, ry + rh - 2), (W * 0.92, ry + rh - 2)], fill=WHITE, width=2)
    text_center(d, W / 2, ry + rh * 0.14, 'CHAMPIONSHIP', font(round(rh * 0.62), 'Bold SemiCondensed'), WHITE)
    return c

# ---- encoding -----------------------------------------------------------------------------------------------------
def encode_level(im, fourcc):
    b = io.BytesIO(); im.save(b, 'DDS', pixel_format=fourcc); d = b.getvalue()
    if d[84:88] != fourcc.encode() or len(d) < 128: raise ValueError('Pillow wrote an unexpected DDS')
    return d[128:]

def to_dds(im, template_dds):
    """DDS with the stock slot's own 128-byte header (size, fourcc, mip count, flags) and our blocks."""
    h, w = struct.unpack_from('<II', template_dds, 12); fourcc = template_dds[84:88].decode()
    mips = max(1, struct.unpack_from('<I', template_dds, 28)[0])
    if im.size != (w, h): im = resize(im, w, h)
    body = b''; lv = im
    for i in range(mips):
        lw, lh = max(1, w >> i), max(1, h >> i)
        if lv.size != (lw, lh): lv = resize(im, lw, lh)
        body += encode_level(lv, fourcc)
    dds = template_dds[:128] + body
    if len(dds) != len(template_dds): raise ValueError(f'built {len(dds)} bytes, stock slot is {len(template_dds)}')
    return dds

def decode(dds):
    im = Image.open(io.BytesIO(dds)); im.load(); return im.convert('RGBA')

# ---- previews -----------------------------------------------------------------------------------------------------
def sheet(items, path, cell=150, cols=6, bg=(70, 70, 70, 255)):
    rows = -(-len(items) // cols)
    s = Image.new('RGBA', (cols * cell, rows * (cell + 22)), bg); d = ImageDraw.Draw(s); f = font(13, 'SemiBold')
    for i, (label, im) in enumerate(items):
        x, y = (i % cols) * cell, (i // cols) * (cell + 22)
        t = im.copy(); t.thumbnail((cell - 8, cell - 8)); s.alpha_composite(t, (x + (cell - t.width) // 2, y + 4))
        d.text((x + 4, y + cell + 2), label[:24], font=f, fill=(255, 230, 120, 255))
    s.save(path)

def main():
    ap = argparse.ArgumentParser()
    # the originals come from the mod drop the copy was made from (as the front-end art does), which no install changes
    ap.add_argument('--archive', default=DIV.usrdir('modDrop', 'qkl_interface.ast')); ap.add_argument('--logos', default=DIV.roster_dir(*DIV.files['conferenceLogos'].split('/')))
    ap.add_argument('--bowl-csv', default=DIV.roster_dir('control', 'template', 'BOWL.csv')); ap.add_argument('--out', default=DIV.build_dir('conference'))
    ap.add_argument('--shared', choices=['combined', 'larger'], default='combined')
    a = ap.parse_args()
    out = a.out
    for sub in ('payload/conflogos', 'payload/bowllogos', 'preview', 'check', 'alt'): os.makedirs(os.path.join(out, sub), exist_ok=True)

    confs = slot_rows()
    # which bowl logo id each conference's title game uses (BOWL.BLGO of the week-16 rows, by tie-in conference)
    title_blgo = {}
    for r in csv.DictReader(open(a.bowl_csv, encoding='utf-8')):
        if r['SEWN'] == '16' and r['BCI1'] == r['BCI2']: title_blgo[int(r['BCI1'])] = int(r['BLGO'])

    # the larger conference of each shared slot: the slot's "largerLogo" in division.json (else its first conference)
    larger = {r['logos']: r['larger'] for r in confs}
    def art(row, mode):
        if row['logos'] == '@independents': return None
        keys = row['logos'].split('+')
        if len(keys) > 1 and mode == 'larger': keys = larger[row['logos']]
        return [load_logo(a.logos, k) for k in keys]

    cbuf, crec = archive_entry(a.archive, CONFLOGOS); bbuf, brec = archive_entry(a.archive, BOWLLOGOS)
    cbig, bbig = Bigfile(cbuf), Bigfile(bbuf)
    manifest = {
        'format': 'zlib-dds', 'tool': 'tools/conference/build.py', 'shared': a.shared,
        'source_archive': os.path.basename(a.archive),
        'targets': [], 'notes': [],
    }
    previews_new, previews_old, alt_items = [], [], []
    for which, big, entry, prefix, raw in (('conflogos', cbig, CONFLOGOS, CONF_PREFIX, cbuf), ('bowllogos', bbig, BOWLLOGOS, BOWL_PREFIX, bbuf)):
        tgt = {'name': which, 'archive': 'PS3_GAME/USRDIR/qkl_interface.ast', 'entry': f'{entry:016x}',
               'also_in': 'PS3_GAME/USRDIR/qkl_fe2ig.ast (same entry hash, byte-identical original)',
               'original_sha256': sha256(raw), 'original_bytes': len(raw),
               'layout': {'offset_width': big.ow, 'offset_shift': big.shift, 'csize_width': big.cw, 'delta_width': big.uw},
               'slots': []}
        for row in confs:
            cg = int(row['cgid'])
            if which == 'conflogos': sid = cg
            else:
                if cg not in title_blgo: continue
                sid = title_blgo[cg]
            h = (prefix << 32) | sid
            try: old = big.by_hash(h)
            except KeyError: print(f'{which}: no slot {sid} for CGID {cg}; skipped'); continue
            tmpl = big.dds(old)
            def make(mode):
                ims = art(row, mode)
                if which == 'conflogos':
                    img = independents_mark(256, 256) if ims is None else compose(ims, 244, 244)
                else:
                    img = title_badge(ims, row['title_label'])
                return img
            img = make(a.shared)
            dds = to_dds(img, tmpl); z = zlib.compress(dds, 9)
            fn = f'payload/{which}/{sid}.zdds'
            open(os.path.join(out, fn), 'wb').write(z)
            tgt['slots'].append({'id': sid, 'inner_hash': f'{h:016x}', 'cgid': cg, 'conference': row['conference'],
                                 'file': fn, 'bytes': len(z), 'sha256': sha256(z), 'usize': len(dds), 'dds_sha256': sha256(dds),
                                 'original_dds_sha256': sha256(tmpl)})
            big.put(h, z, len(dds))
            label = f'{which[:4]} {sid} {row["conference"]}'
            previews_new.append((label, decode(dds))); previews_old.append((f'stock {which[:4]} {sid}', decode(tmpl)))
            decode(dds).save(os.path.join(out, 'preview', f'{which}-{sid}.png'))
            if '+' in row['logos']:
                other = 'larger' if a.shared == 'combined' else 'combined'
                img2 = make(other); dds2 = to_dds(img2, tmpl); z2 = zlib.compress(dds2, 9)
                open(os.path.join(out, 'alt', f'{which}-{sid}-{other}.zdds'), 'wb').write(z2)
                decode(dds2).save(os.path.join(out, 'alt', f'{which}-{sid}-{other}.png'))
                alt_items.append((f'{which[:4]} {sid} {a.shared}', decode(dds))); alt_items.append((f'{which[:4]} {sid} {other}', decode(dds2)))
                tgt['slots'][-1]['alternative'] = {'mode': other, 'file': f'alt/{which}-{sid}-{other}.zdds', 'bytes': len(z2), 'sha256': sha256(z2), 'usize': len(dds2)}
        # read every slot back from the rebuilt bigfile: new ones must match, untouched ones must be unchanged
        back = Bigfile(bytes(big.buf)); orig = Bigfile(raw); new_ids = {int(s['inner_hash'], 16): s for s in tgt['slots']}
        for e in back.entries:
            d = back.dds(e)
            if e['hash'] in new_ids:
                assert sha256(d) == new_ids[e['hash']]['dds_sha256'], f'{which} {e["hash"]:016x} read-back'
            else:
                assert d == orig.dds(orig.by_hash(e['hash'])), f'{which} {e["hash"]:016x} changed'
        tgt['rebuilt_entry'] = {'file': f'check/{which}.{entry:016x}.bin', 'bytes': len(big.buf), 'sha256': sha256(bytes(big.buf))}
        open(os.path.join(out, tgt['rebuilt_entry']['file']), 'wb').write(bytes(big.buf))
        manifest['targets'].append(tgt)

    sheet(previews_new, os.path.join(out, 'preview', 'sheet-new-dark.png'))
    sheet(previews_new, os.path.join(out, 'preview', 'sheet-new-light.png'), bg=(236, 236, 236, 255))
    sheet([x for pair in zip(previews_old, previews_new) for x in pair], os.path.join(out, 'preview', 'before-after.png'), cols=8)
    if alt_items: sheet(alt_items, os.path.join(out, 'preview', 'shared-slot-choices.png'), cols=4)
    manifest['notes'] = [
        'Slots are found by inner hash (prefix << 32 | id), never by index. conflogos id = CGID; bowllogos id = BOWL.BLGO of the title-game row (= CGID in the ' + DIV.identity['wordShort'] + ' template).',
        'Insert like the team logos: append each stream inside the bigfile at an offset aligned to max(16, 1 << shift), repoint its record (offset >> shift, csize, usize - csize, widths from the header), then write the grown bigfile at the end of the archive and repoint the archive record.',
        'check/*.bin are the whole rebuilt entries from this archive, for a hand test only; they contain stock EA art and must not be shipped.',
    ]
    json.dump(manifest, open(os.path.join(out, 'manifest.json'), 'w'), indent=1)
    print(json.dumps({t['name']: [len(t['slots']), t['rebuilt_entry']['bytes']] for t in manifest['targets']}))

main()
