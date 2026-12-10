# Trophy pictures for the game's TROPHYLOGOS swappable (256x256 DXT3, transparent background).
#   ncaa_trophy(short, long)  an original drawing of the NCAA team-championship trophy design all three divisions receive
#                             (research: FCS\Rosters\championship-trophies-research.md): tall red-brown wood slab, domed
#                             gold disc (our division mark, not the NCAA wordmark), arched window with a printed glass
#                             panel, gold side rods, tiered oval wood base with a black NATIONAL CHAMPION plate.
#   award(icon, plaque=None)  one of Eric's award icons, plaque repainted with new text when asked.
#   fit256(im)                trimmed, scaled to 248 px and bottom-aligned on the 256 canvas like the stock pictures.
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter

BAHN = r'C:\Windows\Fonts\bahnschrift.ttf'
SERIF = r'C:\Windows\Fonts\timesbd.ttf'   # lining figures (Georgia's old-style 2 shrinks in 'D2')

def bahn(size, style='Bold'):
    f = ImageFont.truetype(BAHN, size)
    try: f.set_variation_by_name(style)
    except Exception: pass
    return f

def lerp(a, b, t): return tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(len(a)))

GOLD = [(96, 62, 12), (168, 120, 34), (226, 184, 82), (255, 238, 168), (214, 168, 64), (140, 96, 24)]
def gold_at(t):
    """Polished-gold ramp across a cylinder (t 0..1, left to right): dark edge, bright highlight left of centre."""
    stops = [0.0, 0.18, 0.36, 0.46, 0.7, 1.0]
    for i in range(len(stops) - 1):
        if t <= stops[i + 1]: return lerp(GOLD[i], GOLD[i + 1], (t - stops[i]) / (stops[i + 1] - stops[i]))
    return GOLD[-1]

def wood_tex(w, h, seed=1, base=(112, 34, 22), dark=(58, 14, 10), light=(150, 58, 36)):
    """Glossy cherry/mahogany: vertical grain streaks, a soft highlight band left of centre, darker right side."""
    rng = np.random.default_rng(seed)
    x = np.linspace(0, 1, w)[None, :]
    streak = np.cumsum(rng.normal(0, 1, (1, w)), axis=1); streak = (streak - streak.min()) / (np.ptp(streak) + 1e-6)
    grain = 0.12 * (streak - 0.5) + 0.05 * rng.normal(0, 1, (h, w)).cumsum(axis=0) / np.sqrt(np.arange(1, h + 1))[:, None]
    shade = 0.75 + 0.55 * np.exp(-((x - 0.3) / 0.16) ** 2) - 0.35 * x
    t = np.clip(shade + grain, 0, 1.6)[..., None]
    b, d, l = (np.array(c, float) for c in (base, dark, light))
    rgb = np.where(t < 1, d + (b - d) * t, b + (l - b) * np.clip(t - 1, 0, 1) / 0.6)
    a = np.full((h, w, 1), 255.0)
    return Image.fromarray(np.concatenate([np.clip(rgb, 0, 255), a], axis=2).astype(np.uint8), 'RGBA')

def rod(w, h):
    arr = np.zeros((h, w, 4), np.uint8)
    for x in range(w): arr[:, x, :3] = gold_at(x / max(1, w - 1)); arr[:, x, 3] = 255
    return Image.fromarray(arr, 'RGBA')

