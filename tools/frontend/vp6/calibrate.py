# Encodes test pictures with vp6enc under a few decoder assumptions, decodes each with the bundled ffmpeg (EA
# demuxer + vp6 decoder) and prints the PSNR, to confirm the tables and conventions the encoder relies on.
# usage: python -I calibrate.py <ffmpeg.exe> <work dir> <original movie .bin (for the SCHl template)>
import sys, os, struct, subprocess, itertools
import numpy as np
from PIL import Image, ImageDraw, ImageFont
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import vp6enc as V

ff, work, orig = sys.argv[1:4]
os.makedirs(work, exist_ok=True)
W, H = 640, 480

def schl_of(path):
    b = open(path, 'rb').read(); p = 0
    while p < len(b):
        t = b[p:p + 4]; n = struct.unpack_from('<I', b, p + 4)[0]
        if t == b'SCHl': return b[p + 8:p + n]
        p += n

def test_image():
    im = Image.new('RGB', (W, H)); px = np.zeros((H, W, 3), np.uint8)
    yy, xx = np.mgrid[0:H, 0:W]
    px[..., 0] = (xx * 255 // W); px[..., 1] = (yy * 255 // H); px[..., 2] = 90
    im = Image.fromarray(px); d = ImageDraw.Draw(im)
    d.rectangle((40, 40, 200, 160), fill=(240, 30, 30)); d.ellipse((400, 260, 600, 440), fill=(20, 200, 60))
    d.text((60, 300), 'VP6 TEST 123', font=ImageFont.truetype(r'C:\Windows\Fonts\bahnschrift.ttf', 56), fill=(255, 255, 255))
    return im

def to_yuv(im):
    a = np.asarray(im.convert('RGB')).astype(np.float64); r, g, b = a[..., 0], a[..., 1], a[..., 2]
    y = 16 + (65.481 * r + 128.553 * g + 24.966 * b) / 255
    u = 128 + (-37.797 * r - 74.203 * g + 112.0 * b) / 255
    v = 128 + (112.0 * r - 93.786 * g - 18.214 * b) / 255
    sub = lambda c: c.reshape(H // 2, 2, W // 2, 2).mean(axis=(1, 3))
    return [np.clip(np.rint(c), 0, 255).astype(np.uint8) for c in (y, sub(u), sub(v))]

def decode(path, n):
    r = subprocess.run([ff, '-v', 'error', '-i', path, '-map', '0:v', '-f', 'rawvideo', '-pix_fmt', 'yuv420p', '-'], capture_output=True)
    raw = r.stdout; fs = W * H * 3 // 2; frames = []
    for k in range(len(raw) // fs):
        f = np.frombuffer(raw, np.uint8, fs, k * fs)
        frames.append((f[:W * H].reshape(H, W), f[W * H:W * H * 5 // 4].reshape(H // 2, W // 2), f[W * H * 5 // 4:].reshape(H // 2, W // 2)))
    return frames, r.stderr.decode(errors='replace')[-400:]

def psnr(a, b):
    m = np.mean((a.astype(float) - b.astype(float)) ** 2); return 99 if m == 0 else 10 * np.log10(255 ** 2 / m)

schl = schl_of(orig)
src = to_yuv(test_image())
flat = [np.full((H, W), 128, np.uint8), np.full((H // 2, W // 2), 128, np.uint8), np.full((H // 2, W // 2), 128, np.uint8)]
results = []
for flip, prev, gain in itertools.product([True, False], [[0, 128, 128], [0, 0, 0]], [1 / 8, 1 / 4, 1 / 16]):
    class P(V.Params): pass
    P.FLIP, P.PREV_DC, P.GAIN = flip, prev, gain
    frames = [V.encode_frame(*src, q=50, P=P), V.encode_frame(*flat, q=50, P=P)]
    mov = V.ea_movie(frames, 30, W, H, schl, total_samples=44100 * len(frames) // 30 + 8820)
    p = os.path.join(work, f'cal_{int(flip)}_{prev[1]}_{int(1 / gain)}.ea'); open(p, 'wb').write(mov)
    dec, err = decode(p, 2)
    if len(dec) < 2: results.append((flip, prev, gain, 'decoded', len(dec), err)); print(results[-1]); continue
    ps = [psnr(dec[0][i], src[i]) for i in range(3)] + [psnr(dec[1][i], flat[i]) for i in range(3)]
    results.append((flip, prev, gain, [round(x, 1) for x in ps], len(frames[0])))
    print(results[-1], flush=True)
