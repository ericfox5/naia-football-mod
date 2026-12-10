# Read-only: which archive entries are the game's "swappables" bigfiles (teamlogos, conflogos, bowllogos, ...)?
# Hashes every path variant with FNV-1a 64 and FNV-1 64 and looks them up in the TOCs of the given archives.
# usage: python -I find_swappables.py <USRDIR>
import sys, os, struct, glob

NAMES = ['teamlogos', 'conflogos', 'rivalrylogos', 'bowllogos', 'lobbycategory', 'espnbackgrounds', 'trophylogos',
         'recruitingimages', 'icons', 'loadingimages', 'mascots', 'stadiumselect', 'playerheads', 'ingamemanual',
         'advertisers', 'buttonicons']
M = 2 ** 64 - 1

def fnv1a(b):
    h = 0xcbf29ce484222325
    for c in b: h ^= c; h = (h * 0x100000001b3) & M
    return h

def fnv1(b):
    h = 0xcbf29ce484222325
    for c in b: h = (h * 0x100000001b3) & M; h ^= c
    return h

def variants(n):
    bs = ['../ncaa/art/common/swappables/', 'ion/ncaa/art/common/swappables/', 'ncaa/art/common/swappables/',
          'art/common/swappables/', 'common/swappables/', 'swappables/', '', '/ncaa/art/common/swappables/']
    out = set()
    for b in bs:
        for ext in ['', '.big', '.BIG', '.bgfa', '.ast', '/']:
            s = b + n + ext
            for v in (s, s.lower(), s.upper(), s.replace('/', '\\'), s.replace('/', '\\').upper()):
                out.add(v)
    return out

def toc(path):
    with open(path, 'rb') as f:
        head = f.read(64)
        tocoff, tocsize = struct.unpack_from('<I', head, 16)[0], struct.unpack_from('<I', head, 24)[0]
        f.seek(0); buf = f.read(tocoff + tocsize)
    count = struct.unpack_from('<I', buf, 12)[0]
    w8, w9, pw, nw = struct.unpack_from('<IIII', buf, 32)
    fw, hw, ow, cw, uw = ((w8 >> 8) & 255) + 1, (w8 >> 16) & 255, (w8 >> 24) & 255, w9 & 255, (w9 >> 8) & 255
    rec = fw + hw + ow + cw + uw + nw
    p = tocoff + pw * 4; ents = []
    for k in range(count):
        q = p + fw
        h = int.from_bytes(buf[q:q + hw], 'little'); q += hw
        off = int.from_bytes(buf[q:q + ow], 'little'); q += ow
        cs = int.from_bytes(buf[q:q + cw], 'little'); q += cw
        us = cs + int.from_bytes(buf[q:q + uw], 'little')
        ents.append((k, h, off, cs, us)); p += rec
    return ents

table = {}
for n in NAMES:
    for v in variants(n):
        for fn in (fnv1a, fnv1):
            table[fn(v.encode())] = (n, v, fn.__name__)
print('check: teamlogos hash known =', any(h == 0x094ba24caa97c28d for h in table))
for a in sorted(glob.glob(os.path.join(sys.argv[1], 'qkl_*.ast'))):
    for (k, h, off, cs, us) in toc(a):
        if h in table:
            print(os.path.basename(a), k, f'{h:016x}', off, cs, us, table[h])
