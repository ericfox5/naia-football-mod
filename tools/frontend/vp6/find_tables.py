# Read-only research: locate VP6/VP56 constant tables inside the bundled ffmpeg binary (imageio_ffmpeg), by searching
# for short byte patterns of known table rows, and dump the bytes around each hit.
# usage: python -I find_tables.py <ffmpeg.exe>
import sys, struct
b = open(sys.argv[1], 'rb').read()

def find_all(pat):
    out, i = [], b.find(pat)
    while i >= 0: out.append(i); i = b.find(pat, i + 1)
    return out

def u8(vals): return bytes(vals)
def i16(vals): return b''.join(struct.pack('<h', v) for v in vals)

probes = {
    'coeff_parse_table last row (u8)': u8([254, 254, 243, 230, 196, 177, 153, 140, 133, 130, 129]),
    'coeff_bias (u8)': u8([0, 1, 2, 3, 4, 5, 7, 11, 19, 35, 67]),
    'coeff_bias (u16)': b''.join(struct.pack('<H', v) for v in [0, 1, 2, 3, 4, 5, 7, 11, 19, 35, 67]),
    'dccv_lc (i16)': i16([122, 133, 0, 1, 78, 171]),
    'dccv_lc (i32)': b''.join(struct.pack('<i', v) for v in [122, 133, 0, 1, 78, 171]),
    'def_coeff_reorder prefix': u8([0, 0, 1, 1, 1, 2, 2, 2, 2, 2, 2, 3, 3, 4, 4, 4]),
    'runv first row': u8([198, 197, 196, 146]),
    'dc_dequant prefix': u8([47, 47, 47, 47, 45, 43, 43, 43]),
    'ac_dequant prefix': u8([94, 92, 90, 88, 86, 82, 78, 74]),
}
for name, pat in probes.items():
    hits = find_all(pat)
    print(f'{name}: {len(hits)} hits', [hex(h) for h in hits[:6]])
    for h in hits[:2]:
        a = max(0, h - 64); print('   ', b[a:h + 160].hex())
