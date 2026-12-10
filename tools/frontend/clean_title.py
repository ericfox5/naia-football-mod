# Builds the clean title-screen base (1280x768) from the stock NCAA Football 14 Press Start screen (qkl_interface
# entry 551168aabc8ba5cf slots c40388e4d8d0000b..e, which the FCS mod did not touch): the two school marks in the
# corners (Ohio State bottom left, a team mark top right) are removed. Only the visible 1280x720 is edited; rows
# 720..767 stay black as in the stock tiles.
# usage: python -I clean_title.py <assembled_563_B.png> <out.png>
import sys
import numpy as np, cv2
from PIL import Image, ImageDraw

src, out = sys.argv[1], sys.argv[2]
full = Image.open(src).convert('RGB')
vis = np.array(full.crop((0, 0, 1280, 720)))
# top right: cover the mark with clean paper from just left of it, then let the arrow run to the top edge
patch = vis[0:110, 800:1030].copy()
vis[0:110, 1020:1250] = patch
# soften the patch seams
mask = np.zeros(vis.shape[:2], np.uint8)
cv2.rectangle(mask, (1014, 0), (1026, 112), 255, -1); cv2.rectangle(mask, (1244, 0), (1256, 112), 255, -1)
cv2.rectangle(mask, (1014, 104), (1256, 116), 255, -1)
# bottom left: Ohio State block O over the yard strip
cv2.rectangle(mask, (0, 610), (104, 719), 255, -1)
bgr = cv2.inpaint(cv2.cvtColor(vis, cv2.COLOR_RGB2BGR), mask, 7, cv2.INPAINT_TELEA)
img = Image.fromarray(cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB))
# the arrow's stem: stock line enters this area at about x 1079, y 112; continue it to the top edge
d = ImageDraw.Draw(img)
pts = [(1079, 118), (1078, 90), (1080, 60), (1078, 30), (1079, 0)]
d.line(pts, fill=(28, 28, 28), width=6, joint='curve')
full.paste(img, (0, 0))
full.save(out)
