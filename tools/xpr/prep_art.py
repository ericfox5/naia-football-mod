"""prep_art.py: image edits for the WPU PS3 set (Pillow + numpy). Writes RGBA PNGs to <build>/work.
(Crest removals interpolate each column between the clean rows above and below the box.)

usage: python -I prep_art.py <wpu source folder "New folder (2)"> <build dir .build/wpu>

Inputs it expects in <build>: xbox-png/ (from xpr2png.mjs) and ref-ps3/png/ (from p3r2png.mjs on the PS3 Old
Dominion reference bigfiles). Every edit is a fixed rectangle in the stock Old Dominion UV layout:

  helmet_black.png / helmet_orange.png  2048x1024 TGA source art; alpha rebuilt like the stock PS3 helmet
                                        (255 on the shell, 0 on decals) instead of the TGA's near-solid 255.
  riddell_wpu.png       256x256 bumper: the Xbox WPU file still says OLD DOMINION / AIM HIGH on navy; repainted
                        black (#1A1A1A, the black helmet shell) with white PIONEERS / WPU.
  jersey_norm.png       512x1024 PS3 Old Dominion seam normal with the embossed OLD DOMINION wordmark removed.
  pants_norm.png        1024x512 PS3 Old Dominion pants normal (DXT5, alpha kept) with the embossed crest removed.
  pants_orange.png      orangepants.png as is (1024x512 = the stock PS3 pants size).
  pants_white.png / pants_black.png  PS3 Old Dominion white / black pants with the ODU crest replaced by the WP
                        mark from orangepants.png (black on white, orange on black) and the UA mark made black/white.
"""
import sys, os
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter

src, build = sys.argv[1], sys.argv[2]
work = os.path.join(build, 'work'); os.makedirs(work, exist_ok=True)
xb = lambda n: os.path.join(build, 'xbox-png', n + '.png')
ref = lambda n: os.path.join(build, 'ref-ps3', 'png', n + '.png')
load = lambda p: np.asarray(Image.open(p).convert('RGBA')).copy()
save = lambda a, n: Image.fromarray(a.astype(np.uint8), 'RGBA').save(os.path.join(work, n))

ORANGE = np.array([0xF7, 0x49, 0x31])

# ---- helmets ----
odu_helmet = load(ref('OLDDOM_HELMET_2013_WHITE_HELMETBAKED_COL'))
for name, f in [('helmet_black.png', 'WPUBLACKHELMET.tga'), ('helmet_orange.png', 'orangehelmet.tga')]:
    a = load(os.path.join(src, f))
    rgb = a[..., :3].astype(int)
    v, c = np.unique(rgb.reshape(-1, 3), axis=0, return_counts=True); shell = v[np.argmax(c)]
    d = np.abs(rgb - shell).sum(-1)
    alpha = np.where(d > 60, 0, 255).astype(np.uint8)
    # soften the mask edge by one pixel (matches the stock file's anti-aliased edges)
    m = Image.fromarray(alpha).filter(ImageFilter.MinFilter(3))
    alpha = np.asarray(m)
    # the bottom-right accessory strip (chin strap, clips, snaps) keeps the stock alpha: same UV layout
    alpha = alpha.copy(); alpha[880:, 1390:] = odu_helmet[880:, 1390:, 3]
    a[..., 3] = alpha
    save(a, name)
    print(name, 'shell', '#%02X%02X%02X' % tuple(shell), 'decal px', int((alpha == 0).sum()))

# ---- Riddell bumper ----
rid = load(xb('OLDDOM_HELMET_2013_WHITE_HELMETRIDDELLBAKED_COL'))
navy = rid[..., :3].astype(int)
out = np.zeros_like(rid); out[..., 3] = 255
out[..., :3] = 0x1A
# keep the thin divider / edge shading: darker pixels of the original stay darker
lum = navy.mean(-1)
out[..., :3] = np.where((lum < 25)[..., None], 0x0D, 0x1A)
img = Image.fromarray(out.astype(np.uint8), 'RGBA'); dr = ImageDraw.Draw(img)
def font(sz):
    for f in ['bahnschrift.ttf', 'arialnb.ttf', 'impact.ttf', 'arialbd.ttf']:
        try: return ImageFont.truetype(os.path.join('C:/Windows/Fonts', f), sz)
        except OSError: pass
    return ImageFont.load_default()
