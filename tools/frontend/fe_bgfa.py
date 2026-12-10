# BGFA 1.05 helpers for the front-end art work (read-only on game files). Same layout rules as
# tools/conference/bgfa.py and installer/src/bgfa.ts: byte 33 flags width - 1, 34 hash width, 35 offset width,
# 36 csize width, 37 (usize - csize) width, 38 offset shift; u32 prefix words @40, name width @44.
import struct, zlib, hashlib

def sha256(b): return hashlib.sha256(b).hexdigest()

def parse_toc(buf):
    if buf[:8] != b'BGFA1.05': raise ValueError('not BGFA 1.05')
    count, toc_off = struct.unpack_from('<I', buf, 12)[0], struct.unpack_from('<I', buf, 16)[0]
    w = buf[32:40]
    fw, hw, ow, cw, uw, shift = w[1] + 1, w[2], w[3], w[4], w[5], w[6]
    pw, nw = struct.unpack_from('<II', buf, 40)
    rec = fw + hw + ow + cw + uw + nw
    num = lambda q, n: int.from_bytes(buf[q:q + n], 'little')
    out = []; p = toc_off + pw * 4
    for k in range(count):
        q = p + fw
        h = num(q, hw); q += hw
        off = num(q, ow) << shift; q += ow
        cs = num(q, cw); q += cw
        us = cs + num(q, uw); q += uw
        name = bytes(buf[q:q + nw]).split(b'\0')[0].decode('latin1') if nw else ''
        out.append({'index': k, 'hash': h, 'off': off, 'csize': cs, 'usize': us, 'name': name, 'rec_off': p})
        p += rec
    return out

def archive_toc(path):
    with open(path, 'rb') as f:
        head = f.read(64)
        toc_off, toc_size = struct.unpack_from('<I', head, 16)[0], struct.unpack_from('<I', head, 24)[0]
        f.seek(0); return parse_toc(f.read(toc_off + toc_size))

def read_entry(path, h):
    for e in archive_toc(path):
        if e['hash'] == h:
            with open(path, 'rb') as f:
                f.seek(e['off']); return f.read(e['csize']), e
    raise KeyError(f'{path}: no entry {h:016x}')

def inflate(raw):
    if raw[:1] == b'\x78':
        try: return zlib.decompress(raw)
        except Exception: return raw
    return raw

def fnv1a64(s):
    h = 0xcbf29ce484222325
    for c in s.encode('latin1'): h ^= c; h = (h * 0x100000001b3) & (2 ** 64 - 1)
    return h
