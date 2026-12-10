# research helper: function starts and callers in the ELF (read only)
import struct, sys
from capstone import Cs, CS_ARCH_PPC, CS_MODE_32, CS_MODE_BIG_ENDIAN
data = open(sys.argv[1], 'rb').read()
e_phoff = struct.unpack('>Q', data[0x20:0x28])[0]; n = struct.unpack('>H', data[0x38:0x3a])[0]
segs = []
for i in range(n):
    o = e_phoff + i * 56
    t, f, off, va, pa, fsz, msz, al = struct.unpack('>IIQQQQQQ', data[o:o+56])
    if t == 1 and fsz: segs.append((va, fsz, off))
va0, sz0, off0 = segs[0]; code = data[off0:off0+sz0]
def w(va): return struct.unpack('>I', code[va-va0:va-va0+4])[0]
def start(va):
    while va > va0:
        if w(va) == 0x7c0802a6: return va
        va -= 4
def callers(t):
    out = []
    for i in range(0, len(code)-4, 4):
        x = struct.unpack('>I', code[i:i+4])[0]
        if (x >> 26) == 18 and (x & 3) == 1:
            li = x & 0x3fffffc
            if li & 0x2000000: li -= 0x4000000
            if va0 + i + li == t: out.append(va0 + i)
    return out
for a in sys.argv[2:]:
    a = int(a, 16); s = start(a); print(hex(a), 'fn', hex(s), 'callers', [hex(c) for c in callers(s)])
