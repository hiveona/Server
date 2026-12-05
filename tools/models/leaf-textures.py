# Original leaf textures for Wenmoor trees. 128x128, magenta (255,0,255) = see-through.
import math, random, sys
from PIL import Image, ImageDraw
OUT = sys.argv[1]
M = (255, 0, 255)
S = 128

def shade(c, f):
    return tuple(max(0, min(255, int(v * f))) for v in c)

def blob_mask(rng, r=58, rough=7, cx=64, cy=64):
    # ragged round outline: radius with a few low-frequency wobbles + bumps
    ph = [rng.random() * 6.28 for _ in range(4)]
    def R(a):
        return r + rough * (0.6 * math.sin(3 * a + ph[0]) + 0.5 * math.sin(5 * a + ph[1]) + 0.4 * math.sin(9 * a + ph[2]) + 0.3 * math.sin(14 * a + ph[3]))
    def inside(x, y):
        dx, dy = x - cx, y - cy
        return math.hypot(dx, dy) < R(math.atan2(dy, dx))
    return inside

def leaf_poly(kind, x, y, s, a):
    ca, sa = math.cos(a), math.sin(a)
    def P(u, v):
        return (x + (u * ca - v * sa) * s, y + (u * sa + v * ca) * s)
    if kind == 'round':
        return [P(math.cos(t) * 1.0, math.sin(t) * 0.75) for t in [i * math.pi / 4 for i in range(8)]]
    if kind == 'oak':  # lobed
        pts = []
        for i in range(10):
            t = i * math.pi / 5
            rr = 1.1 if i % 2 == 0 else 0.7
            pts.append(P(math.cos(t) * rr * 1.2, math.sin(t) * rr * 0.8))
        return pts
    if kind == 'maple':  # five-pointed star
        pts = []
        for i in range(10):
            t = i * math.pi / 5 - math.pi / 2
            rr = 1.25 if i % 2 == 0 else 0.55
            pts.append(P(math.cos(t) * rr, math.sin(t) * rr))
        return pts
    if kind == 'long':  # narrow leaf
        return [P(-1.4, 0), P(-0.4, -0.35), P(0.8, -0.3), P(1.6, 0), P(0.8, 0.3), P(-0.4, 0.35)]
    if kind == 'needle':
        return [P(-1.6, -0.12), P(1.6, -0.12), P(1.6, 0.12), P(-1.6, 0.12)]
    raise ValueError(kind)

def broadleaf(name, pal, kind, size=(3.0, 4.6), count=900, seed=1, r=56, rough=7, sparkle=None, dark=None):
    """pal: list of colours, dark->light. Leaves are stamped back to front; upper-left lighter (sun)."""
    rng = random.Random(seed)
    im = Image.new('RGB', (S, S), M)
    d = ImageDraw.Draw(im)
    inside = blob_mask(rng, r, rough)
    # dark inner fill so gaps between leaves read as shadow, not holes
    core = blob_mask(rng, r - 9, rough * 0.6)
    for y in range(S):
        for x in range(S):
            if core(x, y):
                im.putpixel((x, y), dark or shade(pal[0], 0.7))
    for i in range(count):
        x, y = rng.uniform(4, S - 4), rng.uniform(4, S - 4)
        if not inside(x, y):
            continue
        # light: top-left bright, bottom-right dark, plus randomness
        lit = 1 - ((x - 30) + (y - 26)) / 180 + rng.uniform(-0.35, 0.35)
        lit = max(0, min(0.999, lit))
        # later leaves sit on top: bias light leaves to be drawn later by sorting
        idx = int(lit * len(pal))
        s = rng.uniform(*size)
        d.polygon(leaf_poly(kind, x, y, s, rng.uniform(0, 6.28)), fill=pal[idx])
    # clean outline: anything outside the ragged mask back to magenta
    for y in range(S):
        for x in range(S):
            if not inside(x, y):
                im.putpixel((x, y), M)
    if sparkle:
        for i in range(40):
            x, y = rng.randrange(10, 118), rng.randrange(10, 118)
            if inside(x, y) and core(x, y):
                im.putpixel((x, y), sparkle)
                if rng.random() < 0.4:
                    for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                        im.putpixel((x + dx, y + dy), shade(sparkle, 0.8))
    return im