for x0 in (0, 128):
    for text, y, sz in [('PIONEERS', 20, 26), ('WPU', 82, 52)]:
        f = font(sz)
        if hasattr(f, 'set_variation_by_name'):
            try: f.set_variation_by_name('Bold Condensed')
            except Exception: pass
        w = dr.textlength(text, font=f)
        dr.text((x0 + 64 - w / 2, y), text, font=f, fill=(255, 255, 255, 255))
save(np.asarray(img), 'riddell_wpu.png')

# ---- normal maps ----
def flatten_rows(a, x0, x1, y0, y1, dy):
    """replace rows y0..y1 (cols x0..x1) with the rows dy further down (clean fabric of the same panel)."""
    a[y0:y1, x0:x1] = a[y0 + dy:y1 + dy, x0:x1]
jn = load(ref('OLDDOM_JERSEY_2013_BLUE_SEAM_JERSEYBAKED_NORM'))
flatten_rows(jn, 196, 316, 803, 824, 24)
save(jn, 'jersey_norm.png')

def vfill(a, x0, x1, y0, y1):
    """fill the box by interpolating each column between the clean rows just above and below it."""
    top, bot = a[y0 - 1, x0:x1].astype(float), a[y1, x0:x1].astype(float)
    t = ((np.arange(y0, y1) - (y0 - 1)) / (y1 - (y0 - 1)))[:, None, None]
    a[y0:y1, x0:x1] = (top[None] * (1 - t) + bot[None] * t).round()
pn = load(ref('OLDDOM_PANTSX_2013_BLUE_PANTSBAKED_NORM'))
def patch(a, x0, x1, y0, y1, k=4):
    """Coons-style fill: mean of column-wise and row-wise interpolations between the box's four edges.
    Each edge is averaged over k pixels outward and box-blurred along its length, so stitching and
    texture noise on the edge do not streak across the patch."""
    f = a.astype(float)
    blur = lambda e: np.stack([np.convolve(np.pad(e[:, c], 6, mode='edge'), np.ones(13) / 13, 'valid') for c in range(e.shape[1])], 1)
    top = blur(f[y0 - k:y0, x0:x1].mean(0)); bot = blur(f[y1:y1 + k, x0:x1].mean(0))
    lef = blur(f[y0:y1, x0 - k:x0].mean(1)); rig = blur(f[y0:y1, x1:x1 + k].mean(1))
    ty = ((np.arange(y0, y1) - y0 + 0.5) / (y1 - y0))[:, None, None]
    tx = ((np.arange(x0, x1) - x0 + 0.5) / (x1 - x0))[None, :, None]
    v = top[None] * (1 - ty) + bot[None] * ty
    h = lef[:, None] * (1 - tx) + rig[:, None] * tx
    a[y0:y1, x0:x1] = ((v + h) / 2).round()
patch(pn, 596, 654, 50, 116)
save(pn, 'pants_norm.png')

# ---- pants ----
op = load(os.path.join(src, 'orangepants.png')); op[..., 3] = 255
save(op, 'pants_orange.png')
olum = op[..., :3].astype(int).sum(-1)
wp_box = (slice(52, 110), slice(586, 660))
wp_ink = np.clip((150 - op[wp_box][..., 0].astype(int)) / 110.0, 0, 1)   # 1 = black WP ink (low red), 0 = orange cloth
for name, refn, ink, ua in [('pants_white.png', 'WHITE', np.array([0x0D, 0x0D, 0x0D]), 'dark'),
                            ('pants_black.png', 'SILVER', ORANGE, 'light')]:
    p = load(ref(f'OLDDOM_PANTSX_2013_{refn}_PANTSBAKED_COL'))
    vfill(p, 598, 652, 46, 114)                             # remove the ODU crest
    reg = p[wp_box][..., :3].astype(float)
    p[52:110, 586:660, :3] = (reg * (1 - wp_ink[..., None]) + ink * wp_ink[..., None]).round()
    if ua == 'dark':                                         # navy UA mark -> black
        r = p[50:92, 350:412, :3].astype(int); dark = r.sum(-1) < 400
        g = r.mean(-1, keepdims=True) * 0.35
        r = np.where(dark[..., None], g, r); p[50:92, 350:412, :3] = r
    p[..., 3] = 255
    save(p, name)
print('done')
