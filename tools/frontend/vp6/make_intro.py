# Builds the division's placeholder boot intro (Division III by default): renders a simple title card animation, encodes it with our own
# VP6 encoder into an EA MVhd movie with silent EA-XA R3 audio, verifies it by decoding with the bundled ffmpeg, and
# writes the installer payload (replacement for qkl_stream.ast entry 77c6ebdc8111e937).
# Read-only on game files; writes only under .build/frontend/movies and .build/frontend/payload-intro.
# usage: python -I make_intro.py [--seconds 8] [--q 48] [--jobs 8]
import argparse, os, sys, json, struct, hashlib, math, subprocess
from multiprocessing import Pool
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE); sys.path.insert(0, os.path.dirname(HERE))
import vp6enc as V
from calibrate_lib import schl_of, decode, psnr
from fe_bgfa import read_entry, sha256

REPO = os.path.dirname(os.path.dirname(os.path.dirname(HERE)))
sys.path.insert(0, os.path.join(os.path.dirname(HERE), '..', 'division'))
from division import load_division, strip_division_arg, tile_rows
DIV = load_division(); strip_division_arg()
import imageio_ffmpeg
FF = imageio_ffmpeg.get_ffmpeg_exe()   # the ffmpeg that comes with the imageio-ffmpeg package (decode check only)
# the original movie is read from the base game (no install changes it); the installed copy's when there is none
STREAM = next((p for p in (DIV.usrdir('baseGame', 'qkl_stream.ast'), DIV.usrdir('gameCopy', 'qkl_stream.ast')) if os.path.exists(p)), DIV.usrdir('gameCopy', 'qkl_stream.ast'))
ENTRY = 0x77c6ebdc8111e937
CONF_ORDER = [c['logo'] for c in DIV.conferences]            # one tile per conference, in the config's order
CONF_ON_WHITE = {c['logo'] for c in DIV.conferences if c.get('logoOnWhite')}
WORD, INTRO = DIV.identity['wordLong'], DIV.identity['introFile']
BUILD = DIV.build_dir('frontend')

FONT = r'C:\Windows\Fonts\bahnschrift.ttf'
W, H, FPS, SS = 640, 480, 30, 2          # SS: supersampling for anti-aliased text

def font(size, style):
    f = ImageFont.truetype(FONT, size)
    try: f.set_variation_by_name(style)
    except Exception: pass
    return f

def key_white(im, tol=28):
    im = im.convert('RGBA'); w, h = im.size; px = im.load(); seen = bytearray(w * h)
    st = [(x, y) for x in range(w) for y in (0, h - 1)] + [(x, y) for y in range(h) for x in (0, w - 1)]
    while st:
        x, y = st.pop()
        if not (0 <= x < w and 0 <= y < h) or seen[y * w + x]: continue
        seen[y * w + x] = 1; r, g, b, a = px[x, y]
        if a and min(r, g, b) < 255 - tol: continue
        px[x, y] = (r, g, b, 0); st += [(x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)]
    return im

