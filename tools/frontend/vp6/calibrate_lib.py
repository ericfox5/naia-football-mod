# Small helpers shared by the VP6 checks: SCHl template, ffmpeg decode to YUV planes, PSNR.
import struct, subprocess
import numpy as np

def schl_of(path):
    b = open(path, 'rb').read(); p = 0
    while p < len(b):
        t = b[p:p + 4]; n = struct.unpack_from('<I', b, p + 4)[0]
        if t == b'SCHl': return b[p + 8:p + n]
        p += n
    raise ValueError('no SCHl')

def decode(ff, path, W, H):
    r = subprocess.run([ff, '-v', 'error', '-i', path, '-map', '0:v', '-f', 'rawvideo', '-pix_fmt', 'yuv420p', '-'], capture_output=True)
    raw = r.stdout; fs = W * H * 3 // 2; frames = []
    for k in range(len(raw) // fs):
        f = np.frombuffer(raw, np.uint8, fs, k * fs)
        frames.append((f[:W * H].reshape(H, W), f[W * H:W * H * 5 // 4].reshape(H // 2, W // 2), f[W * H * 5 // 4:].reshape(H // 2, W // 2)))
    return frames

def psnr(a, b):
    m = np.mean((a.astype(float) - b.astype(float)) ** 2); return 99.0 if m == 0 else float(10 * np.log10(255 ** 2 / m))
