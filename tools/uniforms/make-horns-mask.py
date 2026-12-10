# Ram-horn helmet mask for helmet_stripe = horns (Rams teams: Eric 2026-12-06, "like Colorado St (14Forever) and Rhode
# Island (FloridaMan FCS)"). Source: TheFloridaManCustoms' Rhode Island helmet colour texture from his FCS mod (his art
# may be used in our division mods, 2026-12-02), FCS_DLC_CAA/RHODEX_HELMET_2011_BLUE_big.ast, dumped (2048x1024, same
# helmet layout as our donor at twice the size) to .build/uniforms/stock/RHODEX_HELMET_2011_BLUE_COL.png.
# The light-blue horn pixels inside our shell mask become the mask. Output: .build/uniforms/template/helmet-horns.png
# (white = horn). Run after build-template.mjs; pass a division's uniforms build folder (e.g. .build/d2/uniforms) to
# write that division's template instead.
from PIL import Image, ImageFilter
import os, sys
STOCK = os.path.join(os.path.dirname(__file__), '..', '..', '.build', 'uniforms')
B = sys.argv[1] if len(sys.argv) > 1 else STOCK
shell = Image.open(os.path.join(B, 'template', 'helmet-shell.png')).convert('L'); w, h = shell.size
src = Image.open(os.path.join(STOCK, 'stock', 'RHODEX_HELMET_2011_BLUE_COL.png')).convert('RGB').resize((w, h), Image.LANCZOS)
HORN, BASE = (125, 175, 235), (37, 48, 77)
m = Image.new('L', (w, h), 0); px, sp, mp = src.load(), shell.load(), m.load()
for y in range(h):
    for x in range(w):
        p = px[x, y]
        dh = sum((a - b) ** 2 for a, b in zip(p, HORN)); db = sum((a - b) ** 2 for a, b in zip(p, BASE))
        if sp[x, y] > 127 and dh < db and dh < 60 ** 2: mp[x, y] = 255
m = m.filter(ImageFilter.MedianFilter(5)).filter(ImageFilter.GaussianBlur(0.8))
m.save(os.path.join(B, 'template', 'helmet-horns.png')); print(B, 'horn pixels', sum(1 for v in m.getdata() if v > 127))
