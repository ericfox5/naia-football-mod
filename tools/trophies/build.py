# Trophy and award art and names of the division (awards.json): the national championship trophy and the individual
# awards (Heisman -> Harlon Hill / Gagliardi, and so on).
#
# usage (from anywhere; the game archive is only read; every path has a default from the division config):
#   python -I build.py [--division d3] [--archive <base qkl_interface.ast>] [--out <build folder>] [--as d2|d3|fcs]
#
# Pictures: the TROPHYLOGOS "swappables" bigfile (entry a7a9189669e336e8 in qkl_interface.ast; 128 slots of 256x256
# DXT3, inner hash 0x6f2de434 << 32 | id, id = TRPY.TIID). Names: TRPY.TNME / TRDS by TSAN and YRAW.PAWN by POAT in the
# standard-data DB, which the installer edits (the game reads that DB live; dynasties do not copy it).
#
# Writes to --out:
#   payload/trophylogos/<id>.zdds   zlib-compressed DDS per slot (the installer payload)
#   manifest.json                    { format: zlib-dds, targets: [ front-end style target ], names: { trpy, yraw } }
#   preview/*.png                    every new slot, a contact sheet and before/after
#   check/<entry>.bin                the whole rebuilt bigfile (hand test only; holds stock EA art, never shipped)
import argparse, io, json, os, struct, sys, zlib
from PIL import Image, ImageDraw
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE); sys.path.insert(0, os.path.join(HERE, '..', 'conference')); sys.path.insert(0, os.path.join(HERE, '..', 'division'))
import art
from bgfa import Bigfile, archive_entry, sha256
from division import load_division, strip_division_arg
DIV = load_division(); strip_division_arg()

TROPHYLOGOS, PREFIX = 0xa7a9189669e336e8, 0x6f2de434
# 14Forever's playoff bracket draws its championship trophy from the TEAM-LOGO bigfile (094ba24caa97c28d in
# qkl_interface, inner prefix 0x954ed745), slot 851, not from TROPHYLOGOS (seen in RPCS3 2026-12-05: TROPHYLOGOS 61
# changed the trophy room, the bracket kept the CFP trophy). That slot is a 1x1 placeholder in the pre-14Forever base, so
# its template comes from the division's engine copy (gameCopy); every engine copy holds the same CFP texture there.
BRACKET_ENTRY, BRACKET_PREFIX, BRACKET_ID = 0x094ba24caa97c28d, 0x954ed745, 851
CFP_BRACKET_SHA = '1145921b4d2ff80390978597daa22a4780d6a0d59b1852c3d1f254b0a72d2f24'
LIMITS = {'name': 32, 'desc': 254, 'short': 11}     # TRPY.TNME 33 bytes, TRDS 255, YRAW.PAWN 11 (stock fills all 11)
J = json.load(open(os.path.join(HERE, 'awards.json'), encoding='utf-8'))
# --as fcs: build another division's names and art from this config's paths (the FCS mod has no division config here;
# give --archive <FCS qkl_interface.ast> --out <folder> with it)
AS = None
if '--as' in sys.argv: k = sys.argv.index('--as'); AS = sys.argv[k + 1]; del sys.argv[k:k + 2]
DIVKEY = AS or {'D2': 'd2', 'D3': 'd3', 'FCS': 'fcs'}[DIV.identity['wordShort']]
WORD = J['divisions'][DIVKEY]
LONG = {'D2': 'Division II', 'D3': 'Division III', 'FCS': 'Division I'}[WORD['X']]   # the panel line of the NCAA trophy

def sub(v): return v.replace('{X}', WORD['X']).replace('{W}', WORD['W']) if isinstance(v, str) else v
def spec(a):
    s = a.get(DIVKEY) or a.get('all')
    return None if s is None else {k: ({kk: sub(vv) for kk, vv in v.items()} if isinstance(v, dict) else sub(v)) for k, v in s.items()}

def icons_dir():
    d = J['iconDir'].replace('${HOME}', os.path.expanduser('~'))
    return os.environ.get('TROPHY_ICONS') or d

def picture(s):
    a = s['art']
    if a.get('keep'): return None
    if a.get('ncaa'): return art.fit256(art.ncaa_trophy(WORD['X'], LONG))
    f = os.path.join(icons_dir(), a['icon'])
    if not os.path.exists(f): raise SystemExit(f'award icon {f} not found (set TROPHY_ICONS to the College-Football-Award-Icons-24 folder)')
    return art.fit256(art.award(f, a.get('plaque'), gold=a.get('gold', False), box=a.get('box'), etch_box=a.get('etch'), etch_text=a.get('etchText')))

