# verify-compact.py <original.ast> <compacted.ast>: every TOC record of the original exists in the compacted archive
# with the same flags, hash, sizes and the same stored bytes (sha256 per entry). Read only.
import struct, sys, hashlib
def toc(path):
    f = open(path, 'rb'); H = f.read(64); assert H[:8] == b'BGFA1.05'
    count, toff, tsize = struct.unpack_from('<I', H, 12)[0], struct.unpack_from('<I', H, 16)[0], struct.unpack_from('<I', H, 24)[0]
    pw, nw = struct.unpack_from('<I', H, 40)[0], struct.unpack_from('<I', H, 44)[0]
    fw, hw, ow, cw, uw, sh = H[33] + 1, H[34], H[35], H[36], H[37], H[38]
    f.seek(0); pre = f.read(toff + tsize); rl = fw + hw + ow + cw + uw + nw; recs = []
    for k in range(count):
        p = toff + pw * 4 + k * rl; q = p + fw + hw
        recs.append((pre[p:p + fw + hw], int.from_bytes(pre[q:q + ow], 'little') << sh, int.from_bytes(pre[q + ow:q + ow + cw], 'little'), pre[q + ow + cw:p + rl]))
    return f, recs, toff + tsize
def digest(f, off, n):
    h = hashlib.sha256(); f.seek(off)
    while n: b = f.read(min(n, 1 << 24)); assert b; h.update(b); n -= len(b)
    return h.digest()
fa, A, _ = toc(sys.argv[1]); fb, B, pre = toc(sys.argv[2]); assert len(A) == len(B), (len(A), len(B)); bad = 0; live = 0; seen = set(); end = 0
for k, (a, b) in enumerate(zip(A, B)):
    if a[0] != b[0] or a[2] != b[2] or a[3] != b[3]: bad += 1; print('record differs', k); continue
    if digest(fa, a[1], a[2]) != digest(fb, b[1], b[2]): bad += 1; print('bytes differ', k)
    if b[1] not in seen: seen.add(b[1]); live += b[2]
    end = max(end, b[1] + b[2])
import os
sa, sb = os.path.getsize(sys.argv[1]), os.path.getsize(sys.argv[2])
print(f'{len(A)} entries compared, {bad} differ; original {sa:,} B, compacted {sb:,} B (saved {sa - sb:,}); live data {live:,} B; last entry ends at {end:,}; under 4 GiB: {sb < 1 << 32}')
sys.exit(1 if bad else 0)
