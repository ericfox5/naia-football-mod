# menu-tiles-naia.py: the two main-menu tiles (Dynasty = two coaches, Team Management = three jerseys) for NAIA Football,
# in the stitched-patch style of the D2 / D3 tiles. Flat art is drawn here and then run through
# d3-138-engine\frontend\patchify.py (thread texture, cream border, dark rim), then fitted to the slot brief
# (menu-tiles-original\README.txt: 1024x1024, art in an 860 px wide box, coaches y 139-885, jerseys y 250-773).
# The D2 / D3 coaches tiles are the owner's own portrait art; these coaches are generic figures (no real person),
# wearing the colours and the real logo of two NAIA programs.
#   python -I menu-tiles-naia.py      -> build\menu-tiles\adb9212f00000001.png, adb9212f00000007.png, review.jpg
import os, subprocess, sys, math
from PIL import Image, ImageDraw, ImageFont
B = '${NAIA_WORK}/build/menu-tiles'; os.makedirs(B + '/flat', exist_ok=True)
LOGOS = '${NAIA_WORK}/Rosters/naia-2026/logos'
PATCHIFY = '${ENGINE_TOOLS}/frontend/patchify.py'
S = 2   # supersample
def font(px, bold=True):
    for f in ('C:/Windows/Fonts/ROCKEB.TTF', 'C:/Windows/Fonts/rockb.ttf', 'C:/Windows/Fonts/ariblk.ttf', 'C:/Windows/Fonts/impact.ttf'):
        if os.path.exists(f): return ImageFont.truetype(f, px)
    raise SystemExit('no font')
def hexrgb(h): h = h.lstrip('#'); return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))
def shade(c, k): return tuple(max(0, min(255, int(v * k))) for v in c)
WHITE = (250, 248, 242)

