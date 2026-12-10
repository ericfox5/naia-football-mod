# Minimal VP6 (On2 VP6.0, as in EA "vp60" MVhd movies) intra-only encoder, plus the EA movie container writer.
#
# Every frame is a key frame. The frame uses two partitions ("separated coefficients"): the first holds only header
# decisions that are all zero (no scaling, no Huffman, no model updates), so it is a run of zero bytes and decodes the
# same whatever the probabilities; the second holds the DCT tokens, coded with the key-frame default models:
#   - DC/AC "ract" and DC "dccv" probabilities are all 128 after a key frame without updates,
#   - DC context probabilities dcct = clip(((128 * lc0 + 128) >> 8) + lc1, 1, 255) with VP6's dccv_lc table,
#   - zero runs use the default run model (vp6_def_runv_coeff_model) and the run tree (vp6_pcr_tree),
#   - big tokens use the VP56 token tree and the category extra-bit probabilities (same values as VP8).
# Tables marked FROM-BINARY were read out of the bundled ffmpeg 7.1 (tools/frontend/vp6/find_tables.py); the
# coefficient order and DC context table are confirmed by decoding test streams with that ffmpeg (calibrate.py).
# The bool (range) coder is the VP8 one (RFC 6386 section 7), which is what ffmpeg's vpx_rac decodes.
import struct
import numpy as np

# ---- tables -----------------------------------------------------------------------------------------------------
# FROM-BINARY: ff_vp56_dc_dequant / ff_vp56_ac_dequant (64 each), at 0x4943260 in ffmpeg-win-x86_64-v7.1.exe
DC_DEQUANT = [47, 47, 47, 47, 45, 43, 43, 43, 43, 43, 42, 41, 41, 40, 40, 40, 40, 35, 35, 35, 35, 33, 33, 33, 33, 32, 32, 32, 27, 27, 26, 26,
              25, 25, 24, 24, 23, 23, 19, 19, 19, 19, 18, 18, 17, 16, 16, 16, 16, 16, 15, 11, 11, 11, 10, 10, 9, 8, 7, 5, 3, 3, 2, 2]
AC_DEQUANT = [94, 92, 90, 88, 86, 82, 78, 74, 70, 66, 62, 58, 54, 53, 52, 51, 50, 49, 48, 47, 46, 45, 44, 43, 42, 40, 39, 37, 36, 35, 34, 33,
              32, 31, 30, 29, 28, 27, 26, 25, 24, 23, 22, 21, 20, 19, 18, 17, 16, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1]
# FROM-BINARY: vp6_def_runv_coeff_model[2][14] at 0x4943e40
RUNV = [[198, 197, 196, 146, 198, 204, 169, 142, 130, 136, 149, 149, 191, 249],
        [135, 201, 181, 154, 98, 117, 132, 126, 146, 169, 184, 240, 246, 254]]
# FROM-BINARY: vp6_pcr_tree at 0x4943740 ({val, prob_idx}; val <= 0 is a leaf -val)
PCR_TREE = [(8, 0), (4, 1), (2, 2), (-1, 0), (-2, 0), (2, 3), (-3, 0), (-4, 0), (8, 4), (4, 5), (2, 6), (-5, 0), (-6, 0), (2, 7), (-7, 0), (-8, 0), (0, 0)]
# FROM-BINARY: ff_vp56_pc_tree, ff_vp56_coeff_bias, ff_vp56_coeff_bit_length (0x49432e0..)
PC_TREE = [(4, 6), (2, 7), (0, 0), (-1, 0), (4, 8), (2, 9), (-2, 0), (-3, 0), (2, 10), (-4, 0), (-5, 0)]
COEFF_BIAS = [0, 1, 2, 3, 4, 5, 7, 11, 19, 35, 67]
COEFF_BIT_LENGTH = [0, 1, 2, 3, 4, 10]
# category extra-bit probabilities, most significant bit first (same numbers as VP8's dct_cat tables; found in the binary)
CAT_PROBS = [[159], [165, 145], [173, 148, 140], [176, 155, 140, 135], [180, 157, 141, 134, 130],
             [254, 254, 243, 230, 196, 177, 153, 140, 133, 130, 129]]