def willow(name, pal, seed=3):
    """top 40%: dense leaves for the crown; below: hanging strands with gaps and ragged ends"""
    rng = random.Random(seed)
    im = Image.new('RGB', (S, S), M)
    d = ImageDraw.Draw(im)
    TOP = 51
    for y in range(TOP + 4):
        for x in range(S):
            im.putpixel((x, y), shade(pal[0], 0.75))
    for i in range(900):
        x, y = rng.uniform(0, S), rng.uniform(0, TOP + 2)
        lit = 1 - y / 110 + rng.uniform(-0.4, 0.4)
        c = pal[max(0, min(len(pal) - 1, int(lit * len(pal))))]
        d.polygon(leaf_poly('long', x, y, rng.uniform(2.0, 3.0), rng.uniform(1.2, 1.9)), fill=c)
    x = 0
    while x < S:
        w = rng.choice([3, 4, 4, 5])
        end = rng.randint(92, 127)
        sway = rng.uniform(-3, 3)
        for y in range(TOP, end):
            xx = int(x + sway * (y / S) ** 2)
            lit = 1 - y / 200 + rng.uniform(-0.3, 0.3)
            c = pal[max(0, min(len(pal) - 1, int(lit * len(pal))))]
            for k in range(w - 1):
                if 0 <= xx + k < S:
                    im.putpixel((xx + k, y), c)
            # little leaves sticking out
            if rng.random() < 0.25 and 0 <= xx - 1 < S:
                im.putpixel((xx - 1, y), c)
            if rng.random() < 0.25 and 0 <= xx + w - 1 < S:
                im.putpixel((xx + w - 1, y), c)
        x += w + rng.choice([0, 1, 1, 2])
    return im

def pine(name, pal, seed=5, base=None):
    """needle sprays; opaque, with a zig-zag ragged bottom fringe and darker toward the bottom"""
    rng = random.Random(seed)
    im = Image.new('RGB', (S, S), shade(pal[0], 0.75) if base is None else base)
    d = ImageDraw.Draw(im)
    for i in range(2600):
        x, y = rng.uniform(0, S), rng.uniform(0, S)
        lit = 1 - y / 150 + rng.uniform(-0.35, 0.35) - (abs(x - 64) / 200)
        c = pal[max(0, min(len(pal) - 1, int(lit * len(pal))))]
        a = rng.choice([0.6, -0.6, 2.5, -2.5]) + rng.uniform(-0.2, 0.2) + math.pi / 2
        d.polygon(leaf_poly('needle', x, y, rng.uniform(2.2, 3.4), a), fill=c)
    # ragged bottom: drooping points
    for x in range(S):
        edge = 112 + 9 * abs(math.sin(x * math.pi / 16)) + rng.uniform(-3, 3)
        for y in range(int(edge), S):
            im.putpixel((x, y), M)
    return im

def lim(im, n=48):
    # keep the palette small like the 2004 textures; magenta must stay exact
    q = im.quantize(colors=n, method=Image.MEDIANCUT, dither=Image.Dither.NONE).convert('RGB')
    px, qp = im.load(), q.load()
    for y in range(S):
        for x in range(S):
            if px[x, y] == M:
                qp[x, y] = M
            elif qp[x, y] == M:
                qp[x, y] = (254, 1, 254)
    return q

T = {
    # normal: fresh mid green, round leaves
    'wm_leaf_green': broadleaf('green', [(34, 62, 20), (50, 86, 28), (70, 110, 36), (94, 134, 48), (122, 158, 64)], 'round', (2.6, 4.0), 1400, 11),
    # oak: deep olive with golden tips, lobed leaves, bigger
    'wm_leaf_oak': broadleaf('oak', [(44, 58, 18), (66, 82, 24), (92, 104, 30), (124, 128, 40), (160, 150, 58)], 'oak', (3.0, 4.6), 1300, 12, rough=9),
    # willow: pale yellow-green strands
    'wm_leaf_willow': willow('willow', [(70, 98, 30), (98, 128, 40), (128, 156, 54), (160, 182, 78), (190, 204, 104)]),
    # maple: autumn orange and red, star leaves
    'wm_leaf_maple': broadleaf('maple', [(110, 26, 14), (160, 46, 18), (200, 80, 22), (226, 118, 30), (240, 160, 52)], 'maple', (3.4, 5.0), 1100, 13, rough=9),
    # yew: very dark blue-green, needles
    'wm_leaf_yew': broadleaf('yew', [(14, 34, 26), (22, 50, 36), (32, 66, 46), (46, 86, 58), (66, 108, 72)], 'needle', (2.0, 3.0), 2600, 14, rough=5, dark=(10, 24, 18)),
    # magic: teal-blue with silver highlights and glowing specks
    'wm_leaf_magic': broadleaf('magic', [(18, 60, 84), (26, 92, 116), (40, 128, 146), (80, 170, 176), (150, 214, 210)], 'long', (2.4, 3.4), 1600, 15, sparkle=(236, 252, 255)),
    # evergreen: needle skirts
    'wm_leaf_pine': pine('pine', [(16, 40, 22), (24, 58, 30), (36, 76, 38), (52, 96, 48), (74, 118, 60)]),
    # redwood grove + red trees: deep crimson
    'wm_leaf_red': broadleaf('red', [(70, 10, 14), (110, 18, 20), (150, 30, 28), (186, 52, 40), (214, 90, 66)], 'round', (2.6, 4.0), 1400, 16),
    # spore marsh: violet strands
    'wm_leaf_spore': willow('spore', [(60, 22, 78), (88, 34, 110), (118, 52, 140), (150, 84, 170), (186, 128, 204)], seed=7),
}
for k, im in T.items():
    lim(im).save(f'{OUT}/{k}.png')
print('ok')