def disc(d, mark):
    """Domed gold medallion with the division mark embossed."""
    S = d; im = Image.new('RGBA', (S, S)); arr = np.zeros((S, S, 4), np.float32)
    yy, xx = np.mgrid[0:S, 0:S]; cx = cy = (S - 1) / 2; r = np.hypot(xx - cx, yy - cy) / (S / 2)
    lx, ly = (xx - cx * 0.7) / S, (yy - cy * 0.6) / S          # light from upper left
    dome = np.clip(1 - 2.2 * np.hypot(lx, ly), 0, 1)
    rim = (r > 0.86) & (r <= 1)
    t = np.where(rim, 0.28 + 0.4 * (1 - (yy / S)), 0.2 + 0.75 * dome)
    for i, c in enumerate(np.array([gold_at(min(0.46, v * 0.46)) for v in np.linspace(0, 1, 256)], np.float32).T):
        arr[..., i] = c[np.clip((t * 255).astype(int), 0, 255)]
    arr[..., 3] = np.where(r <= 1, 255, 0)
    im = Image.fromarray(arr.astype(np.uint8), 'RGBA').filter(ImageFilter.SMOOTH)
    # embossed mark: dark offset + bright face
    f = bahn(int(S * (0.5 if len(mark) <= 2 else 0.36)), 'Bold Condensed')
    lay = Image.new('RGBA', (S, S)); dr = ImageDraw.Draw(lay)
    bb = dr.textbbox((0, 0), mark, font=f); tw, th = bb[2] - bb[0], bb[3] - bb[1]; ox, oy = (S - tw) / 2 - bb[0], (S - th) / 2 - bb[1]
    dr.text((ox + S * 0.012, oy + S * 0.016), mark, font=f, fill=(90, 58, 10, 235))
    dr.text((ox, oy), mark, font=f, fill=(255, 232, 150, 255))
    lay = lay.transform(lay.size, Image.AFFINE, (1, 0.18, -S * 0.09, 0, 1, 0), resample=Image.BICUBIC)  # italic lean
    im.alpha_composite(lay)
    ring = ImageDraw.Draw(im); ring.ellipse((S * 0.06, S * 0.06, S * 0.94, S * 0.94), outline=(120, 82, 18, 200), width=max(2, S // 60))
    return im

def ncaa_trophy(mark, long_word, line2='FOOTBALL CHAMPIONSHIP', SZ=1024):
    """The current (fall 2017-) NCAA team-championship trophy design, drawn at SZ x SZ (transparent)."""
    K = SZ / 1024; P = lambda v: round(v * K)
    im = Image.new('RGBA', (SZ, SZ)); cx = SZ // 2
    top, base_top, bottom = P(40), P(800), P(1012)
    sb, st = P(300), P(258)                                    # slab bottom / top width
    H = base_top - top
    # ---- base: three oval tiers, gold rim on the lowest
    def tier(y0, y1, w, seed, cap=None):
        t = wood_tex(w, y1 - y0, seed=seed); m = Image.new('L', t.size, 0); md = ImageDraw.Draw(m)
        e = max(4, (y1 - y0) // 4)
        md.rectangle((0, e // 2, w - 1, y1 - y0 - e // 2), fill=255); md.ellipse((0, y1 - y0 - e, w - 1, y1 - y0 - 1), fill=255); md.ellipse((0, 0, w - 1, e), fill=255)
        t.putalpha(m); im.alpha_composite(t, (cx - w // 2, y0))
        top_face = Image.new('RGBA', (w, e)); ImageDraw.Draw(top_face).ellipse((0, 0, w - 1, e - 1), fill=cap or (150, 62, 40, 255))
        im.alpha_composite(top_face, (cx - w // 2, y0))
    tier(P(948), bottom, P(450), 7)
    rim = Image.new('RGBA', (P(452), P(14))); ra = rod(P(452), P(14)); rm = Image.new('L', ra.size, 0); ImageDraw.Draw(rm).rounded_rectangle((0, 0, ra.width - 1, ra.height - 1), radius=P(6), fill=255); ra.putalpha(rm)
    tier(P(860), P(958), P(410), 5)
    im.alpha_composite(ra, (cx - ra.width // 2, P(944)))
    tier(base_top - P(8), P(872), P(330), 3)
    # black plate on the middle tier
    pw, ph = P(270), P(46); plate = Image.new('RGBA', (pw, ph)); pd = ImageDraw.Draw(plate)
    pd.rounded_rectangle((0, 0, pw - 1, ph - 1), radius=P(4), fill=(14, 14, 16, 255), outline=(200, 160, 70, 255), width=max(1, P(3)))
    f = bahn(P(26), 'SemiBold Condensed'); bb = pd.textbbox((0, 0), 'NATIONAL CHAMPION', font=f)
    pd.text(((pw - (bb[2] - bb[0])) / 2 - bb[0], (ph - (bb[3] - bb[1])) / 2 - bb[1]), 'NATIONAL CHAMPION', font=f, fill=(232, 194, 96, 255))
    im.alpha_composite(plate, (cx - pw // 2, P(886)))
    # ---- slab: tapered, bevelled, with the arched window cut out
    slab = wood_tex(sb, H, seed=11)
    m = Image.new('L', (sb, H), 0); md = ImageDraw.Draw(m)
    inset = (sb - st) // 2; md.polygon([(inset, 0), (sb - 1 - inset, 0), (sb - 1, H - 1), (0, H - 1)], fill=255)
    ww = P(152); wy0 = round(H * 0.42); r = ww // 2
    win = Image.new('L', (sb, H), 0); wd = ImageDraw.Draw(win)
    wd.ellipse((sb // 2 - r, wy0, sb // 2 + r, wy0 + ww), fill=255); wd.rectangle((sb // 2 - r, wy0 + r, sb // 2 + r, H), fill=255)
    slab.putalpha(Image.fromarray(np.minimum(np.array(m), 255 - np.array(win)).astype(np.uint8)))
    # bevel: light left edge, dark right edge
    bev = Image.new('RGBA', (sb, H)); bd = ImageDraw.Draw(bev)
    bd.line([(inset, 0), (0, H - 1)], fill=(200, 110, 80, 170), width=max(2, P(6))); bd.line([(sb - 1 - inset, 0), (sb - 1, H - 1)], fill=(30, 6, 4, 200), width=max(2, P(7)))
    bd.line([(inset, 1), (sb - 1 - inset, 1)], fill=(190, 100, 70, 150), width=max(1, P(3)))
    bev.putalpha(Image.fromarray(np.minimum(np.array(bev.getchannel('A')), np.array(slab.getchannel('A')))))
    # glass panel behind the window
    glass = Image.new('RGBA', (sb, H)); g = np.zeros((H, sb, 4), np.float32)
    yy, xx = np.mgrid[0:H, 0:sb]
    g[..., 0], g[..., 1], g[..., 2] = 22 + 10 * (xx / sb), 26 + 10 * (xx / sb), 34 + 12 * (xx / sb)
    g[..., 3] = np.array(win, np.float32) * 0.96
    glass = Image.fromarray(g.astype(np.uint8), 'RGBA')
    gd = ImageDraw.Draw(glass)
    # printed panel: long word, big mark, a football, the championship line
    def centre_text(y, s, f, fill=(245, 245, 245, 255)):
        bb = gd.textbbox((0, 0), s, font=f); gd.text((sb / 2 - (bb[2] - bb[0]) / 2 - bb[0], y - bb[1]), s, font=f, fill=fill)
        return bb[3] - bb[1]
    y = wy0 + round(r * 0.7)
    y += centre_text(y, long_word.upper(), bahn(P(19), 'SemiBold Condensed')) + P(14)
    fm = bahn(P(92 if len(mark) <= 2 else 62), 'Bold Condensed'); y += centre_text(y, mark, fm) + P(18)
    fbw, fbh = P(70), P(36); gd.ellipse((sb / 2 - fbw / 2, y, sb / 2 + fbw / 2, y + fbh), outline=(245, 245, 245, 255), width=max(2, P(4)))
    gd.line((sb / 2 - P(14), y + fbh / 2, sb / 2 + P(14), y + fbh / 2), fill=(245, 245, 245, 255), width=max(1, P(3)))
    for k in range(-2, 3): gd.line((sb / 2 + k * P(6), y + fbh / 2 - P(5), sb / 2 + k * P(6), y + fbh / 2 + P(5)), fill=(245, 245, 245, 255), width=max(1, P(2)))
    y += fbh + P(18)
    for part in line2.split(' ', 1): y += centre_text(y, part, bahn(P(17), 'SemiBold Condensed')) + P(8)
    # glass sheen
    sheen = Image.new('RGBA', (sb, H)); sd = ImageDraw.Draw(sheen)
    sd.polygon([(sb // 2 - r, wy0 + r * 2), (sb // 2 - r + P(26), wy0 + r), (sb // 2 + r * 0.2, H), (sb // 2 - r, H)], fill=(255, 255, 255, 26))
    sheen.putalpha(Image.fromarray(np.minimum(np.array(sheen.getchannel('A')), np.array(win)).astype(np.uint8)))
    glass.alpha_composite(sheen)
    body = Image.new('RGBA', (sb, H)); body.alpha_composite(glass); body.alpha_composite(slab); body.alpha_composite(bev)
    # gold disc ~20% down
    dd = round(st * 0.74); body.alpha_composite(disc(dd, mark), (sb // 2 - dd // 2, round(H * 0.2) - dd // 2))
    im.alpha_composite(body, (cx - sb // 2, top))
    # gold side rods from the base up to the bottom of the disc
    rw = P(24); ry0 = top + round(H * 0.2) + dd // 2 - P(10); rh = base_top - ry0
    for side in (-1, 1):
        x = cx + side * (sb // 2 + P(4)) - (rw // 2 if side > 0 else rw - rw // 2)
        x = cx - sb // 2 - rw + P(6) if side < 0 else cx + sb // 2 - P(6)
        im.alpha_composite(rod(rw, rh), (x, ry0))
        cap = Image.new('RGBA', (rw + P(6), rw + P(6))); ImageDraw.Draw(cap).ellipse((0, 0, cap.width - 1, cap.height - 1), fill=gold_at(0.42))
        im.alpha_composite(cap, (x - P(3), ry0 - P(10)))
    # contact shadow under the base
    sh = Image.new('RGBA', (SZ, SZ)); ImageDraw.Draw(sh).ellipse((cx - P(240), bottom - P(16), cx + P(240), bottom + P(10)), fill=(0, 0, 0, 90))
    sh = sh.filter(ImageFilter.GaussianBlur(P(6))); out = Image.new('RGBA', (SZ, SZ)); out.alpha_composite(sh); out.alpha_composite(im)
    return out

# ---- award icons ------------------------------------------------------------------------------------------------------
def find_plaque(im):
    """Bounding box of the brass name plate on an icon's wood base: the largest brass-coloured, nearly rectangular blob in
    the lower 45%. None when the icon has no plate."""
    a = np.array(im.convert('RGBA')).astype(int); H, W = a.shape[:2]
    r, g, b, al = a[..., 0], a[..., 1], a[..., 2], a[..., 3]
    # brass: warm, green well above the wood's, blue far below green (wood has blue close to green)
    brass = (al > 200) & (r > 85) & (g > 0.6 * r) & (b < 0.68 * g) & (r - b > 35)
    brass[: int(H * 0.55)] = False
    opaque = al > 200
    def runs(v, gap):
        """Runs of True, bridging gaps of up to `gap` (engraved letters punch holes in a plate)."""
        out, s, last = [], None, None
        for i, on in enumerate(v):
            if on:
                if s is None: s = i
                elif i - last > gap + 1: out.append((s, last + 1)); s = i
                last = i
        if s is not None: out.append((s, last + 1))
        return out
    best, fw = None, max(4, int(W * 0.03))
    for y0, y1 in runs(brass.sum(axis=1) > W * 0.06, gap=int(H * 0.008)):
        if y1 - y0 < H * 0.03: continue
        for x0, x1 in runs(brass[y0:y1].mean(axis=0) > 0.4, gap=int(W * 0.01)):
            w, h = x1 - x0, y1 - y0
            if w < W * 0.12 or w / h < 1.6 or brass[y0:y1, x0:x1].mean() < 0.5: continue
            flanks = [np.s_[y0:y1, max(0, x0 - fw):x0], np.s_[y0:y1, x1:x1 + fw]]
            if not all(opaque[f].size and opaque[f].mean() > 0.8 and brass[f].mean() < 0.3 for f in flanks): continue   # wood on both sides
            if best is None or w * h > best[2] * best[3]: best = (x0, y0, w, h)
    return best

def plaque_image(w, h, lines, base=(196, 160, 92), ink=(56, 38, 18)):
    """A brass plate with bevel, four rivets and engraved serif capitals, auto-fitted (one or two lines)."""
    S = 4; W, Hh = w * S, h * S
    arr = np.zeros((Hh, W, 4), np.float32); y = np.linspace(0, 1, Hh)[:, None]; x = np.linspace(0, 1, W)[None, :]
    tone = 1.12 - 0.3 * y + 0.06 * np.sin(x * 40) * 0.2 + 0.08 * np.exp(-((x - 0.35) / 0.25) ** 2)
    for i in range(3): arr[..., i] = np.clip(base[i] * tone, 0, 255)
    arr[..., 3] = 255
    im = Image.fromarray(arr.astype(np.uint8), 'RGBA'); d = ImageDraw.Draw(im)
    bw = max(2, round(min(W, Hh) * 0.05))
    d.rectangle((0, 0, W - 1, Hh - 1), outline=(112, 82, 36, 255), width=bw)
    d.rectangle((bw, bw, W - 1 - bw, Hh - 1 - bw), outline=(236, 206, 140, 200), width=max(1, bw // 2))
    rv = max(2, round(Hh * 0.06))
    for px, py in ((bw * 2.2, bw * 2.2), (W - bw * 2.2, bw * 2.2), (bw * 2.2, Hh - bw * 2.2), (W - bw * 2.2, Hh - bw * 2.2)):
        d.ellipse((px - rv, py - rv, px + rv, py + rv), fill=(120, 90, 40, 255), outline=(240, 214, 150, 255))
    pad_x, pad_y = W * 0.09, Hh * 0.14; aw, ah = W - 2 * pad_x, Hh - 2 * pad_y
    n = len(lines); size = int(ah / n * 0.82)
    while size > 6:
        f = ImageFont.truetype(SERIF, size)
        boxes = [d.textbbox((0, 0), s, font=f) for s in lines]
        if max(bb[2] - bb[0] for bb in boxes) <= aw and sum(bb[3] - bb[1] for bb in boxes) + (n - 1) * size * 0.25 <= ah: break
        size -= 2
    total = sum(bb[3] - bb[1] for bb in boxes) + (n - 1) * size * 0.25; yy = (Hh - total) / 2
    for s, bb in zip(lines, boxes):
        tx = (W - (bb[2] - bb[0])) / 2 - bb[0]
        d.text((tx + S * 0.6, yy - bb[1] + S * 0.6), s, font=f, fill=(250, 228, 170, 150))   # lower highlight of the cut
        d.text((tx, yy - bb[1]), s, font=f, fill=ink + (255,))
        yy += (bb[3] - bb[1]) + size * 0.25
    return im.resize((w, h), Image.LANCZOS)

def award(path, plaque=None, gold=False, box=None, etch_box=None, etch_text=None):
    im = Image.open(path).convert('RGBA')
    if gold: im = goldify(im)
    if etch_box: im = etch(im, etch_box, etch_text or '')
    if plaque:
        box = tuple(box) if box else find_plaque(im)
        if box is None:   # no plate (e.g. a tower with a medallion): add one on the base front
            a = np.array(im.getchannel('A')); ys = np.where(a.max(axis=1) > 0)[0]; bot = ys.max()
            row = np.where(a[bot - 40] > 0)[0]; bw = row.max() - row.min()
            w, h = int(bw * 0.7), int(bw * 0.2); box = ((row.min() + row.max()) // 2 - w // 2, bot - 40 - h // 2 - int(bw * 0.04), w, h)
        x, y, w, h = box; grow = max(2, h // 10)
        im.alpha_composite(plaque_image(w + 2 * grow, h + 2 * grow, plaque.split('|')), (x - grow, y - grow))
    return im

def goldify(im, top=0.36):
    """Turns the bronze in the top part of a picture gold (Harlon Hill's gold football on a tower); wood and base stay."""
    a = np.array(im).astype(np.float32); r, g, b = a[..., 0], a[..., 1], a[..., 2]
    ys = np.where(a[..., 3].max(axis=1) > 0)[0]; cut = ys.min() + top * (ys.max() - ys.min())
    bronze = (g > 0.55 * r) & (r > 60) & (b < g) & (np.arange(a.shape[0])[:, None] < cut)
    lum = (0.3 * r + 0.59 * g + 0.11 * b) / 255
    ramp = np.array([gold_at(min(0.46, v * 0.5)) for v in np.linspace(0, 1, 256)], np.float32)
    idx = np.clip((lum * 1.25 * 255).astype(int), 0, 255)
    for i in range(3): a[..., i] = np.where(bronze, ramp[idx, i], a[..., i])
    return Image.fromarray(a.astype(np.uint8), 'RGBA')

def fit256(im, height=248):
    im = im.crop(im.getchannel('A').getbbox())
    s = min(height / im.height, 252 / im.width); im = im.resize((max(1, round(im.width * s)), max(1, round(im.height * s))), Image.LANCZOS)
    c = Image.new('RGBA', (256, 256)); c.alpha_composite(im, ((256 - im.width) // 2, 256 - im.height - 4)); return c

def etch(im, box, text):
    """Crystal awards: clears an etched picture inside the ellipse `box` (x0, y0, x1, y1) by diffusing the surrounding glass
    into it, then frosts `text` (the division mark) into the cleared spot."""
    x0, y0, x1, y1 = box; m = 24
    a = np.array(im).astype(np.float32); sub = a[y0 - m:y1 + m, x0 - m:x1 + m].copy(); h, w = sub.shape[:2]
    yy, xx = np.mgrid[0:h, 0:w]; cx, cy, rx, ry = w / 2, h / 2, (x1 - x0) / 2, (y1 - y0) / 2
    hole = ((xx - cx) / rx) ** 2 + ((yy - cy) / ry) ** 2 <= 1.0
    valid = (~hole).astype(np.float32)
    def box_blur(v, k=5):
        p = np.pad(v, ((k, k), (k, k)) + ((0, 0),) * (v.ndim - 2), mode='edge'); c = p.cumsum(0).cumsum(1)
        c = np.pad(c, ((1, 0), (1, 0)) + ((0, 0),) * (v.ndim - 2))
        return (c[2 * k + 1:, 2 * k + 1:] - c[:-2 * k - 1, 2 * k + 1:] - c[2 * k + 1:, :-2 * k - 1] + c[:-2 * k - 1, :-2 * k - 1]) / (2 * k + 1) ** 2
    rgb = sub[..., :3] * valid[..., None]; vv = valid.copy()
    for _ in range(80):
        num, den = box_blur(rgb), box_blur(vv)[..., None]
        fill = num / np.maximum(den, 1e-6)
        rgb = np.where(hole[..., None], fill * (den > 1e-3), sub[..., :3]); vv = np.where(hole, (den[..., 0] > 1e-3).astype(np.float32), 1.0)
        rgb = rgb * vv[..., None]
    sub[..., :3] = np.where(hole[..., None], rgb, sub[..., :3])
    a[y0 - m:y1 + m, x0 - m:x1 + m] = sub
    out = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8), 'RGBA')
    # frosted text: soft white glow + brighter face, clipped to the glass's own alpha
    S = 2; lay = Image.new('L', ((x1 - x0) * S, (y1 - y0) * S), 0); d = ImageDraw.Draw(lay)
    size = int((y1 - y0) * S * 0.85)
    while size > 8:
        f = bahn(size, 'Bold Condensed'); bb = d.textbbox((0, 0), text, font=f)
        if bb[2] - bb[0] <= (x1 - x0) * S * 0.8: break
        size -= 4
    d.text(((lay.width - (bb[2] - bb[0])) / 2 - bb[0], (lay.height - (bb[3] - bb[1])) / 2 - bb[1]), text, font=f, fill=255)
    lay = lay.resize((x1 - x0, y1 - y0), Image.LANCZOS)
    glow = lay.filter(ImageFilter.GaussianBlur(5)).point(lambda v: v * 0.55)
    face = Image.merge('RGBA', [Image.new('L', lay.size, 244), Image.new('L', lay.size, 246), Image.new('L', lay.size, 250), lay.point(lambda v: v * 0.82)])
    g = Image.merge('RGBA', [Image.new('L', lay.size, 255)] * 3 + [glow])
    out.alpha_composite(g, (x0, y0)); out.alpha_composite(face, (x0, y0))
    return out