# vp6_dccv_lc[ctx][node] = (a, b). Not stored as data in the ffmpeg build (folded into code); values as published in
# libavcodec/vp6data.h, confirmed by calibrate.py.
DCCV_LC = [[(122, 133), (0, 1), (78, 171), (139, 117), (168, 79)],
           [(133, 51), (0, 1), (169, 71), (214, 44), (210, 38)],
           [(142, -16), (0, 1), (221, -30), (246, -3), (203, 17)]]
ZIGZAG = [0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28,
          35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63]
# vp6_def_coeff_reorder (band of each zigzag position) as published; confirmed by calibrate.py
DEF_REORDER = [0, 0, 1, 1, 1, 2, 2, 2, 2, 2, 2, 3, 3, 4, 4, 4, 5, 5, 5, 5, 6, 6, 7, 7, 7, 7, 7, 8, 8, 9, 9, 9,
               9, 9, 9, 10, 10, 11, 11, 11, 11, 11, 11, 12, 12, 12, 12, 12, 12, 13, 13, 13, 13, 13, 14, 14, 14, 14, 15, 15, 15, 15]
DEF_REORDER = (DEF_REORDER + [15] * 64)[:64]

def coeff_index_to_pos(reorder=DEF_REORDER):
    out = [0]
    for band in range(16):
        for pos in range(1, 64):
            if reorder[pos] == band: out.append(pos)
    return out

def dcct_table(lc=DCCV_LC, dccv=128):
    return [[max(1, min(255, ((dccv * lc[ctx][n][0] + 128) >> 8) + lc[ctx][n][1])) for n in range(5)] for ctx in range(3)]

def tree_paths(tree):
    """leaf value -> list of (prob_idx, bit)."""
    paths = {}
    def walk(i, path):
        val, pidx = tree[i]
        if val <= 0: paths[-val] = path; return
        walk(i + 1, path + [(pidx, 0)]); walk(i + val, path + [(pidx, 1)])
    walk(0, []); return paths

PCR_PATHS, PC_PATHS = tree_paths(PCR_TREE), tree_paths(PC_TREE)

# ---- bool encoder (RFC 6386 7.3) ----------------------------------------------------------------------------------
class BoolEncoder:
    def __init__(self):
        self.out = bytearray(); self.range = 255; self.bottom = 0; self.bit_count = 24
    def _add_one(self):
        i = len(self.out) - 1
        while i >= 0 and self.out[i] == 255: self.out[i] = 0; i -= 1
        self.out[i] += 1
    def put(self, bit, prob):
        split = 1 + (((self.range - 1) * prob) >> 8)
        if bit: self.bottom += split; self.range -= split
        else: self.range = split
        while self.range < 128:
            self.range <<= 1
            if self.bottom & (1 << 31): self._add_one()
            self.bottom = (self.bottom << 1) & 0xffffffff
            self.bit_count -= 1
            if not self.bit_count:
                self.out.append((self.bottom >> 24) & 0xff); self.bottom &= (1 << 24) - 1; self.bit_count = 8
    def flush(self):
        c, v = self.bit_count, self.bottom
        if v & (1 << (32 - c)): self._add_one()
        v = (v << (c & 7)) & 0xffffffff
        for _ in range(c >> 3): v = (v << 8) & 0xffffffff
        for _ in range(4): self.out.append((v >> 24) & 0xff); v = (v << 8) & 0xffffffff
        return bytes(self.out) + bytes(8)   # trailing zeros: the decoder may read ahead

# ---- DCT ----------------------------------------------------------------------------------------------------------
_C = np.array([[np.sqrt((1 if u == 0 else 2) / 8) * np.cos((2 * x + 1) * u * np.pi / 16) for x in range(8)] for u in range(8)])
def fdct(block):   # orthonormal 2D DCT-II; block 8x8 float
    return _C @ block @ _C.T

# ---- frame encoder ------------------------------------------------------------------------------------------------
class Params:
    """Calibrated decoder relations: coefficient c (dequantized) -> pixel contribution c * GAIN in an orthonormal
    basis; DC prediction start values per plane; whether rows are coded bottom-up."""
    GAIN = 1 / 4.0         # orthonormal DCT coefficient = dequantized coefficient / 4 (calibrate.py: 46.9 dB vs 17.8 at 1/8)
    PREV_DC = [0, 128, 128]  # chroma DC prediction starts at 128 (calibrate.py: flat grey decodes exactly only with this)
    FLIP = True            # 'vp60' streams are coded bottom-up (calibrate.py)
    INDEX_TO_POS = coeff_index_to_pos()
    DCCT = dcct_table()