def encode(im, tmpl):
    """DDS with the stock slot's own 128-byte header and our blocks (as tools/conference to_dds; every level re-encoded)."""
    h, w = struct.unpack_from('<II', tmpl, 12); fourcc = tmpl[84:88].decode(); mips = max(1, struct.unpack_from('<I', tmpl, 28)[0])
    body = b''
    for i in range(mips):
        lv = im if (i == 0 and im.size == (w, h)) else im.resize((max(1, w >> i), max(1, h >> i)), Image.LANCZOS)
        b = io.BytesIO(); lv.save(b, 'DDS', pixel_format=fourcc); d = b.getvalue()
        if d[84:88] != fourcc.encode(): raise ValueError('Pillow wrote an unexpected DDS')
        body += d[128:]
    dds = tmpl[:128] + body
    if len(dds) != len(tmpl): raise ValueError(f'built {len(dds)} bytes, stock slot is {len(tmpl)}')
    return dds

def decode(dds):
    im = Image.open(io.BytesIO(dds)); im.load(); return im.convert('RGBA')

def sheet(items, path, cell=200, cols=6, bg=(48, 48, 52, 255)):
    rows = -(-len(items) // cols)
    s = Image.new('RGBA', (cols * cell, rows * (cell + 34)), bg); d = ImageDraw.Draw(s)
    for i, (label, im) in enumerate(items):
        x, y = (i % cols) * cell, (i // cols) * (cell + 34)
        t = im.copy(); t.thumbnail((cell - 8, cell - 8)); s.alpha_composite(t, (x + (cell - t.width) // 2, y + 4))
        for k, line in enumerate([label[:30], label[30:60]]): d.text((x + 4, y + cell + 2 + 13 * k), line, fill=(255, 230, 120, 255))
    s.save(path)

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--archive', default=DIV.usrdir('modDrop', 'qkl_interface.ast')); ap.add_argument('--out', default=DIV.build_dir('trophies'))
    ap.add_argument('--game-archive', default=DIV.usrdir('gameCopy', 'qkl_interface.ast'), help="the engine copy's qkl_interface.ast (read only), for the bracket trophy slot")
    a = ap.parse_args(); out = a.out
    for d in ('payload/trophylogos', 'payload/bracket', 'preview', 'check'): os.makedirs(os.path.join(out, d), exist_ok=True)
    raw, _ = archive_entry(a.archive, TROPHYLOGOS); big = Bigfile(raw); orig = Bigfile(raw)

    slots, trpy, yraw, new_items, pairs, seen = [], [], [], [], [], {}
    for aw in J['awards']:
        s = spec(aw)
        if s is None: continue
        for k, lim in LIMITS.items():
            if k in s and len(s[k]) > lim: raise SystemExit(f'{aw["tsan"]}: {k} "{s[k]}" is {len(s[k])} characters, the game field holds {lim}')
            if k in s and any(ord(c) > 255 for c in s[k]): raise SystemExit(f'{aw["tsan"]}: {k} has a character outside Latin-1')
        trpy.append({'tsan': aw['tsan'], 'tnme': s['name'], 'trds': s['desc']})
        if aw.get('yraw') is not None and s.get('short'): yraw.append({'poat': aw['yraw'], 'pawn': s['short']})
        im = picture(s)
        if im is None: continue
        tid = aw['tiid']
        if tid in seen: raise SystemExit(f'picture {tid} given to both {seen[tid]} and {aw["tsan"]}')
        seen[tid] = aw['tsan']
        h = (PREFIX << 32) | tid
        tmpl = big.dds(big.by_hash(h))
        dds = encode(im, tmpl); z = zlib.compress(dds, 9)
        fn = f'payload/trophylogos/{tid}.zdds'; open(os.path.join(out, fn), 'wb').write(z)
        big.put(h, z, len(dds))
        label = f'{tid} {s["name"]}'
        slots.append({'innerHash': f'{h:016x}', 'label': label, 'file': fn, 'sha256': sha256(z), 'bytes': len(z), 'usize': len(dds),
                      'ddsSha256': sha256(dds), 'originalDdsSha256': sha256(tmpl), **({'provisional': True} if s['art'].get('provisional') else {})})
        back = decode(dds); back.save(os.path.join(out, 'preview', f'trophy-{tid}.png'))
        new_items.append((label + (' *' if s['art'].get('provisional') else ''), back)); pairs += [(f'stock {tid}', decode(tmpl)), (label, back)]

    # read every slot back: new ones must match, the rest must be untouched
    rb = Bigfile(bytes(big.buf)); want = {int(x['innerHash'], 16): x for x in slots}
    for e in rb.entries:
        d = rb.dds(e)
        if e['hash'] in want: assert sha256(d) == want[e['hash']]['ddsSha256'], f'{e["hash"]:016x} read-back'
        else: assert d == orig.dds(orig.by_hash(e['hash'])), f'{e["hash"]:016x} changed'
    chk = f'check/trophylogos.{TROPHYLOGOS:016x}.bin'; open(os.path.join(out, chk), 'wb').write(bytes(big.buf))

    targets = [{'name': 'trophylogos', 'archive': 'qkl_interface.ast', 'entry': f'{TROPHYLOGOS:016x}', 'replaces': [sha256(raw)],
                'original_bytes': len(raw), 'rebuilt_entry': {'file': chk, 'bytes': len(big.buf), 'sha256': sha256(bytes(big.buf))}, 'slots': slots}]

    # the bracket trophy: the same drawn trophy into team-logo slot 851
    bracket_note = 'bracket trophy: not built (no engine copy archive)'
    if os.path.exists(a.game_archive):
        lraw, _ = archive_entry(a.game_archive, BRACKET_ENTRY); logos = Bigfile(lraw); lorig = Bigfile(lraw)
        h = (BRACKET_PREFIX << 32) | BRACKET_ID; tmpl = logos.dds(logos.by_hash(h))
        w, hh = struct.unpack_from('<II', tmpl, 12)
        if (w, hh) != (256, 256): raise SystemExit(f'bracket slot {BRACKET_ID} in {a.game_archive} is {w}x{hh}, not the 256x256 trophy (is this an engine copy?)')
        nat = [aw for aw in J['awards'] if aw['tiid'] == 61][0]
        dds = encode(picture(spec(nat)), tmpl); z = zlib.compress(dds, 9)
        fn = f'payload/bracket/{BRACKET_ID}.zdds'; open(os.path.join(out, fn), 'wb').write(z)
        logos.put(h, z, len(dds))
        rb = Bigfile(bytes(logos.buf))
        for e in rb.entries:
            if e['hash'] == h: assert sha256(rb.dds(e)) == sha256(dds), 'bracket read-back'
            else: assert rb.dds(e) == lorig.dds(lorig.by_hash(e['hash'])), f'logo {e["hash"]:016x} changed'
        cur = sha256(tmpl)
        targets.append({'name': 'bracket', 'archive': 'qkl_interface.ast', 'entry': f'{BRACKET_ENTRY:016x}', 'replaces': [sha256(lraw)],
                        'slots': [{'innerHash': f'{h:016x}', 'label': f'{BRACKET_ID} playoff bracket trophy', 'file': fn, 'sha256': sha256(z), 'bytes': len(z),
                                   'usize': len(dds), 'ddsSha256': sha256(dds), 'originalDdsSha256': CFP_BRACKET_SHA,
                                   **({'acceptDds': [cur]} if cur not in (CFP_BRACKET_SHA, sha256(dds)) else {})}]})
        bracket_note = f'bracket trophy: slot {BRACKET_ID} of {os.path.basename(os.path.dirname(os.path.dirname(os.path.dirname(a.game_archive))))} ({"CFP" if cur == CFP_BRACKET_SHA else "not the CFP texture: " + cur[:12]})'
    print(bracket_note)

    manifest = {
        'format': 'zlib-dds', 'tool': 'tools/trophies/build.py', 'division': DIVKEY, 'source_archive': os.path.basename(a.archive),
        'targets': targets,
        'names': {'trpy': trpy, 'yraw': yraw},
        'notes': ['Pictures are found by inner hash (0x6f2de434 << 32 | TRPY.TIID), never by index; names by TRPY.TSAN and YRAW.POAT.',
                  'Award art: Eric Fox\'s award icon set, plates re-engraved; the championship trophy is drawn by art.py. check/*.bin holds stock EA art and is never shipped.'],
    }
    json.dump(manifest, open(os.path.join(out, 'manifest.json'), 'w', encoding='utf-8'), indent=1)
    sheet(new_items, os.path.join(out, 'preview', 'sheet.png'))
    sheet(pairs, os.path.join(out, 'preview', 'before-after.png'), cols=8, cell=160)
    print(json.dumps({'division': DIVKEY, 'slots': len(slots), 'names': len(trpy), 'short': len(yraw), 'entry_bytes': [len(raw), len(big.buf)]}))

main()
