# Builds the division's front-end art (Division III by default; --division <key> or DIVISION picks another) (title / loading / credits screens, loading images, menu tiles, news art)
# and the installer payload. Read-only on game files: it reads the D3 copy's archives (and the FCS mod drop, only to
# record that entry's sha too) and writes only under --out.
#
# usage: python -I build_frontend.py [--out <dir>] [--usrdir <D3 copy USRDIR>]
# output: <out>/payload/<target>/<slot>.zdds  zlib-compressed DDS per slot (same size / format / mip count as the slot)
#         <out>/preview/*.png                  every new picture at full size, and the original next to it
#         <out>/manifest.json                  what to write where, with original and new sha256s
#         <out>/contact_sheet_*.png            before / after
import argparse, csv, io, json, os, re, struct, sys, zlib, hashlib, math, random
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from fe_bgfa import read_entry, parse_toc, inflate, sha256
from PIL import Image, ImageDraw, ImageFont, ImageFilter, ImageChops
import numpy as np, cv2

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
# Everything division-specific comes from divisions/<key>/division.json (tools/division): the wording drawn into the
# art, the conference list, the featured teams and the paths.
sys.path.insert(0, os.path.join(HERE, '..', 'division'))
from division import load_division, strip_division_arg, tile_rows
DIV = load_division(); strip_division_arg()
ID, FE = DIV.identity, DIV.frontend
WORD, SHORT_WORD = ID['wordLong'], ID['wordShort']      # "DIVISION III", "D3"
TITLE_WORDS = f'{WORD} FOOTBALL'
AT_LARGE = DIV.at_large                                 # None for a division without an at-large group
def log_rule(msg): print('layout rule:', msg)
D3_USRDIR = DIV.usrdir('gameCopy')    # the installed copy (read only)
FCS_USRDIR = DIV.usrdir('modDrop')    # the base archives the originals are taken from (read only)
ROSTERS = DIV.roster_dir()
FONT = r'C:\Windows\Fonts\bahnschrift.ttf'

BOOT, IFACE, FE2IG = 'qkl_boot.ast', 'qkl_interface.ast', 'qkl_fe2ig.ast'
LEGAL_APT = 0xa885092ba7c5454f      # Apt package: legal / loading screen (also holds the FCS mod's credits in qkl_boot)
PRESS_APT = 0x551168aabc8ba5cf      # Apt package: ncaa.screen.frontend.PressStart
LOADINGIMAGES = 0x1365946048b799d0  # fnv1a64("ION\NCAA\ART\COMMON\SWAPPABLES\LOADINGIMAGES")
MENUIMAGES = 0x7c5020a4516d2ca3     # fnv1a64("ION\NCAA\ART\COMMON\SWAPPABLES\MENUIMAGES")
ESPNBG = 0xc8bdabfc46bba725         # fnv1a64("ION\NCAA\ART\COMMON\SWAPPABLES\ESPNBACKGROUNDS")
CFBR_LOADING_APT = 0x2a10ee94a9908293  # Apt package holding College Football Revamped's "LOADING IMAGE" placeholder

INK, PAPER, RED = (26, 26, 28, 255), (236, 236, 234, 255), (214, 34, 30, 255)
WHITE, NAVY = (255, 255, 255, 255), (16, 32, 64, 255)

# ---- fonts / drawing ------------------------------------------------------------------------------------------------
def font(size, style='Bold'):
    f = ImageFont.truetype(FONT, size)
    try: f.set_variation_by_name(style)
    except Exception: pass
    return f

def text_w(d, s, f, spacing=0): return d.textlength(s, font=f) + spacing * max(0, len(s) - 1)

def draw_text(d, xy, s, f, fill, spacing=0, stroke=0, stroke_fill=None, anchor='la'):
    x, y = xy
    if not spacing:
        d.text((x, y), s, font=f, fill=fill, stroke_width=stroke, stroke_fill=stroke_fill, anchor=anchor); return
    for ch in s:
        d.text((x, y), ch, font=f, fill=fill, stroke_width=stroke, stroke_fill=stroke_fill, anchor=anchor)
        x += d.textlength(ch, font=f) + spacing

def text_center(d, cx, y, s, f, fill, spacing=0, stroke=0, stroke_fill=None):
    draw_text(d, (cx - text_w(d, s, f, spacing) / 2, y), s, f, fill, spacing, stroke, stroke_fill)

def fit_font(d, s, style, max_w, start, spacing_ratio=0.0, min_size=10):
    size = start
    while size > min_size:
        f = font(size, style)
        if text_w(d, s, f, round(size * spacing_ratio)) <= max_w: return f, round(size * spacing_ratio)
        size -= 2
    return font(min_size, style), 0

def hexrgb(h, a=255):
    h = (h or '#777777').strip().lstrip('#'); return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16), a)

def mix(c1, c2, t): return tuple(round(a + (b - a) * t) for a, b in zip(c1, c2))

def luma(c): return 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]

# ---- logos ----------------------------------------------------------------------------------------------------------
def key_white(im, tol=28):
    im = im.convert('RGBA'); w, h = im.size; px = im.load()
    seen = bytearray(w * h); stack = [(x, y) for x in range(w) for y in (0, h - 1)] + [(x, y) for y in range(h) for x in (0, w - 1)]
    while stack:
        x, y = stack.pop()
        if not (0 <= x < w and 0 <= y < h) or seen[y * w + x]: continue
        seen[y * w + x] = 1
        r, g, b, a = px[x, y]
        if a and min(r, g, b) < 255 - tol: continue
        px[x, y] = (r, g, b, 0); stack += [(x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)]
    return im

def crop_alpha(im):
    bbox = im.getchannel('A').point(lambda a: 255 if a > 8 else 0).getbbox()
    return im.crop(bbox) if bbox else im

def load_png(path, key=False):
    im = Image.open(path).convert('RGBA')
    if key or im.getchannel('A').getextrema() == (255, 255): im = key_white(im)
    return crop_alpha(im)

def resize(im, w, h): return im.convert('RGBa').resize((max(1, w), max(1, h)), Image.LANCZOS).convert('RGBA')

def fit(im, bw, bh):
    s = min(bw / im.width, bh / im.height); return resize(im, round(im.width * s), round(im.height * s))

def paste_center(canvas, im, cx, cy): canvas.alpha_composite(im, (round(cx - im.width / 2), round(cy - im.height / 2)))

