# The division's launcher art (Division III by default): the PS3_GAME PNGs RPCS3's game list and the XMB show (ICON0, PIC0, PIC1, PIC2), for the
# disc copy and for the installed update (dev_hdd0/game/<title id>). Read-only on the game, RPCS3 and the originals:
# it reads the originals only for their size, mode and sha256 and writes only under --out.
#
# usage: python -I build_launcher.py [--out <dir>]
# output: <out>/disc/<NAME>.PNG, <out>/game/<NAME>.PNG, <out>/manifest.json, <out>/contact_sheet.png
import argparse, hashlib, json, os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
from build_frontend import (font, text_center, fit_font, d3_mark, conf_logo, fit, paste_center, crop_alpha, dark_bg,
                            CONF_ORDER, WHITE, RED, DIV, ID, WORD, log_rule)
from PIL import Image, ImageDraw, ImageFilter
import numpy as np, cv2

REPO = os.path.dirname(os.path.dirname(os.path.dirname(HERE)))
# the originals (size, mode, sha256) are read from the base game, which no install changes: its disc folder and its
# installed update (dev_hdd0/game/BLUS31159)
DISC = DIV.path('baseGame', 'PS3_GAME')
GAME = DIV.path('rpcs3', 'dev_hdd0', 'game', 'BLUS31159')
TURF = DIV.build_dir('fields', 'base', 'CASTRF.png')   # the stock plain turf, as decoded for the fields
BAND = [(98, 40, 130), (232, 100, 40), (0, 70, 130), (214, 34, 30), (120, 60, 150), (180, 30, 50), (0, 110, 80)]

def sha(p): return hashlib.sha256(open(p, 'rb').read()).hexdigest()

def navy_bg(W, H, seed=0):
    """The loading cards' dark background (dark_bg), pulled a little towards navy."""
    im = dark_bg(W, H, None, seed).convert('RGB')
    a = np.asarray(im).astype(np.float32); a = a * 0.9 + np.array([4, 9, 22], np.float32)
    return Image.fromarray(np.clip(a, 0, 255).astype(np.uint8), 'RGB').convert('RGBA')

def band(d, x0, y0, w, h):
    sw = w / len(BAND)
    for i, c in enumerate(BAND): d.rectangle((x0 + i * sw, y0, x0 + (i + 1) * sw, y0 + h), fill=c + (255,))

def field_floor(W, H, top):
    """The plain painted turf laid in perspective across the lower part of the frame, darkened to a night mood."""
    t = Image.open(TURF).convert('RGB').rotate(90, expand=True)          # landscape 2048x1024, sidelines top / bottom
    tw, th = t.size
    src = np.float32([[0, 0], [tw, 0], [tw, th], [0, th]])
    dst = np.float32([[W * 0.16, top], [W * 0.84, top], [W * 1.55, H * 1.25], [-W * 0.55, H * 1.25]])
    M = cv2.getPerspectiveTransform(src, dst)
    warped = cv2.warpPerspective(np.asarray(t), M, (W, H), flags=cv2.INTER_AREA, borderMode=cv2.BORDER_CONSTANT)
    mask = cv2.warpPerspective(np.full((th, tw), 255, np.uint8), M, (W, H))
    yy = np.linspace(0, 1, H)[:, None]
    light = np.clip((yy * H - top) / (H - top), 0, 1) * 0.55 + 0.12      # darker far away, lit near the camera
    out = warped.astype(np.float32) * light[..., None]
    out = out * np.array([0.55, 0.75, 0.85]) + np.array([4, 8, 20])        # cool night grade
    fade = np.clip((yy * H - top) / 140.0, 0, 1)                          # soft far edge
    xx = np.linspace(-1, 1, W)[None, :]
    side = np.clip(1 - (np.abs(xx) - 0.55) / 0.45, 0, 1)                   # fade the far corners into the night
    near = 1 - 0.75 * np.clip((yy * H - (H - 170)) / 170.0, 0, 1)         # dim the near sideline
    out = out * near[..., None]
    alpha = (mask.astype(np.float32) * fade * (0.35 + 0.65 * side)).astype(np.uint8)
    im = Image.fromarray(np.dstack([np.clip(out, 0, 255).astype(np.uint8), alpha]), 'RGBA')
    return im.filter(ImageFilter.GaussianBlur(0.6))

def pic1(W=1920, H=1080):
    im = navy_bg(W, H, seed=7)
    im.alpha_composite(field_floor(W, H, int(H * 0.56)))
    # stadium light glow along the far edge
    glow = Image.new('RGBA', (W, H), (0, 0, 0, 0)); gd = ImageDraw.Draw(glow)
    gd.ellipse((W * 0.18, H * 0.46, W * 0.82, H * 0.66), fill=(170, 190, 230, 46)); im.alpha_composite(glow.filter(ImageFilter.GaussianBlur(70)))
    paste_center(im, d3_mark(860, 520), W / 2, H * 0.30)
    # conference marks on small cards, one row over the field
    # (the cards shrink when there are too many conferences for one row at full size)
    gap = 16; n = len(CONF_ORDER); cell = min(96, int((W * 0.94 + gap) / max(1, n)) - gap)
    if cell < 96: log_rule(f'{n} conference cards in the launcher row: card size {cell} px instead of 96')
    x0 = (W - (n * cell + (n - 1) * gap)) / 2; cy = H * 0.71
    for i, k in enumerate(CONF_ORDER):
        card = Image.new('RGBA', (cell, cell), (0, 0, 0, 0)); ImageDraw.Draw(card).rounded_rectangle((0, 0, cell - 1, cell - 1), 14, fill=(246, 246, 244, 236))
        paste_center(card, fit(conf_logo(k), cell - 20, cell - 20), cell / 2, cell / 2)
        sh = Image.new('RGBA', (cell + 40, cell + 40), (0, 0, 0, 0)); ImageDraw.Draw(sh).rounded_rectangle((20, 26, cell + 19, cell + 25), 14, fill=(0, 0, 0, 150))
        cx = x0 + i * (cell + gap) + cell / 2
        paste_center(im, sh.filter(ImageFilter.GaussianBlur(8)), cx, cy + 4); paste_center(im, card, cx, cy)
    d = ImageDraw.Draw(im)
    text_center(d, W / 2, H * 0.80, 'NCAA FOOTBALL 14', font(30, 'SemiBold SemiCondensed'), (200, 206, 218, 255), spacing=10)
    band(d, 0, H - 12, W, 12)
    return im.convert('RGB')

