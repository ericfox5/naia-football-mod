# Notched ram-horn helmet mask for helmet_stripe = horns-notched (Cornell (IA), owner 2026-12-08: the real helmet's horn has a
# notched, ridged outer edge). Made from template/helmet-horns.png (make-horns-mask.py: the shape of TheFloridaManCustoms' Rhode
# Island horn): small V notches are cut into the OUTER edge of each horn, evenly spaced along it; nothing else changes.
# Output: template/helmet-horns-notched.png (white = horn).  python -I make-horns-notched-mask.py [uniforms build folder] [preview.png]
from PIL import Image, ImageFilter
import math, os, sys
B = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '.build', 'uniforms')
PERIOD, DEPTH, HALF, SKEW = 46.0, 15.0, 8.0, 0.75   # px along the edge between notches, notch depth, half width, lean (0 = upright V)
src = Image.open(os.path.join(B, 'template', 'helmet-horns.png')).convert('L'); w, h = src.size; px = src.load()
out = src.copy(); op = out.load()
for x0, x1 in ((0, w // 2), (w // 2, w)):              # one horn in each half
    pts = [(x, y) for y in range(h) for x in range(x0, x1) if px[x, y] > 127]
    if not pts: continue
    # the eye of the spiral: the centre of the largest hole enclosed by the horn's bounding box, found as the point inside the box
    # that is not horn and is farthest from the box edge among points surrounded by horn on all four sides
    bx0 = min(p[0] for p in pts); bx1 = max(p[0] for p in pts); by0 = min(p[1] for p in pts); by1 = max(p[1] for p in pts)
    S = set(pts); best = None
    cols = {}; rows = {}
    for x, y in pts: cols.setdefault(x, []).append(y); rows.setdefault(y, []).append(x)
    hole = [(x, y) for y in range(by0, by1 + 1) for x in range(bx0, bx1 + 1) if (x, y) not in S and x in cols and y in rows
            and min(cols[x]) < y < max(cols[x]) and min(rows[y]) < x < max(rows[y])]
    cx = sum(p[0] for p in hole) / len(hole); cy = sum(p[1] for p in hole) / len(hole)
    # outermost horn pixel along each ray from the eye, and the thickness of the band it belongs to
    N = 720; rad = [[] for _ in range(N)]
    for x, y in pts: rad[int((math.atan2(y - cy, x - cx) % (2 * math.pi)) / (2 * math.pi) * N) % N].append(math.hypot(x - cx, y - cy))
    R = [0.0] * N; W = [0.0] * N
    for i in range(N):
        v = sorted(rad[i], reverse=True)
        if not v: continue
        R[i] = v[0]; k = 0
        while k + 1 < len(v) and v[k] - v[k + 1] < 3: k += 1
        W[i] = v[0] - v[k]
    for i in range(N):
        if R[i] == 0: R[i], W[i] = R[(i - 1) % N], W[(i - 1) % N]
    # smooth arcs only: an angle takes notches where the radius changes gently (not at the horn's cut end or its tip)
    ok = [abs(R[i] - R[(i - 3) % N]) < 7 and abs(R[i] - R[(i + 3) % N]) < 7 for i in range(N)]
    sm = lambda A: [sum(A[(i + k) % N] for k in range(-4, 5) if ok[(i + k) % N]) / max(1, sum(1 for k in range(-4, 5) if ok[(i + k) % N])) if ok[i] else A[i] for i in range(N)]
    R = sm(R); W = sm(W)
    run = best_i = cur = 0                               # arc length is counted from the end of the longest run of skipped angles
    for i in range(2 * N):
        if not ok[i % N]: cur += 1
        else:
            if cur > run: run, best_i = cur, i % N
            cur = 0
    s = [0.0] * N; acc = 0.0
    for k in range(N):
        i = (best_i + k) % N; acc += R[i] * 2 * math.pi / N; s[i] = acc
    total = max(s[i] for i in range(N) if ok[i]); n = max(1, round(total / PERIOD)); per = total / n
    for x, y in pts:
        f = (math.atan2(y - cy, x - cx) % (2 * math.pi)) / (2 * math.pi) * N - 0.5; i = int(math.floor(f)) % N; i2 = (i + 1) % N; t = f - math.floor(f)
        if not (ok[i] and ok[i2]) or abs(s[i2] - s[i]) > 20: continue
        Ri = R[i] + (R[i2] - R[i]) * t; si = s[i] + (s[i2] - s[i]) * t; depth = min(DEPTH, 0.3 * (W[i] + (W[i2] - W[i]) * t))
        d = Ri - math.hypot(x - cx, y - cy)
        if d > depth + 2 or si < per * 0.5 or si > total - per * 0.5: continue
        if x0: si = total - si                           # the right-hand horn is the mirror image: count from the other end
        u = (si + SKEW * d) % per - per / 2              # the notch leans along the edge as it goes deeper
        cut = depth * (1 - abs(u) / HALF)
        if cut > 0 and d < cut: op[x, y] = 0
    print('horn', (x0, x1), 'eye', round(cx), round(cy), 'outer edge', round(total), 'px,', n, 'notches')
out = out.filter(ImageFilter.GaussianBlur(0.7))
out.save(os.path.join(B, 'template', 'helmet-horns-notched.png'))
if len(sys.argv) > 2: out.save(sys.argv[2])
