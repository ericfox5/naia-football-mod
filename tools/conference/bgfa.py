# BGFA 1.05 reader/writer for the "swappables" bigfiles (conflogos, bowllogos), read-only on game files.
#
# Header (little endian): "BGFA1.05", u32 @8 (count + 1 in every file seen), u32 count @12, u32 TOC offset @16,
# u32 TOC size @24, widths @32..39, u32 prefix words @40, u32 name width @44.
#   byte 33 = flags width - 1, byte 34 = hash width, byte 35 = offset width,
#   byte 36 = csize width, byte 37 = (usize - csize) width, byte 38 = offset shift (stored offset = real offset >> shift).
# Record: flags, hash, offset >> shift, csize, usize - csize, name.
# conflogos: offset 2 bytes, shift 3 (8-byte units), csize 2, delta 2. bowllogos: offset 3, shift 3, csize 2, delta 3.
# The team logo bigfile in the FCS/D3 archives has 4/4/4 and shift 0, so tools that ignore byte 38 and assume
# csize width == delta width (bridge swap/logos.ts, installer bgfa.ts) happen to work there but not here.
import struct, zlib, hashlib

def sha256(b): return hashlib.sha256(b).hexdigest()

class Bigfile:
    def __init__(self, buf):
        buf = bytes(buf)
        if buf[:8] != b'BGFA1.05': raise ValueError('not a BGFA 1.05 container')
        self.buf = bytearray(buf)
        self.count, self.toc_off = struct.unpack_from('<I', buf, 12)[0], struct.unpack_from('<I', buf, 16)[0]
        self.toc_size = struct.unpack_from('<I', buf, 24)[0]
        w = buf[32:40]
        self.fw, self.hw, self.ow = w[1] + 1, w[2], w[3]
        self.cw, self.uw, self.shift = w[4], w[5], w[6]
        self.pw, self.nw = struct.unpack_from('<II', buf, 40)
        self.rec = self.fw + self.hw + self.ow + self.cw + self.uw + self.nw
        if self.pw * 4 + self.count * self.rec != self.toc_size: raise ValueError('TOC size does not match the widths')
        self.entries = [self._read(k) for k in range(self.count)]

    def rec_off(self, k): return self.toc_off + self.pw * 4 + k * self.rec

    def _read(self, k):
        p = self.rec_off(k) + self.fw
        num = lambda q, n: int.from_bytes(self.buf[q:q + n], 'little')
        h = num(p, self.hw); p += self.hw
        off = num(p, self.ow) << self.shift; p += self.ow
        cs = num(p, self.cw); p += self.cw
        us = cs + num(p, self.uw)
        return {'index': k, 'hash': h, 'off': off, 'csize': cs, 'usize': us}

    def by_hash(self, h):
        for e in self.entries:
            if e['hash'] == h: return e
        raise KeyError(f'no entry {h:016x}')

    def raw(self, e): return bytes(self.buf[e['off']:e['off'] + e['csize']])

    def dds(self, e):
        r = self.raw(e)
        return zlib.decompress(r) if r[:1] == b'\x78' else r

    def put(self, h, stream, usize):
        """Appends a zlib stream at the end (aligned to 1 << shift, at least 16) and repoints the record of entry h."""
        e = self.by_hash(h)
        align = max(16, 1 << self.shift)
        at = -(-len(self.buf) // align) * align
        fields = [(self.ow, at >> self.shift, 'offset'), (self.cw, len(stream), 'csize'), (self.uw, usize - len(stream), 'usize - csize')]
        for n, v, what in fields:
            if v < 0 or v >= 1 << (8 * n): raise ValueError(f'{h:016x}: {what} {v} does not fit {n} bytes')
        self.buf += bytes(at - len(self.buf)) + stream
        p = self.rec_off(e['index']) + self.fw + self.hw
        for n, v, _ in fields:
            self.buf[p:p + n] = v.to_bytes(n, 'little'); p += n
        self.entries[e['index']] = self._read(e['index'])
        return at

def archive_entry(path, h):
    """(bytes, record) of entry h of a qkl_*.ast archive (outer TOC uses the same layout)."""
    with open(path, 'rb') as f:
        head = f.read(64)
        toc_off, toc_size = struct.unpack_from('<I', head, 16)[0], struct.unpack_from('<I', head, 24)[0]
        f.seek(0); hdr = f.read(toc_off + toc_size)
        outer = Bigfile(hdr + b'')  # the TOC parse only needs the header + TOC
        e = outer.by_hash(h)
        if e['csize'] != e['usize']: raise ValueError(f'{path}: entry {h:016x} is stored compressed')
        f.seek(e['off']); return f.read(e['csize']), e
