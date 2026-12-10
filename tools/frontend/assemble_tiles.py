# Assemble a 1280x768 picture from the four power-of-two tiles an Apt screen stores it in:
# 1024x512 at (0,0), 256x512 at (1024,0), 1024x256 at (0,512), 256x256 at (1024,512).
# usage: python -I assemble_tiles.py <tl.png 1024x512> <tr.png 256x512> <bl.png 1024x256> <br.png 256x256> <out.png>
import sys
from PIL import Image
tl, tr, bl, br, out = sys.argv[1:6]
c = Image.new('RGBA', (1280, 768))
for f, xy in ((tl, (0, 0)), (tr, (1024, 0)), (bl, (0, 512)), (br, (1024, 512))):
    c.paste(Image.open(f).convert('RGBA'), xy)
c.save(out)