def text_layer(txt, px, fill, edge, ew, squeeze=1.0):
    f = font(px); l, t, r, b = f.getbbox(txt); w, h = r - l + 2 * ew + 8, b - t + 2 * ew + 8
    im = Image.new('RGBA', (w, h), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    d.text((ew + 4 - l, ew + 4 - t), txt, font=f, fill=fill + (255,), stroke_width=ew, stroke_fill=edge + (255,))
    if squeeze != 1.0: im = im.resize((max(1, int(w * squeeze)), h), Image.LANCZOS)
    return im

def jersey(col, trim, name, num, numfill, numedge, W=520, H=600):
    """back of a jersey: body, sleeves with two stripes, collar, name bar, number"""
    W, H = W * S, H * S; im = Image.new('RGBA', (W, H), (0, 0, 0, 0)); d = ImageDraw.Draw(im); c = hexrgb(col); t = hexrgb(trim)
    x = lambda v: int(v * W); y = lambda v: int(v * H)
    body = [(x(.22), y(.04)), (x(.40), y(.0)), (x(.60), y(.0)), (x(.78), y(.04)), (x(1.0), y(.20)), (x(.93), y(.42)), (x(.80), y(.34)), (x(.80), y(1.0)), (x(.20), y(1.0)), (x(.20), y(.34)), (x(.07), y(.42)), (x(.0), y(.20))]
    d.polygon(body, fill=c + (255,))
    for side in (0, 1):          # sleeve stripes
        for k, (a, b) in enumerate(((.0, .20), (.035, .31))):
            p = [(x(a), y(b)), (x(a + .2), y(b + .14)), (x(a + .2 - .012), y(b + .14 + .045)), (x(a + .022), y(b + .06))]
            if side: p = [(W - px, py) for px, py in p]
            d.polygon(p, fill=(t if k == 0 else WHITE) + (255,))
    d.polygon(body, outline=shade(c, .55) + (255,))
    d.pieslice([x(.38), y(-.07), x(.62), y(.075)], 0, 180, fill=shade(c, .45) + (255,))      # neck opening
    d.arc([x(.36), y(-.085), x(.64), y(.09)], 0, 180, fill=t + (255,), width=int(.022 * W))
    nm = text_layer(name, int(.105 * H), WHITE if numfill != '#FFFFFF' and False else hexrgb(numfill), hexrgb(numedge), 0)
    if nm.width > x(.52): nm = nm.resize((x(.52), nm.height), Image.LANCZOS)
    im.alpha_composite(nm, ((W - nm.width) // 2, y(.15)))
    nb = text_layer(num, int(.47 * H), hexrgb(numfill), hexrgb(numedge), int(.012 * W))
    if nb.width > x(.56): nb = nb.resize((x(.56), nb.height), Image.LANCZOS)
    im.alpha_composite(nb, ((W - nb.width) // 2, y(.33)))
    return im

def coach(shirt, trim, skin, hair, logo, cap=None, headset=False, board=False, W=560, H=760):
    """generic coach bust: quarter-zip top in team colours with the team's logo on the chest"""
    W, H = W * S, H * S; im = Image.new('RGBA', (W, H), (0, 0, 0, 0)); d = ImageDraw.Draw(im); c = hexrgb(shirt); t = hexrgb(trim); sk = hexrgb(skin); hr = hexrgb(hair)
    x = lambda v: int(v * W); y = lambda v: int(v * H)
    # shoulders and torso
    d.polygon([(x(.02), y(1.0)), (x(.05), y(.66)), (x(.20), y(.555)), (x(.38), y(.52)), (x(.62), y(.52)), (x(.80), y(.555)), (x(.95), y(.66)), (x(.98), y(1.0))], fill=c + (255,))
    d.line([(x(.20), y(.565)), (x(.34), y(.70))], fill=t + (255,), width=int(.014 * W)); d.line([(x(.80), y(.565)), (x(.66), y(.70))], fill=t + (255,), width=int(.014 * W))
    d.polygon([(x(.40), y(.50)), (x(.60), y(.50)), (x(.56), y(.60)), (x(.44), y(.60))], fill=sk + (255,))                 # neck
    d.polygon([(x(.36), y(.515)), (x(.50), y(.64)), (x(.44), y(.66)), (x(.33), y(.56))], fill=shade(c, .78) + (255,))     # collar
    d.polygon([(x(.64), y(.515)), (x(.50), y(.64)), (x(.56), y(.66)), (x(.67), y(.56))], fill=shade(c, .78) + (255,))
    d.line([(x(.50), y(.64)), (x(.50), y(.80))], fill=shade(c, .5) + (255,), width=int(.012 * W))                          # zip
    # head
    d.ellipse([x(.30), y(.16), x(.70), y(.555)], fill=sk + (255,))
    d.ellipse([x(.265), y(.30), x(.325), y(.41)], fill=shade(sk, .93) + (255,)); d.ellipse([x(.675), y(.30), x(.735), y(.41)], fill=shade(sk, .93) + (255,))   # ears
    if cap:
        cc = hexrgb(cap)
        d.pieslice([x(.285), y(.085), x(.715), y(.50)], 180, 360, fill=cc + (255,))
        d.polygon([(x(.27), y(.285)), (x(.73), y(.285)), (x(.80), y(.325)), (x(.20), y(.325))], fill=shade(cc, .75) + (255,))          # bill
        d.rectangle([x(.30), y(.27), x(.70), y(.292)], fill=shade(cc, .88) + (255,))
    else:
        d.pieslice([x(.285), y(.12), x(.715), y(.46)], 180, 360, fill=hr + (255,))
        d.polygon([(x(.30), y(.29)), (x(.33), y(.235)), (x(.67), y(.235)), (x(.70), y(.29))], fill=sk + (255,))
        d.rectangle([x(.285), y(.285), x(.32), y(.34)], fill=hr + (255,)); d.rectangle([x(.68), y(.285), x(.715), y(.34)], fill=hr + (255,))
    dark = (45, 38, 36)
    for ex in (.41, .59):                                                                                               # eyes and brows
        d.ellipse([x(ex - .022), y(.365), x(ex + .022), y(.39)], fill=dark + (255,))
        d.line([(x(ex - .04), y(.345)), (x(ex + .04), y(.34))], fill=shade(hr, .8) + (255,), width=int(.011 * W))
    d.line([(x(.50), y(.385)), (x(.485), y(.445)), (x(.515), y(.45))], fill=shade(sk, .72) + (255,), width=int(.008 * W))  # nose
    d.arc([x(.42), y(.44), x(.58), y(.51)], 20, 160, fill=shade(sk, .5) + (255,), width=int(.010 * W))                    # mouth
    if headset:
        g = (38, 38, 42)
        d.arc([x(.25), y(.10), x(.75), y(.52)], 185, 355, fill=g + (255,), width=int(.03 * W))
        d.rounded_rectangle([x(.215), y(.27), x(.325), y(.44)], radius=int(.03 * W), fill=g + (255,)); d.rounded_rectangle([x(.675), y(.27), x(.785), y(.44)], radius=int(.03 * W), fill=g + (255,))
        d.line([(x(.27), y(.43)), (x(.30), y(.50)), (x(.41), y(.515))], fill=g + (255,), width=int(.014 * W)); d.ellipse([x(.39), y(.495), x(.45), y(.535)], fill=g + (255,))
    if os.path.exists(logo):                                                                                             # chest logo (the real file)
        lg = Image.open(logo).convert('RGBA'); lg = lg.crop(lg.getbbox()); k = min(x(.17) / lg.width, y(.13) / lg.height); lg = lg.resize((max(1, int(lg.width * k)), max(1, int(lg.height * k))), Image.LANCZOS)
        im.alpha_composite(lg, (x(.71) - lg.width // 2, y(.76) - lg.height // 2))
    if board:                                                                                                            # play sheet
        bx = Image.new('RGBA', (x(.30), y(.25)), (0, 0, 0, 0)); bd = ImageDraw.Draw(bx)
        bd.rounded_rectangle([0, 0, bx.width - 1, bx.height - 1], radius=int(.02 * W), fill=(240, 236, 224, 255), outline=(120, 110, 100, 255), width=int(.006 * W))
        ink = (40, 90, 60, 255); u = bx.width / 10
        for (cx, cy) in ((2.5, 2.5), (5, 2), (7.5, 2.5), (3.5, 5)): bd.line([(cx * u - u * .5, cy * u - u * .5), (cx * u + u * .5, cy * u + u * .5)], fill=ink, width=int(.008 * W)); bd.line([(cx * u - u * .5, cy * u + u * .5), (cx * u + u * .5, cy * u - u * .5)], fill=ink, width=int(.008 * W))
        for (cx, cy) in ((3, 8), (5, 8.4), (7, 8), (6.2, 5.6)): bd.ellipse([cx * u - u * .5, cy * u - u * .5, cx * u + u * .5, cy * u + u * .5], outline=ink, width=int(.008 * W))
        bd.line([(5 * u, 7.6 * u), (5.6 * u, 4.4 * u), (8 * u, 3.8 * u)], fill=ink, width=int(.008 * W))
        bx = bx.rotate(-9, expand=True, resample=Image.BICUBIC); im.alpha_composite(bx, (x(.13), y(.72)))
        d = ImageDraw.Draw(im); d.ellipse([x(.20), y(.90), x(.36), y(1.02)], fill=sk + (255,))                           # hand
    return im

def patch(flat, out, box_w, y0, y1):
    flat.save(out + '.flat.png'); tmp = out + '.patch.png'
    subprocess.run([sys.executable, '-I', PATCHIFY, out + '.flat.png', tmp, '1024'], check=True)
    p = Image.open(tmp).convert('RGBA'); bb = p.getbbox(); p = p.crop(bb); k = min(box_w / p.width, (y1 - y0) / p.height)
    p = p.resize((int(p.width * k), int(p.height * k)), Image.LANCZOS); tile = Image.new('RGBA', (1024, 1024), (0, 0, 0, 0))
    tile.alpha_composite(p, ((1024 - p.width) // 2, y0 + (y1 - y0 - p.height) // 2)); tile.save(out); os.remove(tmp); return tile

# Team Management: Keiser (navy), Grand View (red), College of Idaho (purple); names and numbers from the 2026 rosters
j1 = jersey('#002D62', '#7BAFD4', 'EKECHI', '7', '#FFFFFF', '#7BAFD4'); j2 = jersey('#D01B35', '#111111', 'BROOKS', '8', '#FFFFFF', '#111111'); j3 = jersey('#3F2A55', '#F2C75C', 'VEHMEYER', '3', '#FFFFFF', '#F2C75C')
flat = Image.new('RGBA', (1500 * S, 900 * S), (0, 0, 0, 0))
flat.alpha_composite(j1.rotate(7, expand=True, resample=Image.BICUBIC), (10 * S, 20 * S)); flat.alpha_composite(j3.rotate(-7, expand=True, resample=Image.BICUBIC), (700 * S, 20 * S)); flat.alpha_composite(j2, (385 * S, 215 * S))
flat = flat.crop(flat.getbbox()).resize((flat.getbbox()[2] - flat.getbbox()[0]) and tuple(v // S for v in flat.crop(flat.getbbox()).size), Image.LANCZOS)
t2 = patch(flat, B + '/adb9212f00000007.png', 860, 250, 773)

# Dynasty: two generic coaches in Grand View and Morningside colours with the real logos
c1 = coach('#D01B35', '#FFFFFF', '#D9A57E', '#5A4636', LOGOS + '/grand-view.png', cap='#D01B35'); c2 = coach('#7C2529', '#FFFFFF', '#B98360', '#2B2420', LOGOS + '/morningside.png', headset=True, board=True)
flat = Image.new('RGBA', (1060 * S, 780 * S), (0, 0, 0, 0)); flat.alpha_composite(c2, (480 * S, 15 * S)); flat.alpha_composite(c1, (10 * S, 0))
bb = flat.getbbox(); flat = flat.crop(bb); flat = flat.resize(tuple(v // S for v in flat.size), Image.LANCZOS)
t1 = patch(flat, B + '/adb9212f00000001.png', 860, 139, 885)

# review sheet: NAIA tiles above the D2 tiles for comparison of style and size
ref = '${ENGINE_TOOLS}/frontend/menu-tiles/D2/'
sheet = Image.new('RGB', (1024, 1024), (58, 60, 72))
for i, im in enumerate((t1, t2, Image.open(ref + 'adb9212f00000001.png').convert('RGBA'), Image.open(ref + 'adb9212f00000007.png').convert('RGBA'))):
    im = im.resize((512, 512), Image.LANCZOS); sheet.paste(im, ((i % 2) * 512, (i // 2) * 512), im)
d = ImageDraw.Draw(sheet); f = ImageFont.truetype('C:/Windows/Fonts/arial.ttf', 20); d.text((10, 8), 'NAIA (new)', fill=(255, 255, 255), font=f); d.text((10, 520), 'D2 (owner art, for comparison)', fill=(255, 255, 255), font=f)
sheet.save(B + '/review.jpg', quality=90); print('done')
