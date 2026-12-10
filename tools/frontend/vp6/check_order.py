# Checks the coefficient order: encodes random noise at a fine quantizer (all 64 coefficients non-zero), decodes it
# with ffmpeg and compares with the encoder's own reconstruction (dequantize + inverse DCT). A wrong order shows as a
# large difference. usage: python -I check_order.py <ffmpeg.exe> <work dir> <original movie .bin>
import sys, os, subprocess
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import vp6enc as V
from calibrate_lib import schl_of, decode, psnr

ff, work, orig = sys.argv[1:4]
W, H = 640, 480
rng = np.random.default_rng(1)
y = np.clip(128 + rng.normal(0, 40, (H, W)), 0, 255).astype(np.uint8)
u = np.clip(128 + rng.normal(0, 20, (H // 2, W // 2)), 0, 255).astype(np.uint8)
v = np.clip(128 + rng.normal(0, 20, (H // 2, W // 2)), 0, 255).astype(np.uint8)
for q in (40, 60):
    f = V.encode_frame(y, u, v, q)
    p = os.path.join(work, f'order_q{q}.ea'); open(p, 'wb').write(V.ea_movie([f], 30, W, H, schl_of(orig), 8820))
    dec = decode(ff, p, W, H)[0]
    rec = V.reconstruct(y, u, v, q)
    print('q', q, 'bytes', len(f), 'decoded vs source', [round(psnr(dec[i], s), 1) for i, s in enumerate((y, u, v))],
          'decoded vs own reconstruction', [round(psnr(dec[i], r), 1) for i, r in enumerate(rec)])
