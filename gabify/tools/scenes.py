"""Genera gli sfondi dei temi Frutiger Aero e Chrometype (python3 tools/scenes.py)."""
import pathlib, numpy as np
from PIL import Image, ImageDraw, ImageFilter
OUT = pathlib.Path(__file__).resolve().parent.parent / "ui/skins"
rng = np.random.default_rng(7)

def noise(h, w, cell, r):
    gh, gw = int(h / cell) + 3, int(w / cell) + 3
    g = r.random((gh, gw)).astype(np.float32)
    return np.asarray(Image.fromarray(g).resize((int(gw * cell), int(gh * cell)), Image.BICUBIC))[:h, :w]

def fbm(h, w, cell, r, n=5):
    return sum(noise(h, w, max(cell / 2**i, 2), r) * .5**i for i in range(n)) / sum(.5**i for i in range(n))

def blur(a, s):
    r = int(s * 3) + 1; k = np.exp(-np.arange(-r, r + 1) ** 2 / (2 * s * s)); k /= k.sum()
    for ax in (0, 1):
        a = np.apply_along_axis(lambda v: np.convolve(np.pad(v, r, mode="edge"), k, "valid"), ax, a)
    return a

def sample(a, y, x):
    h, w = a.shape
    y, x = np.clip(y, 0, h - 1.01), np.clip(x, 0, w - 1.01)
    y0, x0 = y.astype(int), x.astype(int); fy, fx = y - y0, x - x0
    return (a[y0, x0]*(1-fx)+a[y0, x0+1]*fx)*(1-fy)+(a[y0+1, x0]*(1-fx)+a[y0+1, x0+1]*fx)*fy

def ramp(t, stops):
    xs = [s[0] for s in stops]
    return np.stack([np.interp(t, xs, [s[1][c] for s in stops]) for c in range(3)], -1)

def aero(w, h, horizon, name):
    r = np.random.default_rng(11); S = min(w, h)
    Y, X = np.mgrid[0:h, 0:w].astype(np.float32)
    img = ramp(Y / (h * horizon), [(0, (10, 98, 190)), (.35, (38, 156, 226)), (.7, (128, 214, 246)), (1, (226, 249, 255))])
    # nuvole
    c = fbm(h, w, S * .55, r); lat = np.clip((Y / h - .06) * 4, 0, 1) * np.clip((horizon - Y / h) * 7, 0, 1)
    a = np.clip((c - .52) * 4.2, 0, 1) ** 1.3 * lat
    img = img * (1 - a[..., None] * .9) + 255 * a[..., None] * .9
    # nastri di luce
    for k, (amp, y0, col) in enumerate([(.10, .34, (190, 255, 214)), (.13, .40, (200, 245, 255)), (.08, .29, (255, 255, 255))]):
        yc = h * horizon * (y0 / .5) * .8 + S * amp * np.sin(X / w * 4.2 + k * 1.7) + S * .05 * np.sin(X / w * 9 + k)
        d = (Y - yc) / S
        b = np.where(d < 0, np.exp(-(d / .012) ** 2), np.exp(-d / .11)) * .34
        img = img * (1 - b[..., None]) + np.array(col) * b[..., None]
    # sole
    sx, sy = w * .82, h * .10; d = np.hypot(X - sx, Y - sy) / S
    for s, k in ((.07, 1), (.22, .55), (.6, .35)):
        g = np.exp(-(d / s) ** 2) * k; img = img * (1 - g[..., None]) + np.array((255, 253, 232)) * g[..., None]
    im = Image.fromarray(np.clip(img, 0, 255).astype(np.uint8)).convert("RGBA")
    # colline con fili d'erba
    for n, (base, amp, f, ph, top, bot) in enumerate([(horizon, .05, 1.6, .4, (150, 214, 92), (74, 160, 60)), (horizon + .06, .07, 1.1, 2.6, (128, 208, 44), (24, 122, 38))]):
        xs = np.arange(w); ys = h * base - S * amp * np.sin(xs / w * np.pi * f + ph) - S * .01 * np.sin(xs / w * 11 + n)
        t = np.clip((Y - ys[None]) / (h * (1 - base)), 0, 1); col = ramp(t, [(0, top), (.25, tuple((np.array(top) * .6 + np.array(bot) * .4))), (1, bot)])
        col *= (.93 + .14 * fbm(h, w, S * .05, r))[..., None]
        rim = np.exp(-np.clip(Y - ys[None], 0, None) / (S * .012))[..., None] * .45; col = col * (1 - rim) + np.array((238, 255, 170)) * rim
        m = np.clip(Y - ys[None], 0, 1)
        im = Image.composite(Image.fromarray(np.clip(col, 0, 255).astype(np.uint8)).convert("RGBA"), im, Image.fromarray((m * 255).astype(np.uint8)))
        dr = ImageDraw.Draw(im, "RGBA")
        if n:
            for _ in range(int(w * 9)):
                x = r.integers(0, w); dep = r.random() ** 1.6; y = ys[x] + dep * (h - ys[x]); L = S * (.008 + .05 * dep); bend = r.normal(0, L * .28)
                g = np.array(top) * (1 - dep * .55) * r.uniform(.75, 1.2); dr.line([(x, y + L * .3), (x + bend * .4, y - L * .4), (x + bend, y - L)], fill=(*np.clip(g, 0, 255).astype(int), 120), width=max(1, int(S * .0022 * (1 + dep))))
    img = np.asarray(im.convert("RGB")).astype(np.float32).copy()
    # bolle: sfere di vetro che rifrangono lo sfondo
    for _ in range(16):
        R = S * r.choice([.02, .03, .045, .07, .11, .15], p=[.25, .25, .2, .14, .1, .06]); cx, cy = r.uniform(0, w), r.uniform(h * .12, h * .92)
        x0, x1, y0, y1 = int(max(cx - R, 0)), int(min(cx + R + 1, w)), int(max(cy - R, 0)), int(min(cy + R + 1, h))
        if x1 - x0 < 4 or y1 - y0 < 4: continue
        yy, xx = np.mgrid[y0:y1, x0:x1]; u, v = (xx - cx) / R, (yy - cy) / R; q = np.sqrt(u*u + v*v); inside = np.clip((1 - q) * R, 0, 1)
        k = 1 - 1.5 * q ** 4; px = np.clip(cx + u * R * k, 0, w - 1).astype(int); py = np.clip(cy + v * R * k, 0, h - 1).astype(int)
        b = img[py, px] * .9 + 22; rim = q ** 7 * .75; irid = np.stack([200 + 55 * np.sin(q * 9 + u * 3), 235 + 20 * np.sin(q * 7), 245 + 10 * np.cos(q * 8)], -1)
        b = b * (1 - rim[..., None]) + irid * rim[..., None]
        for hx, hy, s, p in ((-.38, -.45, .2, .95), (.42, .5, .13, .5)):
            g = np.exp(-(((u - hx) / (s * 1.35)) ** 2 + ((v - hy) / s) ** 2) ** 2) * p; b = b * (1 - g[..., None]) + 255 * g[..., None]
        img[y0:y1, x0:x1] = img[y0:y1, x0:x1] * (1 - inside[..., None]) + b * inside[..., None]
    Image.fromarray(np.clip(img, 0, 255).astype(np.uint8)).save(OUT / name, quality=80, method=6)