def logo_tiles(size):
    tiles = []
    for k in CONF_ORDER:
        im = Image.open(DIV.conference_logo(k)).convert('RGBA')
        if k in CONF_ON_WHITE or im.getchannel('A').getextrema() == (255, 255): im = key_white(im)
        bb = im.getchannel('A').point(lambda a: 255 if a > 8 else 0).getbbox(); im = im.crop(bb)
        t = Image.new('RGBA', (size, size), (0, 0, 0, 0)); d = ImageDraw.Draw(t)
        d.rounded_rectangle((0, 0, size - 1, size - 1), size // 7, fill=(246, 246, 244, 255))
        s = min((size * 0.8) / im.width, (size * 0.8) / im.height); lg = im.resize((max(1, round(im.width * s)), max(1, round(im.height * s))), Image.LANCZOS)
        t.alpha_composite(lg, ((size - lg.width) // 2, (size - lg.height) // 2)); tiles.append(t)
    return tiles

def tile_plan(n):
    """(tiles per row, tile size in px at 640x480) for n conference tiles. Two rows fit under the title; with more
    conferences than two rows of the configured width hold, the rows get wider and the tiles smaller."""
    per = DIV.frontend.get('introTilesPerRow', 7)
    if n > 2 * per: per = math.ceil(n / 2)
    return per, min(54, (600 - (per - 1) * 8) // per)

def ease(t): t = min(1, max(0, t)); return t * t * (3 - 2 * t)

def background():
    w, h = W * SS, H * SS
    yy, xx = np.mgrid[0:h, 0:w]
    r = np.sqrt(((xx - w / 2) / w) ** 2 + ((yy - h * 0.45) / h) ** 2)
    base = np.array([18, 24, 36]) * np.ones_like(r)[..., None]      # flat dark navy (a vignette bands at this bitrate)
    return Image.fromarray(np.clip(base, 0, 255).astype(np.uint8), 'RGB').convert('RGBA')

def render(i, n, bg, tiles):
    t = i / FPS; dur = n / FPS
    w, h = W * SS, H * SS
    im = bg.copy()
    title = Image.new('RGBA', (w, h), (0, 0, 0, 0)); d = ImageDraw.Draw(title)
    f1 = font(92 * SS, 'Bold Condensed'); f2 = font(118 * SS, 'Bold Condensed')
    for s, f, y in ((WORD, f1, 120), ('FOOTBALL', f2, 216)):
        sp = 6 * SS; tw = sum(d.textlength(c, font=f) for c in s) + sp * (len(s) - 1); x = w / 2 - tw / 2
        for c in s: d.text((x, y * SS), c, font=f, fill=(255, 255, 255, 255)); x += d.textlength(c, font=f) + sp
    rule = ease((t - 0.6) / 1.2)
    rw = 330 * SS * rule
    d.rectangle((w / 2 - rw / 2, 207 * SS, w / 2 + rw / 2, 213 * SS), fill=(214, 34, 30, 255))
    z = 0.94 + 0.06 * ease(t / dur)                                    # slow push in
    tz = title.resize((round(w * z), round(h * z)), Image.LANCZOS)
    im.alpha_composite(tz, (round((w - tz.width) / 2), round((h - tz.height) / 2 - 20 * SS * (1 - z))))
    # conference marks fade in one by one under the title
    ts = tiles[0].width; gap = 8 * SS; per, _ = tile_plan(len(tiles)); places = tile_rows(len(tiles), per)
    for k, tl in enumerate(tiles):
        a = ease((t - 1.6 - 0.18 * k) / 0.6)
        if a <= 0: continue
        row, col, n_in = places[k]
        x0 = w / 2 - (n_in * ts + (n_in - 1) * gap) / 2
        tt = tl.copy(); tt.putalpha(tt.getchannel('A').point(lambda v: round(v * a)))
        im.alpha_composite(tt, (round(x0 + col * (ts + gap)), round((338 + row * 62) * SS + (1 - a) * 10 * SS)))
    fade = ease(t / 0.8) * ease((dur - t) / 0.7)
    out = im.convert('RGB').resize((W, H), Image.LANCZOS)
    return Image.eval(out, lambda v: round(v * fade))

def to_yuv(im):   # BT.601 studio range, 4:2:0
    a = np.asarray(im).astype(np.float64); r, g, b = a[..., 0], a[..., 1], a[..., 2]
    y = 16 + (65.481 * r + 128.553 * g + 24.966 * b) / 255
    u = 128 + (-37.797 * r - 74.203 * g + 112.0 * b) / 255
    v = 128 + (112.0 * r - 93.786 * g - 18.214 * b) / 255
    sub = lambda c: c.reshape(H // 2, 2, W // 2, 2).mean(axis=(1, 3))
    return [np.clip(np.rint(c), 0, 255).astype(np.uint8) for c in (y, sub(u), sub(v))]

_G = {}
def _init(n):
    _G['bg'] = background(); _G['tiles'] = logo_tiles(tile_plan(len(CONF_ORDER))[1] * SS); _G['n'] = n
def _work(args):
    i, q = args
    im = render(i, _G['n'], _G['bg'], _G['tiles']); yuv = to_yuv(im)
    return i, V.encode_frame(*yuv, q=q), [p.tobytes() for p in yuv]

def main():
    ap = argparse.ArgumentParser(); ap.add_argument('--seconds', type=float, default=8.0); ap.add_argument('--q', type=int, default=DIV.frontend.get('introQuality', 48))
    ap.add_argument('--jobs', type=int, default=8); a = ap.parse_args()
    movies = os.path.join(BUILD, 'movies'); os.makedirs(movies, exist_ok=True)
    per, size = tile_plan(len(CONF_ORDER))
    if (per, size) != (DIV.frontend.get('introTilesPerRow', 7), 54): print(f'layout rule: {len(CONF_ORDER)} conference tiles: {per} per row at {size} px')
    orig, rec = read_entry(STREAM, ENTRY)
    n = round(a.seconds * FPS)
    with Pool(a.jobs, initializer=_init, initargs=(n,)) as pool:
        res = sorted(pool.map(_work, [(i, a.q) for i in range(n)]))
    frames = [r[1] for r in res]
    src = [[np.frombuffer(p, np.uint8).reshape(s) for p, s in zip(r[2], ((H, W), (H // 2, W // 2), (H // 2, W // 2)))] for r in res]
    total = round(a.seconds * 44100)
    mov = V.ea_movie(frames, FPS, W, H, schl_of_bytes(orig), total)
    path = os.path.join(movies, INTRO + '.ea'); open(path, 'wb').write(mov)
    # verify: decode with ffmpeg, compare each frame with what was encoded
    # ffmpeg's EA demuxer stops at SCEl (end of audio), as it does on the original movie (61 of 349 frames), so the
    # frame-by-frame check decodes a video-only copy (same video chunks, audio chunks left out)
    vo = os.path.join(movies, INTRO + '_videoonly.ea'); open(vo, 'wb').write(video_only(mov))
    dec = decode(FF, vo, W, H)
    dec_full = decode(FF, path, W, H)
    same_prefix = all(all(np.array_equal(dec_full[k][c], dec[k][c]) for c in range(3)) for k in range(len(dec_full)))
    ps = [min(psnr(dec[k][c], src[k][c]) for c in range(3)) for k in range(min(len(dec), n))]
    probe = subprocess.run([FF, '-hide_banner', '-i', path], capture_output=True, text=True).stderr
    aud = subprocess.run([FF, '-v', 'error', '-i', path, '-map', '0:a', '-f', 's16le', '-'], capture_output=True).stdout
    audio = np.frombuffer(aud, np.int16)
    # frame strip: every second (decoded output)
    picks = list(range(0, n, FPS)) + [n - 12]
    th = [Image.fromarray(yuv_to_rgb(*dec[k])).resize((320, 240)) for k in picks if k < len(dec)]
    strip = Image.new('RGB', (320 * min(5, len(th)), 240 * math.ceil(len(th) / 5)))
    for j, im in enumerate(th): strip.paste(im, ((j % 5) * 320, (j // 5) * 240))
    strip.save(os.path.join(movies, INTRO + '_strip.png'))
    Image.fromarray(yuv_to_rgb(*dec[150])).save(os.path.join(movies, INTRO + '_frame150.png'))
    report = {'frames': n, 'decoded_frames_video_only_copy': len(dec), 'decoded_frames_full_file_before_SCEl': len(dec_full),
              'full_file_frames_identical': same_prefix, 'original_largest_frame': struct.unpack_from('<I', orig, 20)[0], 'psnr_min_db': round(min(ps), 2), 'psnr_mean_db': round(float(np.mean(ps)), 2),
              'largest_frame': max(len(f) for f in frames), 'file_bytes': len(mov), 'q': a.q,
              'audio_samples_decoded': int(len(audio) // 2), 'audio_max_abs': int(np.abs(audio).max()) if len(audio) else None,
              'ffmpeg_probe': [l.strip() for l in probe.splitlines() if 'Stream' in l or 'Duration' in l]}
    json.dump(report, open(os.path.join(movies, INTRO + '_report.json'), 'w'), indent=1)
    print(json.dumps(report, indent=1))
    # payload
    pay = os.path.join(BUILD, 'payload-intro'); os.makedirs(pay, exist_ok=True)
    open(os.path.join(pay, '77c6ebdc8111e937.ea'), 'wb').write(mov)
    man = {'format': 'archive-entry', 'tool': 'tools/frontend/vp6/make_intro.py',
           'entries': [{'archive': 'qkl_stream.ast', 'hash': f'{ENTRY:016x}', 'entryIndex': rec['index'], 'replaces': [sha256(orig)],
                        'originalBytes': len(orig), 'file': '77c6ebdc8111e937.ea', 'sha256': sha256(mov), 'bytes': len(mov),
                        'note': f'boot intro movie: placeholder {DIV.identity["wordSentence"]} title card, {n} frames VP6 640x480 30 fps, silent EA-XA R3 audio; '
                                f'{"larger than the original: appended to the end of the archive and the TOC record repointed" if len(mov) > len(orig) else "fits the original slot"}'}]}
    json.dump(man, open(os.path.join(pay, 'manifest.json'), 'w'), indent=1)

def video_only(b):
    out, p = bytearray(), 0
    while p < len(b):
        t = b[p:p + 4]; n = struct.unpack_from('<I', b, p + 4)[0]
        if t in (b'MVhd', b'MV0K', b'MV0F'): out += b[p:p + n]
        p += n
    return bytes(out)

def schl_of_bytes(b):
    p = 0
    while p < len(b):
        t = b[p:p + 4]; n = struct.unpack_from('<I', b, p + 4)[0]
        if t == b'SCHl': return b[p + 8:p + n]
        p += n
    raise ValueError('no SCHl')

def yuv_to_rgb(y, u, v):
    y = y.astype(float) - 16; u = np.repeat(np.repeat(u, 2, 0), 2, 1).astype(float) - 128; v = np.repeat(np.repeat(v, 2, 0), 2, 1).astype(float) - 128
    r = 1.164 * y + 1.596 * v; g = 1.164 * y - 0.392 * u - 0.813 * v; b = 1.164 * y + 2.017 * u
    return np.clip(np.stack([r, g, b], -1), 0, 255).astype(np.uint8)

if __name__ == '__main__':
    main()
