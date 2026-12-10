# Contact sheet of every award picture of one division at game size (and 2x), for a visual check before a build.
#   python -I preview.py d2 <out.png>
import json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import art
from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
J = json.load(open(os.path.join(HERE, 'awards.json'), encoding='utf-8'))
ICONS = os.path.expandvars(J['iconDir'].replace('${HOME}', os.path.expanduser('~')))

def spec(a, div):
    s = a.get(div) or a.get('all')
    if s is None: return None
    D = J['divisions'][div]; sub = lambda v: v.replace('{X}', D['X']).replace('{W}', D['W']) if isinstance(v, str) else v
    return {k: ({kk: sub(vv) for kk, vv in v.items()} if isinstance(v, dict) else sub(v)) for k, v in s.items()}

def picture(s, div, stock=None):
    a = s['art']; D = J['divisions'][div]
    if a.get('keep'): return stock
    if a.get('ncaa'): return art.fit256(art.ncaa_trophy(D['X'], {'D2': 'Division II', 'D3': 'Division III', 'FCS': 'Division I'}[D['X']]))
    im = art.award(os.path.join(ICONS, a['icon']), a.get('plaque'), gold=a.get('gold', False), box=a.get('box'), etch_box=a.get('etch'), etch_text=a.get('etchText'))
    return art.fit256(im)

if __name__ == '__main__':
    div, out = sys.argv[1], sys.argv[2]
    items = []
    for a in J['awards']:
        s = spec(a, div)
        if s is None: continue
        p = picture(s, div)
        items.append((f"{a['tiid']} {s['name']}" + (' *' if s['art'].get('provisional') else ''), p))
    cell, cols = 300, 5; rows = -(-len(items) // cols)
    sh = Image.new('RGBA', (cols * cell, rows * (cell + 20)), (44, 44, 48, 255)); d = ImageDraw.Draw(sh)
    for i, (lab, p) in enumerate(items):
        x, y = (i % cols) * cell, (i // cols) * (cell + 20)
        if p is None: d.text((x + 10, y + 120), '(stock picture kept)', fill=(200, 200, 200, 255))
        else: sh.alpha_composite(p.resize((288, 288), Image.LANCZOS), (x + 6, y))
        d.text((x + 4, y + cell - 6), lab[:46], fill=(255, 230, 120, 255))
    sh.save(out); print(out, len(items))