def chrome(w, h, name):
    r = np.random.default_rng(5); S = min(w, h); Y, X = np.mgrid[0:h, 0:w].astype(np.float32)
    n1, n2 = fbm(h, w, S * .8, r, 2), fbm(h, w, S * .8, r, 2)
    n1, n2 = blur(n1, S * .03), blur(n2, S * .03); A = S * 1.25; base = blur(fbm(h, w, S * .62, r, 2), S * .022)
    H = blur(sample(base, Y + (n1 - .5) * A, X + (n2 - .5) * A), S * .008)
    gy, gx = np.gradient(H); k = S * 1.5; nz = 1 / np.sqrt(1 + (gx * k) ** 2 + (gy * k) ** 2); ny, nx = -gy * k * nz, -gx * k * nz
    # riflesso di uno studio fotografico: bande chiare e scure con orizzonte netto
    e = ny * .9 + nx * .35 + H * .5
    env = ramp(e, [(-1, (4, 5, 9)), (-.62, (58, 66, 84)), (-.45, (228, 236, 248)), (-.3, (255, 255, 255)), (-.2, (92, 104, 128)), (0, (10, 12, 18)), (.16, (16, 19, 28)), (.24, (120, 134, 160)), (.38, (250, 252, 255)), (.5, (176, 190, 214)), (.66, (28, 32, 44)), (.85, (206, 218, 238)), (1.2, (255, 255, 255))])
    hue = np.stack([np.sin(nx * 5 + 1), np.sin(nx * 5 + 3.3), np.sin(nx * 5 + 5.2)], -1) * 16 * (1 - nz)[..., None]
    img = env + hue; v = .62 + .38 * np.clip(1.15 - np.hypot((X / w - .5), (Y / h - .45)) * 1.1, 0, 1); img = img * v[..., None]
    Image.fromarray(np.clip(img, 0, 255).astype(np.uint8)).save(OUT / name, quality=82, method=6)

aero(1000, 2200, .66, "aero-tall.webp"); aero(1920, 1100, .64, "aero-wide.webp")
chrome(1000, 2200, "chrome-tall.webp"); chrome(1920, 1100, "chrome-wide.webp")
