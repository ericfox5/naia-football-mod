# Winged helmet (Michigan / Delaware / Princeton style) mask for helmet_stripe = wings.
# Source: the stock Michigan 2007 blue helmet's colour texture (same 1024x512 helmet layout as our donor), dumped to
# .build/uniforms/stock/MICHIG_HELMET_2007_BLUE_COL.png; the light wing pixels inside the shell become the mask.
# Output: <uniforms build dir>/template/helmet-wings.png (white = wing). Run after build-template.mjs.
# Usage: python make-wings-mask.py [<uniforms build dir>]   (default .build/uniforms; D2: .build/d2/uniforms)
from PIL import Image, ImageFilter
import os, sys
B = os.path.join(os.path.dirname(__file__), '..', '..', '.build', 'uniforms')
src = Image.open(os.path.join(B, 'stock', 'MICHIG_HELMET_2007_BLUE_COL.png')).convert('RGB')
T = sys.argv[1] if len(sys.argv) > 1 else B  # target build dir; the stock source stays in .build/uniforms
shell = Image.open(os.path.join(T, 'template', 'helmet-shell.png')).convert('L')
w, h = src.size; m = Image.new('L', (w, h), 0); px, sp, mp = src.load(), shell.load(), m.load()
for y in range(h):
    for x in range(w):
        r, g, b = px[x, y]
        if sp[x, y] > 127 and (r + g + b) / 3 > 150 and not (b > r + 40): mp[x, y] = 255
m = m.filter(ImageFilter.MedianFilter(5)).filter(ImageFilter.GaussianBlur(0.8))
m.save(os.path.join(T, 'template', 'helmet-wings.png')); print('wing pixels', sum(1 for v in m.getdata() if v > 127))
