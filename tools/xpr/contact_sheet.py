"""contact_sheet.py: one PNG showing every texture of the built set. usage: python -I contact_sheet.py <previews dir> <out.png>"""
import sys, os
from PIL import Image, ImageDraw
d, out = sys.argv[1], sys.argv[2]
def tile(name, w, rotate=False):
    im = Image.open(os.path.join(d, name + '.png')).convert('RGBA')
    if rotate: im = im.rotate(90, expand=True)
    im = im.resize((w, max(1, round(im.size[1] * w / im.size[0]))), Image.LANCZOS)
    bg = Image.new('RGBA', im.size, (110, 110, 110, 255)); bg.alpha_composite(im); return bg.convert('RGB')
rows = []
for c, label in [('ORNG', 'Home: orange jersey'), ('WHITE', 'Away: white jersey'), ('BLACKX', 'Alternate: black jersey')]:
    s = f'OLDDOM_JERSEY_2013_{c}'
    rows.append((label, [tile(s + '_JERSEYBAKED_COL', 300), tile(s + '_SEAM_JERSEYBAKED_NORM', 300)],
                 [tile(s + '_NUMS_DECAL', 1000, True), tile(s + '_NAME_DECAL', 1000, True)]))
W = 1700; sheet = []
for label, left, right in rows:
    h = max(left[0].size[1], sum(r.size[1] + 8 for r in right)); im = Image.new('RGB', (W, h + 30), (30, 30, 30)); dr = ImageDraw.Draw(im)
    dr.text((8, 6), label, fill=(255, 255, 255)); x = 8
    for t in left: im.paste(t, (x, 30)); x += t.size[0] + 8
    y = 30
    for t in right: im.paste(t, (x, y)); y += t.size[1] + 8
    sheet.append(im)
for label, names, w in [('Helmets: black (Home/Away) and orange (alternate), 2048x1024 colour + bumper (grey = alpha 0 decal mask, logos are white-on-orange-outline WP in colour)', ['OLDDOM_HELMET_2013_BLACK_HELMETBAKED_COL', 'OLDDOM_HELMET_2013_ORANG_HELMETBAKED_COL', 'OLDDOM_HELMET_2013_BLACK_HELMETRIDDELLBAKED_COL'], [640, 640, 320]),
                        ('Pants: white (Home), black (Away), orange (alternate), shared normal', ['OLDDOM_PANTSX_2013_WHITE_PANTSBAKED_COL', 'OLDDOM_PANTSX_2013_BLACKX_PANTSBAKED_COL', 'OLDDOM_PANTSX_2013_ORNG_PANTSBAKED_COL', 'OLDDOM_PANTSX_2013_ORNG_PANTSBAKED_NORM'], [400, 400, 400, 400]),
                        ('Menu logo (512x512 DXT5)', ['WPU_MENU_LOGO'], [300])]:
    ts = [tile(n, w_) for n, w_ in zip(names, w)]
    im = Image.new('RGB', (W, max(t.size[1] for t in ts) + 30), (30, 30, 30)); dr = ImageDraw.Draw(im); dr.text((8, 6), label, fill=(255, 255, 255)); x = 8
    for t in ts: im.paste(t, (x, 30)); x += t.size[0] + 8
    sheet.append(im)
H = sum(s.size[1] for s in sheet); cs = Image.new('RGB', (W, H)); y = 0
for s in sheet: cs.paste(s, (0, y)); y += s.size[1]
cs.save(out); print(out, cs.size)
