"""Painted fields (plan B): one FIELD_COL image per team, at the size of that team's field texture.

    python -I render.py all                   render every team -> .build\\fields\\png\\<FLID>.png (RGBA, portrait)
    python -I render.py some <team> ...        render only these teams
    python -I render.py sheet [<team> ...]     contact sheet of rendered fields (broadcast view) -> previews\\contact.png

Design (Eric): the stock plain turf with its white lines and yard numbers (CASTRF, the CAS turf texture, decoded by
extract-base.mjs), the home team's logo at midfield, the school name in one end zone and the nickname in the other,
end zones in the team colour when the text reads on it (colours and words from control\\stadiums\\stadiums.csv).
Texture layout (portrait, 1024x2048; the designed 2048x4096 fields use exactly twice these numbers, checked on NILLIN,
NOTDAM, OLDDOM, NEUTRB, NATCHA, MEMPHI): end zones rows 74-219 and 1699-1843, playing width x 201-986, midfield row
959. Orientation as the game shows it (top-down camera, home sideline at the bottom): logo upright, the end zone words
read towards midfield, as in the first in-game CAS test.
"""
import csv, json, os, re, sys
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', 'division'))
from division import load_division, strip_division_arg
DIV = load_division(); strip_division_arg()
BUILD = DIV.build_dir('fields')
D3 = DIV.roster_dir()   # the division's roster folder
FONT = r'C:\Windows\Fonts\ariblk.ttf'
EZ_TOP, EZ_BOT, X0, X1, MID = (74, 220), (1699, 1844), 201, 987, 959
LOGO_BOX = 270  # midfield logo fits a 270 px square at 1024 scale (about 18 yards)
SAMPLES = []  # the contact sheet's teams: division.json "fieldSamples", else the first 12 of the stadium plan



def rgb(h):
    h = h.lstrip('#'); return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))


def slug(t):
    return re.sub(r'[^A-Za-z0-9]+', '-', t).strip('-').lower()


def text_img(text, fill, trim, max_w, max_h):
    size = int(max_h * 0.95)
    while size > 8:
        f = ImageFont.truetype(FONT, size); stroke = max(2, size // 14)
        box = ImageDraw.Draw(Image.new('RGBA', (1, 1))).textbbox((0, 0), text, font=f, stroke_width=stroke)
        if box[2] - box[0] <= max_w and box[3] - box[1] <= max_h: break
        size -= 2
    im = Image.new('RGBA', (box[2] - box[0] + 4, box[3] - box[1] + 4), (0, 0, 0, 0))
    ImageDraw.Draw(im).text((2 - box[0], 2 - box[1]), text, font=f, fill=fill, stroke_width=stroke, stroke_fill=trim)
    return im


def render(row, logo_path, base1024, width):
    s = width / 1024
    base = base1024 if s == 1 else base1024.resize((width, width * 2), Image.LANCZOS)
    img = base.convert('RGBA'); d = ImageDraw.Draw(img)
    S = lambda v: int(round(v * s))
    fill, trim = rgb(row['text_colour']), rgb(row['trim_colour'])
    x0, x1 = S(X0), S(X1)
    for (y0, y1) in (EZ_TOP, EZ_BOT):
        if row['painted_end_zone'] == 'yes': d.rectangle([x0, S(y0), x1 - 1, S(y1) - 1], fill=rgb(row['end_zone_colour']))
    depth, wid = S(EZ_TOP[1] - EZ_TOP[0]), x1 - x0
    for (y0, y1), txt, rot in ((EZ_TOP, row['end_zone_school'], 0), (EZ_BOT, row['end_zone_nickname'], 180)):
        t = text_img(txt, fill, trim, int(wid * 0.86), int(depth * 0.62)).rotate(rot, expand=True)
        img.alpha_composite(t, (x0 + (wid - t.width) // 2, S(y0) + (depth - t.height) // 2))
    if logo_path and os.path.exists(logo_path):
        lg = Image.open(logo_path).convert('RGBA'); lg = lg.crop(lg.getbbox() or (0, 0, lg.width, lg.height))
        k = S(LOGO_BOX) / max(lg.width, lg.height); lg = lg.resize((max(1, int(lg.width * k)), max(1, int(lg.height * k))), Image.LANCZOS)
        lg = lg.rotate(90, expand=True)  # upright in the broadcast view (the texture's long axis runs along the field)
        img.alpha_composite(lg, ((x0 + x1 - lg.width) // 2, S(MID) - lg.height // 2))
    return img


def load():
    rows = list(csv.DictReader(open(os.path.join(D3, 'control', 'stadiums', 'stadiums.csv'), encoding='utf-8')))
    logos = {r['team']: os.path.join(D3, r['file']) for r in csv.DictReader(open(DIV.roster_file('logos'), encoding='utf-8'))}
    inv = json.load(open(os.path.join(BUILD, 'inventory.json'), encoding='utf-8'))
    base = Image.open(os.path.join(BUILD, 'base', 'CASTRF.png')).convert('RGB')
    return rows, logos, inv, base


def main():
    mode, names = (sys.argv[1] if len(sys.argv) > 1 else 'sheet'), sys.argv[2:]
    rows, logos, inv, base = load(); by = {r['team']: r for r in rows}
    out = os.path.join(BUILD, 'png'); os.makedirs(out, exist_ok=True)
    if mode in ('all', 'some'):
        todo = rows if mode == 'all' else [by[n] for n in names]
        for r in todo:
            w = inv[r['FLID']]['width']; lp = logos.get(r['team'])
            if not lp or not os.path.exists(lp): print('no logo for', r['team'])
            render(r, lp, base, w).save(os.path.join(out, r['FLID'] + '.png')); print(r['FLID'], w, r['team'])
        return
    teams = names or [t for t in (DIV.cfg.get('fieldSamples') or SAMPLES) if t in by] or [r['team'] for r in rows[:12]]; thumbs = []
    for t in teams:
        r = by[t]; p = os.path.join(BUILD, 'decoded', r['FLID'] + '.png')
        src = p if os.path.exists(p) else os.path.join(out, r['FLID'] + '.png')
        im = Image.open(src).convert('RGB').rotate(-90, expand=True); im = im.resize((1024, 512), Image.LANCZOS)
        thumbs.append((t, r, im, 'decoded from payload' if src == p else 'render'))
    cols = 3; w, h = 1024, 512
    sheet = Image.new('RGB', (cols * (w + 10) + 10, ((len(thumbs) + cols - 1) // cols) * (h + 40) + 10), (30, 32, 36))
    dr = ImageDraw.Draw(sheet); f = ImageFont.truetype(r'C:\Windows\Fonts\arialbd.ttf', 22)
    for k, (t, r, im, src) in enumerate(thumbs):
        x, y = 10 + (k % cols) * (w + 10), 10 + (k // cols) * (h + 40)
        dr.text((x, y), f"{t}: {r['FLID']} ({inv[r['FLID']]['width']}px, {src}) / {r['STAA']} / {r['SNAM']}", font=f, fill=(230, 230, 230)); sheet.paste(im, (x, y + 30))
    os.makedirs(os.path.join(BUILD, 'previews'), exist_ok=True)
    p = os.path.join(BUILD, 'previews', 'contact.png'); sheet.save(p); print(p)


if __name__ == '__main__':
    main()
