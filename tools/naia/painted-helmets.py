# painted-helmets.py: gathers the painted helmet marks (research\K-painted-helmets, owner's decision 2026-12-08: "paint
# as accurate as possible from what you can tell") into the group's logos.csv (HELMET:<team> rows, read by
# merge-research.py), one notes.csv, and the review sheet (photo crop beside the painted mark for every team).
#   python -I painted-helmets.py            run before merge-research.py
#   python -I painted-helmets.py facing     run after map-research.mjs / add-alternates.py: sets helmet_logo_facing
import csv, glob, os, sys
from PIL import Image, ImageDraw, ImageFont
K = '${NAIA_WORK}/research/K-painted-helmets'; RUN = '${NAIA_WORK}/build/uniforms/run/naia-uniforms.csv'
# art that faces a direction and carries no lettering: the generator mirrors it on the other side so it faces forward
FACING = {'Benedictine (KS)': 'right', 'MSU-Northern': 'right', 'Oklahoma Panhandle State': 'right'}
rows = []
for f in sorted(glob.glob(K + '/notes-p*.csv')): rows += list(csv.DictReader(open(f, encoding='utf-8-sig')))
have = [r for r in rows if os.path.exists(f"{K}/logos/helmet/{r['slug']}.png")]
if len(sys.argv) > 1 and sys.argv[1] == 'facing':
    u = list(csv.DictReader(open(RUN, encoding='utf-8'))); cols = list(u[0].keys())
    if 'helmet_logo_facing' not in cols: cols.append('helmet_logo_facing')
    n = 0
    for r in u:
        if r['team'] in FACING and any(h['team'] == r['team'] for h in have): r['helmet_logo_facing'] = FACING[r['team']]; n += 1
    with open(RUN, 'w', encoding='utf-8', newline='') as f: w = csv.DictWriter(f, cols, lineterminator='\n'); w.writeheader(); w.writerows(u)
    print('helmet_logo_facing set on', n, 'teams'); raise SystemExit
with open(K + '/logos.csv', 'w', encoding='utf-8', newline='') as f:
    w = csv.writer(f, lineterminator='\n'); w.writerow(['team', 'file', 'source_url', 'espn_id', 'width', 'height', 'transparent', 'notes'])
    for r in have:
        im = Image.open(f"{K}/logos/helmet/{r['slug']}.png")
        w.writerow(['HELMET:' + r['team'], f"logos/helmet/{r['slug']}.png", r.get('photo_url', ''), '', im.width, im.height, 'yes',
                    f"helmet decal {r.get('method', '')} from a 2026 photo (owner's decision 2026-12-08); confidence {r.get('confidence', '')}; guessed: {r.get('what_is_guessed', '')}"])
cols = ['team', 'slug', 'file', 'photo_url', 'photo_file', 'method', 'font', 'facing', 'confidence', 'what_matches', 'what_is_guessed']
with open(K + '/notes.csv', 'w', encoding='utf-8', newline='') as f: w = csv.DictWriter(f, cols, extrasaction='ignore', lineterminator='\n'); w.writeheader(); w.writerows(rows)
changed = {}
for f in glob.glob(K + '/changed-p*.txt'):
    for l in open(f, encoding='utf-8'):
        if ':' in l and 'unchanged' not in l.split(':', 1)[1][:14]: changed[l.split(':', 1)[0].strip()] = l.split(':', 1)[1].strip()
# review sheet: 4 pairs per row, each 800x400 pair at half size with a caption
font = ImageFont.truetype('C:/Windows/Fonts/arialbd.ttf', 17); PW, PH, CAP, N = 400, 200, 26, 4
sheet = Image.new('RGB', (N * PW, ((len(rows) + N - 1) // N) * (PH + CAP)), (30, 30, 34)); d = ImageDraw.Draw(sheet)
for i, r in enumerate(rows):
    x, y = (i % N) * PW, (i // N) * (PH + CAP); p = f"{K}/pairs/{r['slug']}.jpg"
    if os.path.exists(p) and r in have: sheet.paste(Image.open(p).convert('RGB').resize((PW, PH), Image.LANCZOS), (x, y + CAP))
    else:
        c = f"{K}/crops/{r['slug']}.jpg"
        if os.path.exists(c): im = Image.open(c).convert('RGB'); im.thumbnail((PW // 2, PH)); sheet.paste(im, (x, y + CAP))
        d.text((x + PW // 2 + 20, y + CAP + 80), 'left plain', fill=(255, 120, 120), font=font)
    ch = changed.get(r['team'], '')
    d.text((x + 6, y + 4), f"{'CHANGED  ' if ch else ''}{r['team']}  [{r.get('confidence', '')}]", fill=(255, 214, 64) if ch else (255, 255, 255), font=font)
    if ch: d.rectangle([x + 1, y + 1, x + PW - 2, y + PH + CAP - 2], outline=(255, 214, 64), width=3)
sheet.save(K + '/_review-sheet.jpg', quality=88)
print(len(rows), 'teams,', len(have), 'with a mark; plain:', [r['team'] for r in rows if r not in have], '| changed:', sorted(changed))