def sticker(logo, box, outline=None, shadow=True, angle=0.0):
    """A logo with a white die-cut border and a soft shadow, like the stickers on the stock title screen."""
    lg = fit(logo, box, box)
    k = outline if outline is not None else max(3, box // 22)
    pad = k * 3
    base = Image.new('RGBA', (lg.width + 2 * pad, lg.height + 2 * pad), (0, 0, 0, 0)); base.alpha_composite(lg, (pad, pad))
    a = base.getchannel('A').point(lambda v: 255 if v > 40 else 0).filter(ImageFilter.MaxFilter(2 * k + 1)).filter(ImageFilter.GaussianBlur(1))
    out = Image.new('RGBA', base.size, (0, 0, 0, 0))
    if shadow:
        sh = Image.new('RGBA', base.size, (0, 0, 0, 0)); sh.putalpha(a.point(lambda v: v * 110 // 255).filter(ImageFilter.GaussianBlur(k)))
        out.alpha_composite(sh, (max(1, k // 2), k))
    white = Image.new('RGBA', base.size, (250, 250, 248, 255)); white.putalpha(a)
    out.alpha_composite(white); out.alpha_composite(base)
    return out.rotate(angle, resample=Image.BICUBIC, expand=True) if angle else out

def logo_disc(logo, d, fill=(250, 250, 250, 255), ring=None):
    """Logo on a white disc (reads on any background colour)."""
    c = Image.new('RGBA', (d, d), (0, 0, 0, 0)); dr = ImageDraw.Draw(c)
    dr.ellipse((0, 0, d - 1, d - 1), fill=fill, outline=ring, width=max(2, d // 40) if ring else 0)
    paste_center(c, fit(logo, round(d * 0.74), round(d * 0.74)), d / 2, d / 2); return c

# ---- data -----------------------------------------------------------------------------------------------------------
# the conference list of the division: full name (as in the team list) -> logo file key, in the config's order
CONF_KEYS = {c['name']: c['logo'] for c in DIV.conferences}
CONF_ORDER = [c['logo'] for c in DIV.conferences]
CONF_ON_WHITE = {c['logo'] for c in DIV.conferences if c.get('logoOnWhite')}   # logos shipped on a white square

def load_teams():
    logos = {r['team']: r for r in csv.DictReader(open(DIV.roster_file('logos'), encoding='utf-8'))}
    teams = []
    for r in csv.DictReader(open(DIV.roster_file('teams'), encoding='utf-8')):
        lr = logos.get(r['team'])
        f = os.path.join(ROSTERS, lr['file'].replace('/', os.sep)) if lr else None
        teams.append({'team': r['team'], 'nickname': r['nickname'], 'conf': DIV.group_by_name.get(r['selected_as'], {}).get('name', r['selected_as']), 'primary': r['primary_hex'], 'secondary': r['secondary_hex'],
                      'logo': f if f and os.path.exists(f) else None, 'key_white': bool(lr and lr.get('transparent', 'yes') == 'no'),
                      'massey': float(r['massey_rating']) if r.get('massey_rating') else (float(re.search(r'strength=(-?[\d.]+)', r.get('notes', '')).group(1)) if re.search(r'strength=(-?[\d.]+)', r.get('notes', '')) else None)})
    return teams

_logo_cache = {}
def team_logo(t):
    if t['logo'] not in _logo_cache: _logo_cache[t['logo']] = load_png(t['logo'], key=t['key_white'])
    return _logo_cache[t['logo']]

def conf_logo(key):
    return load_png(DIV.conference_logo(key), key=(key in CONF_ON_WHITE))

# ---- archive slots --------------------------------------------------------------------------------------------------
class Entry:
    def __init__(self, usrdir, archive, h):
        self.archive, self.hash = archive, h
        self.raw, self.rec = read_entry(os.path.join(usrdir, archive), h)
        assert self.rec['csize'] == self.rec['usize'], f'{archive} {h:016x} is stored compressed'
        self.sha = sha256(self.raw); self.slots = {s['hash']: s for s in parse_toc(self.raw)}
    def stream(self, inner): s = self.slots[inner]; return self.raw[s['off']:s['off'] + s['csize']]
    def dds(self, inner): return inflate(self.stream(inner))
    def image(self, inner): im = Image.open(io.BytesIO(self.dds(inner))); im.load(); return im.convert('RGBA')
    def by_index(self, i): return [s for s in self.slots.values() if s['index'] == i][0]['hash']

def dds_dims(d):
    h, w = struct.unpack_from('<II', d, 12); mips = struct.unpack_from('<I', d, 28)[0]
    return w, h, d[84:88].decode('latin1'), mips

def encode_level(im, fourcc):
    b = io.BytesIO(); (im.convert('RGB') if fourcc == 'DXT1' else im).save(b, 'DDS', pixel_format=fourcc); d = b.getvalue()
    if d[84:88] != fourcc.encode() or len(d) < 128: raise ValueError('Pillow wrote an unexpected DDS')
    return d[128:]

def to_dds(im, template):
    """DDS with the slot's own 128-byte header and our blocks (same size, format and mip count)."""
    w, h, fourcc, mips = dds_dims(template); mips = max(1, mips)
    if im.size != (w, h): im = resize(im, w, h)
    if fourcc == 'DXT1':  # no alpha: flatten on black
        bg = Image.new('RGBA', im.size, (0, 0, 0, 255)); bg.alpha_composite(im); im = bg
    body = b''
    for i in range(mips):
        lw, lh = max(1, w >> i), max(1, h >> i)
        body += encode_level(im if (lw, lh) == im.size else resize(im, lw, lh), fourcc)
    d = template[:128] + body
    if len(d) != len(template): raise ValueError(f'built {len(d)} bytes, slot is {len(template)}')
    return d

def decode(d): im = Image.open(io.BytesIO(d)); im.load(); return im.convert('RGBA')

# 1280x768 screens are stored as four tiles: 1024x512 @ (0,0), 256x512 @ (1024,0), 1024x256 @ (0,512), 256x256 @ (1024,512)
TILE_AT = {(1024, 512): (0, 0), (256, 512): (1024, 0), (1024, 256): (0, 512), (256, 256): (1024, 512)}
def assemble(entry, inners):
    c = Image.new('RGBA', (1280, 768), (0, 0, 0, 255))
    for h in inners:
        im = entry.image(h); c.paste(im, TILE_AT[im.size])
    return c

def tile_of(screen, size):
    x, y = TILE_AT[size]; return screen.crop((x, y, x + size[0], y + size[1]))

# ---- 1. title, loading and credits screens --------------------------------------------------------------------------
def banner(img, cy, text=TITLE_WORDS, size=60):
    d = ImageDraw.Draw(img); f = font(size, 'Bold Condensed'); sp = round(size * 0.06)
    w = text_w(d, text, f, sp); x0 = 640 - w / 2
    # hand-drawn red underline (two passes, a little uneven, like the marker strokes on the stock screen)
    rnd = random.Random(14)
    for k in range(2):
        pts = [(x0 - 18 + i * (w + 36) / 12, cy + size * 0.55 + rnd.uniform(-2.5, 2.5) + k * 5) for i in range(13)]
        d.line(pts, fill=RED, width=7 - k * 2, joint='curve')
    draw_text(d, (x0, cy - size * 0.62), text, f, INK, sp, stroke=3, stroke_fill=(245, 245, 243, 255))

def stickers(img, teams_by_name):
    """Team stickers where the stock screen had school stickers (top right and bottom left): division.json frontend
    "titleStickers" (team, size, angle), at most two; without the setting, the first two teams of the team list."""
    conf = FE.get('titleStickers') or [{'team': n, 'size': s, 'angle': a} for n, (s, a) in zip(list(teams_by_name), ((215, -7), (185, 8)))]
    if len(conf) > 2: log_rule(f'title screen has two sticker places; {len(conf) - 2} of titleStickers not shown')
    made = [sticker(team_logo(teams_by_name[c['team']]), c['size'], angle=c['angle']) for c in conf[:2]]
    vis = img.crop((0, 0, 1280, 720))
    # paint the stock school marks out first (only the 1280x720 that shows), so no edge peeks out past a sticker
    arr = np.array(vis.convert('RGB')); m = np.zeros(arr.shape[:2], np.uint8)
    cv2.rectangle(m, (0, 606), (106, 719), 255, -1); cv2.rectangle(m, (1018, 0), (1236, 108), 255, -1)
    arr = cv2.cvtColor(cv2.inpaint(cv2.cvtColor(arr, cv2.COLOR_RGB2BGR), m, 7, cv2.INPAINT_TELEA), cv2.COLOR_BGR2RGB)
    vis = Image.fromarray(arr).convert('RGBA')
    for st, (x, y) in zip(made, ((1124, 66), (100, 636))): paste_center(vis, st, x, y)
    img.paste(vis, (0, 0))

def relabel_button(img, label):
    """Paints the white words out of the stock red button and writes `label` in their place."""
    arr = np.array(img.convert('RGB'))
    x0, y0, x1, y1 = 446, 554, 836, 612
    roi = arr[y0:y1, x0:x1]
    lum = roi.mean(axis=2); sat = roi.max(axis=2) - roi.min(axis=2)
    m = ((lum > 150) & (sat < 110)).astype(np.uint8) * 255
    m = cv2.dilate(m, np.ones((5, 5), np.uint8))
    mask = np.zeros(arr.shape[:2], np.uint8); mask[y0:y1, x0:x1] = m
    out = cv2.inpaint(cv2.cvtColor(arr, cv2.COLOR_RGB2BGR), mask, 5, cv2.INPAINT_TELEA)
    im = Image.fromarray(cv2.cvtColor(out, cv2.COLOR_BGR2RGB)).convert('RGBA')
    d = ImageDraw.Draw(im); f = font(44, 'Bold SemiCondensed')
    text_center(d, 641, 560, label, f, (246, 240, 238, 255), spacing=1)
    return im

def screens(ifc_press, ifc_legal, teams_by_name, credits):
    stock_title = assemble(ifc_press, [0xc40388e4d8d0000b, 0xc40388e4d8d0000c, 0xc40388e4d8d0000d, 0xc40388e4d8d0000e])
    stock_loading = assemble(ifc_legal, [0x494cb5616390000c, 0x494cb5616390000d, 0x494cb5616390000e, 0x494cb5616390000f])
    plain = stock_title.copy(); stickers(plain, teams_by_name)
    title = plain.copy(); banner(title, 56)
    loading = relabel_button(title, 'LOADING')
    # the stock loading screen's copyright and autosave notice, moved under the button
    legal = stock_loading.crop((630, 562, 925, 686))
    fade = Image.new('L', legal.size, 255); fd = ImageDraw.Draw(fade)
    for i in range(10): fd.rectangle((i, i, legal.width - 1 - i, legal.height - 1 - i), outline=round(255 * i / 10))
    lg = legal.copy(); lg.putalpha(fade)
    lg = resize(lg, round(lg.width * 0.78), round(lg.height * 0.78))
    vis = loading.crop((0, 0, 1280, 720)); paste_center(vis, lg, 640, 668); loading.paste(vis, (0, 0))
    # credits: a sheet of paper taped over the middle of the title screen
    cred = plain.copy(); vis = cred.crop((0, 0, 1280, 720))
    sheet = Image.new('RGBA', (820, 560), (0, 0, 0, 0)); sd = ImageDraw.Draw(sheet)
    sd.rectangle((0, 0, 819, 559), fill=(250, 250, 247, 255), outline=(200, 200, 196, 255), width=2)
    y = 40
    text_center(sd, 410, y, credits['title'], font(58, 'Bold Condensed'), INK, spacing=3); y += 72
    sd.line((200, y, 620, y), fill=RED, width=5); y += 22
    text_center(sd, 410, y, credits['subtitle'], font(30, 'SemiBold SemiCondensed'), (60, 60, 64, 255)); y += 64
    for line in credits['lines']:
        if not line.strip(): y += 18; continue
        f, _ = fit_font(sd, line, 'SemiBold', 740, 30); text_center(sd, 410, y, line, f, INK); y += f.size + 14
    fl = font(19, 'Regular')
    for i, line in enumerate(credits['footer']): text_center(sd, 410, 560 - 34 - (len(credits['footer']) - 1 - i) * 24, line, fl, (90, 90, 94, 255))
    sh = Image.new('RGBA', (860, 600), (0, 0, 0, 0)); ImageDraw.Draw(sh).rectangle((20, 24, 840, 584), fill=(0, 0, 0, 90))
    sh = sh.filter(ImageFilter.GaussianBlur(10)); sh.alpha_composite(sheet, (20, 20)); sh = sh.rotate(-1.2, resample=Image.BICUBIC, expand=True)
    paste_center(vis, sh, 640, 376)
    tape = Image.new('RGBA', (150, 40), (230, 225, 200, 170))
    for cx, cy, a in ((300, 100, 20), (985, 96, -18), (300, 650, -15), (985, 655, 22)): paste_center(vis, tape.rotate(a, expand=True), cx, cy)
    cred.paste(vis, (0, 0))
    return {'title': title, 'loading': loading, 'credits': cred, 'stock_title': stock_title, 'stock_loading': stock_loading}

def clean_loading_strip(im):
    """Stock loading-bar frames (1024x256): paints out the Michigan player behind the L, keeps the red word."""
    src = np.array(im.convert('RGBA')); arr = src[..., :3].astype(int)
    r, g, b = arr[..., 0], arr[..., 1], arr[..., 2]
    red = (r > 140) & (r > g + 50) & (r > b + 50)
    paper = (r > 195) & (g > 195) & (b > 195) & (abs(r - b) < 25)
    out = src.copy()
    for y in range(src.shape[0]):
        row = src[y, 200:600][paper[y, 200:600]]
        fill = np.median(row, axis=0) if len(row) else np.array([232, 232, 230, 255])
        sel = ~red[y, :175]
        out[y, :175][sel] = fill
    return Image.fromarray(out.astype(np.uint8), 'RGBA')

# ---- 2. loading images (2048x1024) ----------------------------------------------------------------------------------
def dark_bg(W, H, accent, seed=0):
    top, bot = (14, 17, 23), (30, 35, 45)
    g = np.linspace(0, 1, H)[:, None, None]
    arr = (np.array(top)[None, None] * (1 - g) + np.array(bot)[None, None] * g) * np.ones((1, W, 1))
    # vignette
    yy, xx = np.mgrid[0:H, 0:W]; v = 1 - 0.35 * (((xx - W * 0.55) / W) ** 2 + ((yy - H * 0.45) / H) ** 2) * 2.2
    arr = np.clip(arr * v[..., None], 0, 255)
    im = Image.fromarray(arr.astype(np.uint8), 'RGB')   # RGB while drawing, so translucent strokes blend
    d = ImageDraw.Draw(im, 'RGBA')
    for x in range(-H, W, 22): d.line((x, H, x + H, 0), fill=(255, 255, 255, 6), width=2)  # pinstripes
    # faint yard lines
    for i, x in enumerate(range(W // 2 - 900, W // 2 + 901, 180)):
        d.line((x, 0, x - 140, H), fill=(255, 255, 255, 14 if i % 2 else 24), width=6)
    noise = np.random.default_rng(seed).integers(0, 10, (H, W), dtype=np.uint8)
    im = ImageChops.add(im, Image.merge('RGB', [Image.fromarray(noise)] * 3))
    return im.convert('RGBA')

def shade(im, box, fill, radius=0):
    """Translucent rectangle composited onto an RGBA picture (ImageDraw on RGBA replaces pixels instead)."""
    ov = Image.new('RGBA', im.size, (0, 0, 0, 0)); d = ImageDraw.Draw(ov)
    (d.rounded_rectangle(box, radius, fill=fill) if radius else d.rectangle(box, fill=fill)); im.alpha_composite(ov)

def color_band(im, x0, y0, w, h, colors, slant=120):
    """A slanted band made of one stripe per colour (the members' primary colours)."""
    d = ImageDraw.Draw(im, 'RGBA'); n = len(colors); sw = w / n
    for i, c in enumerate(colors):
        a = x0 + i * sw; d.polygon([(a + slant, y0), (a + sw + slant + 1, y0), (a + sw + 1, y0 + h), (a, y0 + h)], fill=c)

def loading_conference(name, clogo, members, W=2048, H=1024, seed=0, subtitle=TITLE_WORDS):
    im = dark_bg(W, H, None, seed); d = ImageDraw.Draw(im)
    cols = [hexrgb(t['primary']) for t in members]
    cols = [c if luma(c) > 35 else mix(c, (255, 255, 255, 255), 0.25) for c in cols]
    color_band(im, -200, 0, W + 400, 26, cols, slant=0); color_band(im, -200, H - 26, W + 400, 26, cols[::-1], slant=0)
    # left: conference mark on a white card
    cx, cy, card = 560, 470, 560
    sh = Image.new('RGBA', (card + 80, card + 80), (0, 0, 0, 0)); ImageDraw.Draw(sh).rounded_rectangle((40, 50, card + 40, card + 50), 46, fill=(0, 0, 0, 150))
    paste_center(im, sh.filter(ImageFilter.GaussianBlur(18)), cx, cy)
    # a mark that is all white (a reversed logo) would vanish on the white card: it gets a navy card with a white rim
    la = np.array(clogo.convert('RGBA')); lop = la[..., 3] > 40
    reversed_mark = bool(lop.any()) and float(la[lop][:, :3].min(axis=1).mean()) > 235
    cc = Image.new('RGBA', (card, card), (0, 0, 0, 0))
    if reversed_mark: log_rule(f'{name}: the conference mark is white, so its card is navy'); ImageDraw.Draw(cc).rounded_rectangle((0, 0, card - 1, card - 1), 46, fill=NAVY, outline=(248, 248, 246, 255), width=8)
    else: ImageDraw.Draw(cc).rounded_rectangle((0, 0, card - 1, card - 1), 46, fill=(248, 248, 246, 255))
    paste_center(cc, fit(clogo, round(card * 0.80), round(card * 0.80)), card / 2, card / 2)
    paste_center(im, cc, cx, cy)
    # right: name, subtitle, members
    x0, maxw = 930, 1010
    d.text((x0, 160), subtitle, font=font(48, 'Bold'), fill=(236, 62, 52, 255))
    words = name.upper().split(); lines, cur = [], ''
    f = font(112, 'Bold Condensed')
    for wd in words:
        t = (cur + ' ' + wd).strip()
        if d.textlength(t, font=f) <= maxw: cur = t
        else: lines.append(cur); cur = wd
    lines.append(cur)
    if len(lines) > 3: f = font(88, 'Bold Condensed')
    y = 222
    for ln in lines[:4]: d.text((x0, y), ln, font=f, fill=WHITE); y += f.size * 0.98
    y += 30; d.line((x0, y, x0 + 260, y), fill=(214, 34, 30, 255), width=8); y += 40
    # member discs, up to two rows
    n = len(members); per = n if n <= 6 else math.ceil(n / 2)
    disc = min(150, int((maxw - (per - 1) * 18) / per))
    for i, t in enumerate(members):
        r, c = divmod(i, per)
        dx = x0 + c * (disc + 18) + disc / 2; dy = y + disc / 2 + r * (disc + 22)
        paste_center(im, logo_disc(team_logo(t), disc), dx, dy)
    return im

def loading_team(t, conf_name, W=2048, H=1024, seed=0):
    """A full loading card for one team (division.json frontend "loadingFillers": "teams"): the mark on a white card,
    the school's name, nickname and league, in the layout of the conference cards."""
    im = dark_bg(W, H, None, seed); d = ImageDraw.Draw(im)
    p, s = hexrgb(t['primary']), hexrgb(t['secondary'])
    cols = [c if luma(c) > 35 else mix(c, (255, 255, 255, 255), 0.25) for c in (p, s)] * 4
    color_band(im, -200, 0, W + 400, 26, cols, slant=0); color_band(im, -200, H - 26, W + 400, 26, cols[::-1], slant=0)
    cx, cy, card = 560, 500, 600
    sh = Image.new('RGBA', (card + 80, card + 80), (0, 0, 0, 0)); ImageDraw.Draw(sh).rounded_rectangle((40, 50, card + 40, card + 50), 46, fill=(0, 0, 0, 150))
    paste_center(im, sh.filter(ImageFilter.GaussianBlur(18)), cx, cy)
    cc = Image.new('RGBA', (card, card), (0, 0, 0, 0)); ImageDraw.Draw(cc).rounded_rectangle((0, 0, card - 1, card - 1), 46, fill=(248, 248, 246, 255))
    paste_center(cc, fit(team_logo(t), round(card * 0.84), round(card * 0.84)), card / 2, card / 2); paste_center(im, cc, cx, cy)
    x0, maxw = 960, 980
    d.text((x0, 250), TITLE_WORDS, font=font(48, 'Bold'), fill=(236, 62, 52, 255))
    f, sp = fit_font(d, t['team'].upper(), 'Bold Condensed', maxw, 150, 0.03); d.text((x0, 316), t['team'].upper(), font=f, fill=WHITE)
    y = 316 + f.size + 6; f2, _ = fit_font(d, t['nickname'].upper(), 'Bold Condensed', maxw, 96); d.text((x0, y), t['nickname'].upper(), font=f2, fill=(205, 208, 214, 255))
    y += f2.size + 40; d.line((x0, y, x0 + 260, y), fill=(214, 34, 30, 255), width=8); y += 40
    f3, _ = fit_font(d, conf_name.upper(), 'SemiBold', maxw, 50); d.text((x0, y), conf_name.upper(), font=f3, fill=(225, 225, 225, 255))
    return im

def loading_atlarge(members, W=2048, H=1024, seed=0):
    mark = Image.new('RGBA', (600, 600), (0, 0, 0, 0)); md = ImageDraw.Draw(mark)
    f, _ = fit_font(md, SHORT_WORD, 'Bold Condensed', 560, 330)
    text_center(md, 300, 60, SHORT_WORD, f, NAVY, stroke=10, stroke_fill=WHITE)
    md.rounded_rectangle((30, 420, 570, 540), 22, fill=NAVY, outline=WHITE, width=6)
    text_center(md, 300, 438, AT_LARGE['cardWord'], font(84, 'Bold Condensed'), WHITE, spacing=4)
    return loading_conference(AT_LARGE['cardTitle'], crop_alpha(mark), members, W, H, seed)

def loading_mosaic(teams, title, sub, W=2048, H=1024, seed=0, featured=None):
    im = dark_bg(W, H, None, seed)
    # every school's mark, small and faint, in a slanted grid
    layer = Image.new('RGBA', (W + 400, H + 400), (0, 0, 0, 0)); s = 118
    order = sorted(teams, key=lambda t: t['team']); random.Random(seed).shuffle(order)
    k = 0
    for row in range(0, (H + 400) // s + 1):
        for col in range(0, (W + 400) // s + 1):
            t = order[k % len(order)]; k += 1
            lg = fit(team_logo(t), s - 30, s - 30)
            a = lg.getchannel('A').point(lambda v: v * 0.30); lg.putalpha(a)
            paste_center(layer, lg, col * s + (row % 2) * s / 2, row * s)
    layer = layer.rotate(-8, resample=Image.BICUBIC)
    im.alpha_composite(layer.crop((200, 200, 200 + W, 200 + H)))
    shade(im, (0, 330, W, 694), (10, 12, 16, 220))
    d = ImageDraw.Draw(im)
    d.line((0, 330, W, 330), fill=RED, width=8); d.line((0, 694, W, 694), fill=RED, width=8)
    f, sp = fit_font(d, title, 'Bold Condensed', 1060 if featured else 1500, 200, 0.03)
    text_center(d, W / 2, 360 + (200 - f.size) * 0.5, title, f, WHITE, spacing=sp)
    text_center(d, W / 2, 600, sub, font(56 if not featured else 46, 'SemiBold'), (225, 225, 225, 255), spacing=4)
    if featured:
        paste_center(im, sticker(team_logo(featured[0]), 270, angle=6), 300, 512)
        paste_center(im, sticker(team_logo(featured[1]), 270, angle=-6), W - 300, 512)
    return im

def featured_card(t, conf_name, stock_panel, stock_bar, W=1024, H=512):
    """Replaces a stock 'legends' loading banner (1024x512: picture 0..280, caption bar 280..320, plain panel below):
    a team-colour picture with the school's mark, and the school's name in the caption bar."""
    im = Image.new('RGBA', (W, H), (0, 0, 0, 255))
    im.paste(stock_panel, (0, 0))                                         # plain dark panel (from the stock banner #0)
    p, s = hexrgb(t['primary']), hexrgb(t['secondary'])
    if abs(luma(p) - luma(s)) < 40: s = (255, 255, 255, 255) if luma(p) < 140 else (20, 20, 20, 255)
    h = 280
    g = np.linspace(0, 1, h)[:, None, None] * np.ones((1, W, 1))
    tc, bc = np.array(mix(p, (255, 255, 255, 255), 0.08)[:3]), np.array(mix(p, (0, 0, 0, 255), 0.50)[:3])
    top = Image.fromarray((tc * (1 - g) + bc * g).astype(np.uint8), 'RGB')
    d = ImageDraw.Draw(top, 'RGBA')
    for x in range(-h, W, 9): d.line((x, h, x + h, 0), fill=(255, 255, 255, 9), width=2)
    for x0, wd in ((470, 34), (518, 12)):                                  # two slanted stripes between mark and words
        d.polygon([(x0, 0), (x0 + wd, 0), (x0 + wd - 120, h), (x0 - 120, h)], fill=s[:3] + (235,))
    top = top.convert('RGBA')
    big = fit(team_logo(t), 300, 300); big.putalpha(big.getchannel('A').point(lambda v: v * 0.14))   # faint mark, far right
    top.alpha_composite(big, (W - big.width - 20, (h - big.height) // 2))
    paste_center(top, sticker(team_logo(t), 210), 215, h / 2)
    d = ImageDraw.Draw(top)
    d.text((540, 78), TITLE_WORDS, font=font(28, 'SemiBold'), fill=(235, 235, 235, 255))
    f, _ = fit_font(d, conf_name.upper(), 'Bold Condensed', W - 540 - 30, 52)
    d.text((540, 116), conf_name.upper(), font=f, fill=(255, 255, 255, 255), stroke_width=2, stroke_fill=mix(p, (0, 0, 0, 255), 0.6)[:3])
    im.paste(top, (0, 0))
    im.paste(stock_bar, (0, 280))                                         # the stock caption bar, words painted out
    d = ImageDraw.Draw(im); cap = f"{t['team']} {t['nickname']}".upper()
    f, _ = fit_font(d, cap, 'Bold', W - 80, 24)
    text_center(d, W / 2, 288, cap, f, (255, 255, 255, 255))
    return im

def blank_bar(stock8):
    """Rows 280..320 of the stock legends banner with the player's name painted out (the bar is the same left to right)."""
    bar = stock8.crop((0, 280, 1024, 320)); strip = bar.crop((60, 0, 160, 40))
    for x in range(160, 1024 - 60, 100): bar.paste(strip, (x, 0))
    return bar

# ---- 3. menu tiles --------------------------------------------------------------------------------------------------
def team_tile(t, w, h):
    p, s = hexrgb(t['primary']), hexrgb(t['secondary'])
    if abs(luma(p) - luma(s)) < 40: s = (255, 255, 255, 255) if luma(p) < 140 else (20, 20, 20, 255)
    g = np.linspace(0, 1, h)[:, None, None] * np.ones((1, w, 1))
    top, bot = np.array(mix(p, (255, 255, 255, 255), 0.10)[:3]), np.array(mix(p, (0, 0, 0, 255), 0.45)[:3])
    im = Image.fromarray((top * (1 - g) + bot * g).astype(np.uint8), 'RGB')   # RGB while drawing: strokes blend
    d = ImageDraw.Draw(im, 'RGBA')
    for x in range(-h, w, 9): d.line((x, h, x + h, 0), fill=(255, 255, 255, 10), width=2)
    # two slanted stripes in the secondary colour
    k = min(w, h)
    for off, wd in ((0.62, 0.10), (0.76, 0.035)):
        if h >= w: y = h * off; d.polygon([(0, y), (w, y - w * 0.45), (w, y - w * 0.45 + k * wd * 2), (0, y + k * wd * 2)], fill=s[:3] + (235,))
        else: x = w * off; d.polygon([(x, 0), (x + k * wd * 2, 0), (x + k * wd * 2 - h * 0.45, h), (x - h * 0.45, h)], fill=s[:3] + (235,))
    im = im.convert('RGBA')
    if h >= w: paste_center(im, sticker(team_logo(t), round(w * 0.74)), w / 2, h * 0.36)
    else: paste_center(im, sticker(team_logo(t), round(h * 0.70)), w * 0.33, h / 2)
    return im

# ---- 4. dynasty news art (1024x1024) --------------------------------------------------------------------------------
def news_card(bg, title, sub=None, art=None, art_box=520):
    im = bg.copy().convert('RGBA'); W, H = im.size; d = ImageDraw.Draw(im)
    if title is None:
        if art is not None: paste_center(im, fit(art, art_box, art_box), W / 2, H * 0.45)
        d.rectangle((0, H * 0.86, W, H * 0.86 + 10), fill=RED); return im
    if art is not None: paste_center(im, fit(art, art_box, art_box), W / 2, H * 0.34)
    f, sp = fit_font(d, title, 'Bold Condensed', W - 140, 112, 0.02)
    text_center(d, W / 2, H * 0.66, title, f, WHITE, spacing=sp)
    if sub: text_center(d, W / 2, H * 0.66 + f.size * 1.12, sub, font(46, 'SemiBold'), (220, 220, 220, 255), spacing=3)
    d.rectangle((0, H * 0.86, W, H * 0.86 + 10), fill=RED)
    return im

def d3_mark(w=700, h=420):
    m = Image.new('RGBA', (w, h), (0, 0, 0, 0)); d = ImageDraw.Draw(m)
    f, sp = fit_font(d, WORD, 'Bold Condensed', w - 20, 200, 0.03)
    text_center(d, w / 2, 10, WORD, f, WHITE, spacing=sp)
    d.rectangle((w * 0.1, f.size * 1.08, w * 0.9, f.size * 1.08 + 12), fill=RED)
    f2, sp2 = fit_font(d, 'FOOTBALL', 'Bold Condensed', w * 0.8, 150, 0.12)
    text_center(d, w / 2, f.size * 1.08 + 34, 'FOOTBALL', f2, WHITE, spacing=sp2)
    return crop_alpha(m)

def conference_grid(keys, cell=230, cols=4):
    rows = math.ceil(len(keys) / cols); g = Image.new('RGBA', (cols * cell, rows * cell), (0, 0, 0, 0))
    for i, k in enumerate(keys):
        r, c = divmod(i, cols); n_in_row = min(cols, len(keys) - r * cols); xoff = (cols - n_in_row) * cell / 2
        card = Image.new('RGBA', (cell - 24, cell - 24), (0, 0, 0, 0)); ImageDraw.Draw(card).rounded_rectangle((0, 0, cell - 25, cell - 25), 22, fill=(246, 246, 244, 255))
        paste_center(card, fit(conf_logo(k), cell - 70, cell - 70), (cell - 24) / 2, (cell - 24) / 2)
        paste_center(g, card, xoff + c * cell + cell / 2, r * cell + cell / 2)
    return g

def bracket_art(w=640, h=400):
    a = Image.new('RGBA', (w, h), (0, 0, 0, 0)); d = ImageDraw.Draw(a); f = font(44, 'Bold')
    boxes = [(20, 20), (20, 270), (w - 220, 20), (w - 220, 270)]
    for i, (x, y) in enumerate(boxes):
        d.rounded_rectangle((x, y, x + 200, y + 110), 14, outline=WHITE, width=5); text_center(d, x + 100, y + 28, '?', f, WHITE)
    d.line((220, 75, 280, 75, 280, 325, 220, 325), fill=WHITE, width=5); d.line((w - 220, 75, w - 280, 75, w - 280, 325, w - 220, 325), fill=WHITE, width=5)
    d.line((280, 200, w - 280, 200), fill=RED, width=7)
    return a

def icon_from(menu, index, size=520):
    im = menu.image(menu.by_index(index)); return fit(crop_alpha(im), size, size)

# ---- 5. CFBR "LOADING IMAGE" placeholder -----------------------------------------------------------------------------
def loading_placeholder(W=512, H=512):
    yy, xx = np.mgrid[0:H, 0:W]
    spot = np.clip(1 - (((xx - W / 2) / (W * 0.62)) ** 2 + ((yy - H * 0.05) / (H * 0.42)) ** 2), 0, 1) ** 1.6
    v = (8 + 120 * spot).astype(np.uint8)
    im = Image.merge('RGB', [Image.fromarray(v)] * 3).convert('RGBA'); d = ImageDraw.Draw(im)
    paste_center(im, d3_mark(380, 240), W / 2, H * 0.36)
    text_center(d, W / 2, H * 0.66, 'LOADING IMAGE', font(52, 'Bold Condensed'), (235, 235, 235, 255), spacing=3)
    return im

# ---- payload --------------------------------------------------------------------------------------------------------
class Payload:
    def __init__(self, out, installed=None):
        self.out = out; self.targets = []; self.pairs = []; self.new_pairs = []; self.installed = installed; self.prev = {}
        mf = os.path.join(out, 'manifest.json')
        if os.path.exists(mf):   # earlier builds: their slot DDS may be installed already (accepted by the guard)
            for t in json.load(open(mf)).get('targets', []):
                for s in t['slots']:
                    self.prev[(t['name'], s['innerHash'])] = s['ddsSha256']
                    for x in s.get('acceptDds', []): self.prev.setdefault((t['name'], s['innerHash']), x)
    def target(self, name, entry, note):
        t = {'name': name, 'archive': entry.archive, 'entry': f'{entry.hash:016x}', 'entryIndex': entry.rec['index'],
             'replaces': [entry.sha], 'entryBytes': len(entry.raw), 'note': note, 'slots': []}
        # the entry as it is now in the installed D3 copy (an earlier version of this payload may be in it)
        if self.installed:
            try:
                cur, _ = read_entry(os.path.join(self.installed, entry.archive), entry.hash); cs = sha256(cur)
                if cs != entry.sha: t['alsoReplaces'] = [cs]
            except Exception as ex: t['installedNote'] = f'not read: {ex}'
        self.targets.append(t); return t
    def slot(self, t, entry, inner, image, label, show=True, new=False):
        orig_stream = entry.stream(inner); orig_dds = inflate(orig_stream)
        dds = to_dds(image, orig_dds); z = zlib.compress(dds, 9)
        if len(z) > len(dds): z = dds
        rel = f"payload/{t['name']}/{inner:016x}.zdds"; p = os.path.join(self.out, rel)
        os.makedirs(os.path.dirname(p), exist_ok=True); open(p, 'wb').write(z)
        w, h, fourcc, mips = dds_dims(orig_dds)
        t['slots'].append({'innerHash': f'{inner:016x}', 'index': entry.slots[inner]['index'], 'label': label, 'file': rel, 'sha256': sha256(z), 'bytes': len(z),
                           'usize': len(dds), 'ddsSha256': sha256(dds), 'originalDdsSha256': sha256(orig_dds), 'originalStreamSha256': sha256(orig_stream),
                           'width': w, 'height': h, 'fourcc': fourcc, 'mips': mips})
        prev = self.prev.get((t['name'], f'{inner:016x}'))
        if prev and prev != sha256(dds): t['slots'][-1]['acceptDds'] = [prev]   # an earlier D3 build of this slot
        if show: self.pairs.append((f"{t['name']} {label}", decode(orig_dds), decode(dds)))
        if new: self.new_pairs.append((f"{t['name']} {label}", decode(orig_dds), decode(dds)))

def contact_sheets(pairs, out, prefix='contact_sheet', per=12):
    paths = []
    for p in range(0, len(pairs), per):
        chunk = pairs[p:p + per]; cw, ch = 560, 300; rows = len(chunk)
        s = Image.new('RGBA', (cw * 2 + 30, rows * (ch + 30) + 40), (38, 38, 42, 255)); d = ImageDraw.Draw(s)
        d.text((10, 8), 'BEFORE (FCS mod base)', font=font(22, 'Bold'), fill=(255, 220, 120, 255)); d.text((cw + 30, 8), 'AFTER (this payload)', font=font(22, 'Bold'), fill=(140, 235, 140, 255))
        for i, (label, a, b) in enumerate(chunk):
            y = 40 + i * (ch + 30)
            for j, im in enumerate((a, b)):
                t = im.copy(); t.thumbnail((cw - 10, ch - 6))
                bg = Image.new('RGBA', t.size, (110, 110, 110, 255)); bg.alpha_composite(t)
                s.alpha_composite(bg, (j * (cw + 20) + 10 + (cw - 10 - t.width) // 2, y))
            d.text((10, y + ch - 2), label, font=font(18, 'SemiBold'), fill=(230, 230, 230, 255))
        f = os.path.join(out, f'{prefix}_{p // per + 1:02d}.png'); s.save(f); paths.append(f)
    return paths

# ---- main -----------------------------------------------------------------------------------------------------------
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--usrdir', default=FCS_USRDIR, help='base archives the originals are taken from (the mod drop, = the copy before any install of this mod)')
    ap.add_argument('--installed', default=D3_USRDIR, help='the installed copy: its current entry shas go to alsoReplaces'); ap.add_argument('--out', default=DIV.build_dir('frontend'))
    ap.add_argument('--credits', default=os.path.join(HERE, 'credits.json'))
    a = ap.parse_args(); out = a.out
    os.makedirs(os.path.join(out, 'preview'), exist_ok=True)
    credits = json.loads(open(a.credits, encoding='utf-8').read().replace('{wordLong}', WORD).replace('{wordShort}', SHORT_WORD).replace('{title}', ID['title']))
    teams = load_teams(); by_name = {t['team']: t for t in teams}
    missing = [t['team'] for t in teams if not t['logo']]
    if missing: print('no logo for:', ', '.join(missing))
    teams = [t for t in teams if t['logo']]
    E = lambda arc, h: Entry(a.usrdir, arc, h)
    pl = Payload(out, a.installed)

    # 1. screens
    ifc_legal, ifc_press = E(IFACE, LEGAL_APT), E(IFACE, PRESS_APT)
    boot_legal, boot_press = E(BOOT, LEGAL_APT), E(BOOT, PRESS_APT)
    sc = screens(ifc_press, ifc_legal, by_name, credits)
    for k in ('title', 'loading', 'credits'): sc[k].save(os.path.join(out, 'preview', f'screen_{k}.png'))
    def put_screen(t, entry, inners, img, label):
        for h in inners:
            size = entry.image(h).size; pl.slot(t, entry, h, tile_of(img, size), f'{label} {size[0]}x{size[1]}', show=False)
        before = assemble(entry, inners); pl.pairs.append((f"{t['name']} {label} (4 tiles)", before, img))
    A_legal, B_legal = [0x494cb56163900003, 0x494cb56163900004, 0x494cb56163900005, 0x494cb56163900006], [0x494cb5616390000c, 0x494cb5616390000d, 0x494cb5616390000e, 0x494cb5616390000f]
    A_press, B_press = [0xc40388e4d8d00001, 0xc40388e4d8d00002, 0xc40388e4d8d00003, 0xc40388e4d8d00004], [0xc40388e4d8d0000b, 0xc40388e4d8d0000c, 0xc40388e4d8d0000d, 0xc40388e4d8d0000e]
    t = pl.target('screens-legal-boot', boot_legal, f'qkl_boot copy of the legal/loading Apt (FCS mod: credits + FCS press-start art) -> {SHORT_WORD} credits + {SHORT_WORD} loading screen')
    put_screen(t, boot_legal, A_legal, sc['credits'], 'credits screen'); put_screen(t, boot_legal, B_legal, sc['loading'], 'loading screen')
    t = pl.target('screens-press-boot', boot_press, f'qkl_boot copy of the Press Start Apt (FCS mod art) -> {SHORT_WORD} loading + {SHORT_WORD} title')
    put_screen(t, boot_press, A_press, sc['loading'], 'loading screen'); put_screen(t, boot_press, B_press, sc['title'], 'title screen')
    t = pl.target('screens-legal-interface', ifc_legal, 'qkl_interface copy of the legal/loading Apt (stock: Michigan/Notre Dame/Georgia Tech/LSU loading art); the stock EA legal tiles are kept')
    put_screen(t, ifc_legal, B_legal, sc['loading'], 'loading screen')
    for i in range(14, 35, 2):
        h = ifc_legal.by_index(i); pl.slot(t, ifc_legal, h, clean_loading_strip(ifc_legal.image(h)), f'loading bar frame #{i}', show=(i == 14))
    t = pl.target('screens-press-interface', ifc_press, 'qkl_interface copy of the Press Start Apt (stock: Ohio State and a second school sticker, Michigan loading art)')
    put_screen(t, ifc_press, A_press, sc['loading'], 'loading screen'); put_screen(t, ifc_press, B_press, sc['title'], 'title screen')

    # 2. loading images: 200..215 (FCS mod player posters) and 10..25 (stock FBS legends banners). The bigfile is in
    #    qkl_interface AND qkl_fe2ig (identical copies); the game shows the qkl_fe2ig one, so both are written.
    li = E(IFACE, LOADINGIMAGES)
    confs = {}
    for tm in teams: confs.setdefault(tm['conf'], []).append(tm)
    # cards are listed as (key, make) and drawn once the list fits the slots
    conf_by_logo = {c['logo']: c for c in DIV.conferences}
    def conf_card(key, seed):
        full = conf_by_logo[key]['name']
        return lambda: loading_conference(full, conf_logo(key), sorted(confs[full], key=lambda x: x['team']), seed=seed)
    def pair_card(ka, kb, seed):
        a, b = conf_by_logo[ka], conf_by_logo[kb]
        title = f"{a['name']} & {b['name']}" if len(a['name']) + len(b['name']) <= 44 else f"{a['cnam']} & {b['name'] if len(b['name']) <= 24 else b['cnam']}"
        la, lb = conf_logo(ka), conf_logo(kb)
        h1 = fit(la, 600, 270); h2 = fit(lb, 600, 270)
        st = Image.new('RGBA', (max(h1.width, h2.width), h1.height + h2.height + 40), (0, 0, 0, 0))
        st.alpha_composite(h1, ((st.width - h1.width) // 2, 0)); st.alpha_composite(h2, ((st.width - h2.width) // 2, h1.height + 40))
        members = sorted(confs[a['name']], key=lambda x: x['team']) + sorted(confs[b['name']], key=lambda x: x['team'])
        return lambda: loading_conference(title, st, members, seed=seed)
    specs = [(key, conf_card(key, i)) for i, key in enumerate(CONF_ORDER)]
    if AT_LARGE: specs.append(('at-large', lambda: loading_atlarge(sorted(confs[AT_LARGE['name']], key=lambda x: x['team']), seed=20)))
    specs.append(('league-1', lambda: loading_mosaic(teams, TITLE_WORDS, f'{len(by_name)} TEAMS  \u00b7  {len(CONF_ORDER)} CONFERENCES', seed=21)))
    l2 = FE.get('leagueCard2')
    if l2: specs.append(('league-2', lambda: loading_mosaic(teams, TITLE_WORDS, l2['subtitle'], seed=22, featured=[by_name[n] for n in l2['featured']])))
    # The game has 16 loading-card slots (200..215). More cards than slots: in this order, each step logged: league-2 is
    # left out; the at-large card is left out; two conferences that share a schedule slot (layout "members") get one
    # combined card, weakest pair first; then conference cards from the end of the list (league-1 is always kept).
    # Fewer cards: the free slots get more league mosaics (other seeds), so none of the base mod's posters is left.
    card_ids = list(range(0xc8, 0xd8))
    pairs = []
    for s in DIV.layout()['slots']:
        ks = list(dict.fromkeys(m['key'] for m in s['members']))
        if len(ks) == 2: pairs.append(tuple(DIV.group_by_key[k]['logo'] for k in ks))
    pairs.sort(key=lambda p: -max(CONF_ORDER.index(p[0]), CONF_ORDER.index(p[1])))   # weakest pair first
    while len(specs) > len(card_ids):
        keys = [k for k, _ in specs]
        if 'league-2' in keys: i = keys.index('league-2'); log_rule(f'{len(specs)} loading cards for {len(card_ids)} slots: the league-2 card is left out'); del specs[i]; continue
        if 'at-large' in keys: i = keys.index('at-large'); log_rule(f'{len(specs)} loading cards for {len(card_ids)} slots: the at-large card is left out'); del specs[i]; continue
        pair = next((p for p in pairs if p[0] in keys and p[1] in keys), None)
        if pair:
            ia, ib = sorted((keys.index(pair[0]), keys.index(pair[1])))
            log_rule(f'{len(specs)} loading cards for {len(card_ids)} slots: {pair[0]} and {pair[1]} (one schedule slot) share one card')
            specs[ia] = (f'{pair[0]}+{pair[1]}', pair_card(pair[0], pair[1], ia)); del specs[ib]; continue
        i = max(j for j, k in enumerate(keys) if k != 'league-1')
        log_rule(f'{len(specs)} loading cards for {len(card_ids)} slots: the {keys[i]} card is left out'); del specs[i]
    pics = [(k, make()) for k, make in specs]
    extra = 0
    if FE.get('loadingFillers') == 'teams':   # free slots show single teams (the best that have no featured banner), not more mosaics
        rated_ = sorted([x for x in teams if x['massey'] is not None], key=lambda x: -x['massey'])
        ban = [by_name[n] for n in FE.get('featuredFirst', [])]
        for x in rated_:
            if len(ban) >= 16: break
            if x not in ban: ban.append(x)
        rest = [x for x in rated_ if x not in ban]; free = len(card_ids) - len(pics)
        lab = lambda x: AT_LARGE['label'] if AT_LARGE and x['conf'] == AT_LARGE['name'] else x['conf']
        for k, x in enumerate(rest[:free]): pics.append((f'team-{k + 1}', loading_team(x, lab(x), seed=40 + k)))
        if free and rest: log_rule(f'{len(card_ids) - free} loading cards for {len(card_ids)} slots: team cards fill the rest ({", ".join(x["team"] for x in rest[:free])})')
    while len(pics) < len(card_ids):
        extra += 1; pics.append((f'league-extra-{extra}', loading_mosaic(teams, TITLE_WORDS, f'{len(by_name)} TEAMS  \u00b7  {len(CONF_ORDER)} CONFERENCES', seed=22 + extra)))
    if extra: log_rule(f'{len(card_ids) - extra} loading cards for {len(card_ids)} slots: {extra} more league mosaic(s) fill the rest')
    loading_slots = []
    for (key, img), sid in zip(pics, card_ids):
        img.save(os.path.join(out, 'preview', f'loading_{sid}_{key}.png')); loading_slots.append((sid, img, f'#{sid} {key}', False))
    # stock legends banners (ids 10..25: Tebow, Palmer, Sanders, Flutie ...) -> featured teams: division.json frontend
    # "featuredFirst" always in, then the best by Massey rating
    LI = lambda sid: (0xdfe3565c << 32) | sid
    stock0, stock8 = li.image(LI(0)), li.image(LI(10))
    panel, bar = stock0.copy(), blank_bar(stock8)
    rated = sorted([x for x in teams if x['massey'] is not None], key=lambda x: -x['massey'])
    feat = [by_name[n] for n in FE.get('featuredFirst', [])]
    for x in rated:
        if len(feat) >= 16: break
        if x not in feat: feat.append(x)
    conf_label = lambda x: AT_LARGE['label'] if AT_LARGE and x['conf'] == AT_LARGE['name'] else x['conf']
    for sid, tm in zip(range(0x0a, 0x1a), feat):
        img = featured_card(tm, conf_label(tm), panel, bar)
        img.save(os.path.join(out, 'preview', f'loading_{sid}_{tm["team"].replace(" ", "_").replace("(", "").replace(")", "").replace("\'", "")}.png'))
        loading_slots.append((sid, img, f'#{sid} featured {tm["team"]}', True))
    for arc_name, tname in ((IFACE, 'loadingimages'), (FE2IG, 'loadingimages-fe2ig')):
        ent = li if arc_name == IFACE else E(FE2IG, LOADINGIMAGES)
        t = pl.target(tname, ent, f'LOADINGIMAGES in {arc_name}: slots 200..215 (FCS mod player posters) -> {SHORT_WORD} conference / at-large / league cards; '
                                  f'slots 10..25 (stock FBS legends banners) -> featured {SHORT_WORD} teams')
        for sid, img, label, new in loading_slots: pl.slot(t, ent, LI(sid), img, label, show=False, new=(new if arc_name == IFACE else not new))

    # 3. menu tiles with FBS player photos (menuimages is also in qkl_interface and qkl_fe2ig)
    mi = E(IFACE, MENUIMAGES)
    # mode tiles 100, 101, 103..108: division.json frontend "menuTiles" (slot -> team); a slot without a team gets the
    # best-rated teams not yet on a tile
    TILE_SLOTS = [0x64, 0x65, 0x67, 0x68, 0x69, 0x6a, 0x6b, 0x6c]
    tiles = {int(k): v for k, v in FE.get('menuTiles', {}).items()}
    spare = [x['team'] for x in rated if x['team'] not in tiles.values()]
    for sid in TILE_SLOTS:
        if sid not in tiles: tiles[sid] = spare.pop(0); log_rule(f'menu tile {sid} has no team in menuTiles: {tiles[sid]}')
    tiles = {sid: tiles[sid] for sid in TILE_SLOTS}
    menu_imgs = []
    for sid, name in tiles.items():
        if name not in by_name: name = [n for n in by_name if n.lower().startswith(name.split(' ')[0].lower())][0]
        h = (0xadb9212f << 32) | sid; w_, h_ = mi.image(h).size
        # the stock tiles only use part of the texture: portrait 232x512 (then transparent white), landscape 474x256
        # (then opaque white); keep that layout
        if h_ > w_: vis, pad = (232, h_), (255, 255, 255, 0)
        else: vis, pad = (474, h_), (255, 255, 255, 255)
        img = Image.new('RGBA', (w_, h_), pad); img.paste(team_tile(by_name[name], *vis), (0, 0))
        img.save(os.path.join(out, 'preview', f'menu_{sid:x}.png')); menu_imgs.append((h, img, f'#{sid} {name}'))
    for arc_name, tname in ((IFACE, 'menuimages'), (FE2IG, 'menuimages-fe2ig')):
        ent = mi if arc_name == IFACE else E(FE2IG, MENUIMAGES)
        t = pl.target(tname, ent, f'MENUIMAGES in {arc_name}: mode tiles 100..106 except 102 (Nike) and 107..109 (FBS player photos) -> {SHORT_WORD} team-colour tiles')
        for h, img, label in menu_imgs: pl.slot(t, ent, h, img, label, show=(arc_name == IFACE), new=(arc_name == FE2IG))

    # 4. dynasty news art (College Football Revamped's FBS content)
    eb = E(IFACE, ESPNBG); t = pl.target('espnbackgrounds', eb, 'ESPNBACKGROUNDS slots 1, 2, 7, 9, 34, 35 (CFBR: playoff bracket, FBS conference logos, CFBR logo, playoff trophy, 247Sports, FBS coaches)')
    bg = eb.image((0x49e4a40d << 32) | 18)
    cards = {1: news_card(bg, 'PLAYOFF PICTURE', WORD, bracket_art(), 560),
             2: news_card(bg, 'CONFERENCE ROUNDUP', WORD, conference_grid(CONF_ORDER, cols=FE.get('newsGridColumns', 5)), 600),
             7: news_card(bg, None, None, d3_mark(760, 520), 700),
             9: news_card(bg, 'NATIONAL CHAMPIONSHIP', WORD, icon_from(mi, 67, 420), 420),
             34: news_card(bg, 'RECRUITING', WORD, icon_from(mi, 74, 420), 420),
             35: news_card(bg, 'COACHES', WORD, icon_from(mi, 52, 420), 420)}
    for sid, img in cards.items():
        img.save(os.path.join(out, 'preview', f'news_{sid}.png')); pl.slot(t, eb, (0x49e4a40d << 32) | sid, img, f'#{sid}')

    # 5. CFBR "LOADING IMAGE" placeholder
    cl = E(IFACE, CFBR_LOADING_APT); t = pl.target('cfbr-loading-placeholder', cl, 'Apt package with College Football Revamped\'s "LOADING IMAGE" placeholder (slot 8b1dc3891dea0009)')
    img = loading_placeholder(); img.save(os.path.join(out, 'preview', 'placeholder_loading_image.png'))
    pl.slot(t, cl, 0x8b1dc3891dea0009, img, 'LOADING IMAGE placeholder')

    # the same entries in the FCS mod drop (the base this copy was made from): record their sha too
    for t in pl.targets:
        try:
            raw, _ = read_entry(os.path.join(FCS_USRDIR, t['archive']), int(t['entry'], 16))
            s = sha256(raw); t['fcsModDropSha256'] = s
            if s not in t['replaces']: t['replaces'].append(s)
        except Exception as ex: t['fcsModDropSha256'] = f'not read: {ex}'

    man = {'format': 'zlib-dds', 'tool': 'tools/frontend/build_frontend.py', 'builtFrom': a.usrdir,
           'install': 'per target: replaceSlots(<copy>/<archive>, entry, slots) as in conferenceStep (installer/src/bgfa.ts); see INSTALL.md',
           'targets': pl.targets}
    json.dump(man, open(os.path.join(out, 'manifest.json'), 'w'), indent=1)
    paths = contact_sheets(pl.pairs, out) + contact_sheets(pl.new_pairs, out, prefix='contact_sheet_loading_v2', per=12)
    print(sum(len(t['slots']) for t in pl.targets), 'slots in', len(pl.targets), 'targets;', 'sheets:', *paths)

if __name__ == '__main__':
    main()