def icon0(rgba, W=320, H=176):
    im = navy_bg(W, H, seed=3); d = ImageDraw.Draw(im)
    f, sp = fit_font(d, WORD, 'Bold Condensed', W - 44, 58, 0.03)
    y = 12; text_center(d, W / 2, y, WORD, f, WHITE, spacing=sp)
    y += round(f.size * 1.02); d.rectangle((W * 0.14, y, W * 0.86, y + 5), fill=RED); y += 12
    f2, sp2 = fit_font(d, 'FOOTBALL', 'Bold Condensed', W * 0.66, 48, 0.12)
    text_center(d, W / 2, y, 'FOOTBALL', f2, WHITE, spacing=sp2); y += round(f2.size * 1.02)
    text_center(d, W / 2, H - 29, 'NCAA FOOTBALL 14', font(14, 'SemiBold SemiCondensed'), (190, 198, 212, 255), spacing=4)
    band(d, 0, H - 6, W, 6)
    if not rgba: return im.convert('RGB')
    m = Image.new('L', (W, H), 0); ImageDraw.Draw(m).rounded_rectangle((0, 0, W - 1, H - 1), 16, fill=255)
    im.putalpha(m); return im

def blank(size): return Image.new('RGBA', size, (0, 0, 0, 0))

def main():
    ap = argparse.ArgumentParser(); ap.add_argument('--out', default=DIV.build_dir('frontend', 'launcher')); a = ap.parse_args()
    targets = [('PS3_GAME', DISC, 'ICON0.PNG'), ('PS3_GAME', DISC, 'PIC0.PNG'), ('PS3_GAME', DISC, 'PIC1.PNG'), ('PS3_GAME', DISC, 'PIC2.PNG'),
               ('game', GAME, 'ICON0.PNG'), ('game', GAME, 'PIC1.PNG')]
    made, entries = {}, []
    for tag, folder, name in targets:
        orig = os.path.join(folder, name); o = Image.open(orig); size, mode = o.size, o.mode
        key = (name, size, mode)
        if key not in made:
            if name == 'ICON0.PNG': im = icon0(mode == 'RGBA', *size)
            elif name == 'PIC1.PNG': im = pic1(*size)
            else:   # PIC0 / PIC2: the originals are fully transparent, so these stay empty overlays
                assert o.getchannel('A').getextrema() == (0, 0), f'{orig} is not empty'
                im = blank(size)
            im = im.convert(mode); assert im.size == size
            sub = 'disc' if tag == 'PS3_GAME' else 'game'
            p = os.path.join(a.out, sub, name); os.makedirs(os.path.dirname(p), exist_ok=True); im.save(p, optimize=True)
            made[key] = p
        p = made[key]
        entries.append({'target': f'{tag}/{name}', 'file': os.path.relpath(p, a.out).replace(os.sep, '/'), 'size': [size[0], size[1]],
                        'mode': mode, 'bytes': os.path.getsize(p), 'sha256': sha(p), 'original_sha256': sha(orig)})
    json.dump({'about': f'{ID["wordShort"]} launcher art (RPCS3 game list / XMB). target paths: PS3_GAME/<name> = disc copy, '
                        f'game/<name> = dev_hdd0/game/{ID["titleId"]}. Built by tools/frontend/launcher/build_launcher.py.',
               'disc_root': DISC, 'game_root': GAME, 'files': entries}, open(os.path.join(a.out, 'manifest.json'), 'w'), indent=2)
    sheet(a.out, entries)

def sheet(out, entries):
    rows = []
    for e in entries:
        im = Image.open(os.path.join(out, e['file'])).convert('RGBA')
        s = min(900 / im.width, 300 / im.height, 1); im = im.resize((round(im.width * s), round(im.height * s)), Image.LANCZOS)
        rows.append((e, im))
    W = 960; H = sum(im.height + 50 for _, im in rows) + 10
    sh = Image.new('RGBA', (W, H), (60, 60, 64, 255)); d = ImageDraw.Draw(sh); y = 10
    for e, im in rows:
        d.text((20, y), f"{e['target']}  {e['size'][0]}x{e['size'][1]} {e['mode']}", font=font(22, 'Bold'), fill=(235, 235, 235, 255)); y += 34
        ck = Image.new('RGBA', im.size, (0, 0, 0, 0)); cd = ImageDraw.Draw(ck)      # checkerboard shows transparency
        for yy in range(0, im.height, 16):
            for xx in range(0, im.width, 16): cd.rectangle((xx, yy, xx + 15, yy + 15), fill=(120, 120, 124, 255) if (xx + yy) // 16 % 2 else (90, 90, 94, 255))
        ck.alpha_composite(im); sh.alpha_composite(ck, (20, y)); y += im.height + 16
    p = os.path.join(out, 'contact_sheet.png'); sh.convert('RGB').save(p); print(p)

if __name__ == '__main__':
    main()