def reconstruct(y, u, v, q, P=Params):
    """What a decoder should output (quantize, dequantize, inverse DCT), for checks."""
    dq_dc, dq_ac = DC_DEQUANT[q] << 2, AC_DEQUANT[q] << 2
    out = []
    for p in (y, u, v):
        h, w = p.shape; t = (p.astype(np.float64) - 128).reshape(h // 8, 8, w // 8, 8).transpose(0, 2, 1, 3)
        F = np.einsum('ux,abxy,vy->abuv', _C, t, _C) / P.GAIN
        Q = np.rint(F / dq_ac) * dq_ac; Q[:, :, 0, 0] = np.rint(F[:, :, 0, 0] / dq_dc) * dq_dc
        r = np.einsum('ux,abuv,vy->abxy', _C, Q * P.GAIN, _C)
        out.append(np.clip(np.rint(r.transpose(0, 2, 1, 3).reshape(h, w) + 128), 0, 255).astype(np.uint8))
    return out

def encode_tokens(be, coeffs, model_dc, pt):
    """coeffs: 64 quantized values in coding order (index 0 = DC delta). model_dc: dcct[pt][ctx]."""
    idx, ct = 0, 1
    m2 = model_dc
    nz = [i for i in range(64) if coeffs[i] != 0]
    while True:
        v = coeffs[idx]; forced = idx > 1 and ct == 0
        if v != 0:
            if not forced: be.put(1, m2[0])
            a = abs(v)
            if a == 1: be.put(0, m2[2]); ct = 1
            else:
                be.put(1, m2[2])
                if a <= 4:
                    be.put(0, m2[3])
                    if a == 2: be.put(0, m2[4])
                    else: be.put(1, m2[4]); be.put(a - 3, 128)   # model1[5]: dccv / ract, both 128
                else:
                    be.put(1, m2[3])
                    cat = max(i for i in range(6) if COEFF_BIAS[i + 5] <= a)
                    if a - COEFF_BIAS[cat + 5] >= (1 << (COEFF_BIT_LENGTH[cat] + 1)): raise ValueError(f'coefficient {v} too large')
                    for _, bit in PC_PATHS[cat]: be.put(bit, 128)   # model1 probs all 128
                    rest = a - COEFF_BIAS[cat + 5]; L = COEFF_BIT_LENGTH[cat]
                    for i in range(L, -1, -1): be.put((rest >> i) & 1, CAT_PROBS[cat][L - i])
                ct = 2
            be.put(1 if v < 0 else 0, 128)
            run = 1
        else:
            if forced: raise AssertionError('zero after a run')
            be.put(0, m2[0]); ct = 0
            if idx == 0: run = 1
            else:
                nxt = [i for i in nz if i > idx]
                if not nxt: be.put(0, m2[1]); break        # end of block
                be.put(1, m2[1]); run = nxt[0] - idx
                runv = RUNV[1 if idx >= 6 else 0]
                if run <= 8:
                    for pidx, bit in PCR_PATHS[run]: be.put(bit, runv[pidx])
                else:
                    for pidx, bit in PCR_PATHS[0]: be.put(bit, runv[pidx])
                    r = run - 9
                    if r > 63: raise ValueError('run too long')
                    for i in range(6): be.put((r >> i) & 1, runv[i + 8])
        idx += run
        if idx >= 64: break
        m2 = [128] * 11

def encode_frame(y, u, v, q, P=Params):
    """y: HxW uint8, u/v: H/2 x W/2 uint8 (W, H multiples of 16). Returns the VP6 key frame bytes."""
    H, W = y.shape; mbw, mbh = W // 16, H // 16
    if P.FLIP: y, u, v = y[::-1], u[::-1], v[::-1]
    dq_dc, dq_ac = DC_DEQUANT[q] << 2, AC_DEQUANT[q] << 2
    planes = [y.astype(np.float64) - 128, u.astype(np.float64) - 128, v.astype(np.float64) - 128]
    # every 8x8 block's DCT at once: dct[pl][by//8, bx//8] -> 8x8, in the dequantized coefficient domain
    def blockdct(p):
        h, w = p.shape; t = p.reshape(h // 8, 8, w // 8, 8).transpose(0, 2, 1, 3)
        return np.einsum('ux,abxy,vy->abuv', _C, t, _C) / P.GAIN
    dcts = [blockdct(p) for p in planes]
    zz = [ZIGZAG[P.INDEX_TO_POS[i]] for i in range(64)]
    zr, zc = np.array([z // 8 for z in zz]), np.array([z % 8 for z in zz])
    be = BoolEncoder()
    prev_dc = list(P.PREV_DC)
    above = [None] * (4 * mbw + 6)        # (dc, not_null) or None
    recon_dc = {}
    for mr in range(mbh):
        left = [None] * 4
        aidx = [1, 2, 1, 2, 2 * mbw + 3, 3 * mbw + 5]
        for mc in range(mbw):
            blocks = [(0, mr * 16, mc * 16), (0, mr * 16, mc * 16 + 8), (0, mr * 16 + 8, mc * 16), (0, mr * 16 + 8, mc * 16 + 8),
                      (1, mr * 8, mc * 8), (2, mr * 8, mc * 8)]
            for b, (pl, by, bx) in enumerate(blocks):
                pt = 0 if b < 4 else 1
                lb = [0, 0, 1, 1, 2, 3][b]
                F = dcts[pl][by // 8, bx // 8]
                dc_q = int(np.round(F[0, 0] / dq_dc))
                # prediction (quantized domain), exactly as vp56_add_predictors_dc for VP6
                ab, lf = above[aidx[b]], left[lb]
                cnt, s = 0, 0
                if lf is not None: s += lf[0]; cnt += 1
                if ab is not None: s += ab[0]; cnt += 1
                pred = prev_dc[pl] if cnt == 0 else (s if cnt == 1 else int(s / 2))   # C division truncates
                delta = dc_q - pred
                ctx = (lf[1] if lf else 0) + (ab[1] if ab else 0)
                coeffs = np.rint(F[zr, zc] / dq_ac).astype(int).tolist(); coeffs[0] = delta
                encode_tokens(be, coeffs, P.DCCT[ctx], pt)
                prev_dc[pl] = dc_q
                nn = 1 if delta != 0 else 0
                above[aidx[b]] = (dc_q, nn); left[lb] = (dc_q, nn)
            aidx = [a + 2 for a in aidx[:4]] + [a + 1 for a in aidx[4:]]
    coeff_part = be.flush()
    main = bytes(16)
    off = 8 + len(main)
    hdr = bytes([(q << 1) | 1, (6 << 3), off >> 8, off & 255, mbh, mbw, mbh, mbw])
    return hdr + main + coeff_part

# ---- EA container -------------------------------------------------------------------------------------------------
def chunk(tag, payload): return tag + struct.pack('<I', len(payload) + 8) + payload

def silent_scdl(nsamples, channels=2):
    nb = nsamples // 28
    ch = bytes(15 * nb); ch += bytes(len(ch) & 1)     # 15-byte EA-XA blocks, zero = silence; even length like EA's
    body = struct.pack('>I', nsamples)
    for c in range(channels): body += struct.pack('>I', c * len(ch))
    return body + ch * channels

def ea_movie(frames, fps, width, height, schl_template, total_samples, samples_per_chunk=8820):
    """frames: list of VP6 key-frame bytes. schl_template: the original SCHl payload; its 0x85 (sample count) field
    is rewritten. Audio is silence, front-loaded like the original (one SCDl after each of the first frames)."""
    sch = bytearray(schl_template)
    i = sch.find(b'\x85\x03')
    if i < 0: raise ValueError('SCHl has no 3-byte sample count field')
    sch[i + 2:i + 5] = total_samples.to_bytes(3, 'big')
    n_audio = -(-total_samples // samples_per_chunk)
    audio = [silent_scdl(min(samples_per_chunk, total_samples - k * samples_per_chunk)) for k in range(n_audio)]
    largest = max(len(f) for f in frames)
    mvhd = b'vp60' + struct.pack('<HHIIII', width, height, len(frames), largest, fps, 1)
    out = [chunk(b'MVhd', mvhd), chunk(b'SCHl', bytes(sch)), chunk(b'MV0K', frames[0]), chunk(b'SCCl', struct.pack('>I', n_audio))]
    k = 1
    for a in audio:
        if k < len(frames): out.append(chunk(b'MV0K', frames[k])); k += 1
        out.append(chunk(b'SCDl', a))
    out.append(chunk(b'SCEl', b''))
    for f in frames[k:]: out.append(chunk(b'MV0K', f))
    return b''.join(out)
