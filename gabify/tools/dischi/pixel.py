"""Dischi calcolati punto per punto: olografico, cromo, onde, eclissi, CD classico, vinile, riflessi."""
import sys, numpy as np
from scipy.ndimage import gaussian_filter as G, map_coordinates as M
from PIL import Image
out = sys.argv[1]; N = 1024
rng = np.random.default_rng(11)
y, x = np.mgrid[0:N, 0:N].astype(float); x = (x - 511.5) / 512; y = (y - 511.5) / 512
r = np.hypot(x, y); a = np.arctan2(y, x)
def noise(sx, sy=None, seed=0):
    n = np.random.default_rng(seed).normal(size=(N, N)); n = G(n, (sy or sx, sx), mode="wrap"); return n / n.std()
def smooth(e0, e1, v): t = np.clip((v - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t)
def warp(f, dx, dy): i, j = np.mgrid[0:N, 0:N]; return M(f, [i + dy, j + dx], order=1, mode="wrap")
def save(n, rgb, alpha=None):
    alpha = np.ones((N, N)) if alpha is None else alpha
    alpha = alpha * smooth(1.0, .994, r)
    Image.fromarray((np.dstack([np.clip(rgb, 0, 1), np.clip(alpha, 0, 1)]) * 255).astype("uint8")).save(f"{out}/{n}.png")
def near(ang, c, w): d = np.angle(np.exp(1j * (ang - c))); return np.exp(-(d / w) ** 2)
grain = np.random.default_rng(3).normal(size=(N, N))

# olografico: una pellicola che si increspa, con le frange ai bordi delle pieghe
f = warp(noise(62, 210, 1), 95 * noise(100, 100, 2), 80 * noise(90, 90, 3)) + .22 * noise(30, 90, 4)
ch = []
for k in (0, .045, .1):
    p = f * .95 + k * 1.25
    v = (1 - np.abs(np.sin(np.pi * p))) ** 3.4 + .16 * (.5 + .5 * np.sin(2 * np.pi * (p * .55 + k * 2.2))) ** 2
    ch.append(v)
rgb = np.dstack(ch) * (0.35 + .75 * smooth(-1.2, 1.4, noise(90, 130, 5)))[..., None]
iri = np.dstack([.5 + .5 * np.cos(2 * np.pi * (f * 2.3 + o)) for o in (0, .33, .66)])
rgb = rgb * 1.15 + iri * (.20 * smooth(.2, 1.5, noise(60, 60, 6)))[..., None] + np.array([.045, .055, .085])
grey = rgb.mean(2, keepdims=True); save("olo", (grey + (rgb - grey) * .62) * np.array([.98, 1, 1.06]))

# metallo liquido
h = warp(noise(52, 52, 21), 90 * noise(75, 75, 22), 90 * noise(75, 75, 23)); h = G(h, 6)
gy, gx = np.gradient(h * 42); nz = 1 / np.sqrt(1 + gx**2 + gy**2); nx, ny = gx * nz, gy * nz
m = .5 + .5 * np.sin(8.5 * ny + 5.5 * nx + 2.6 * nz + 1.3 * h); m = smooth(.05, 1.0, m) ** 1.9
m = m * .85 + .9 * np.clip(-ny * .8 - nx * .5 + nz * .15, 0, 1) ** 5
save("cromo", np.dstack([m * .93 + .02, m * .95 + .025, m + .04]))

# curve di livello
h = noise(85, 85, 31) + .35 * noise(38, 38, 32); s = h * 7
gy, gx = np.gradient(s); g = np.hypot(gx, gy) + 1e-6; d = np.abs(s - np.round(s)) / g
big = (np.round(s) % 4 == 0); line = np.clip(1.5 + big * 1.1 - d, 0, 1) * (.5 + .5 * big)
t = smooth(-2, 2, h)[..., None]
col = np.array([.35, .78, 1]) * (1 - t) + np.array([1, .52, .72]) * t
save("onde", np.array([.028, .033, .055]) + col * (.10 * t + line[..., None] * .95) + .02 * t)

# eclissi: la corona attorno al foro
q = np.random.default_rng(41).normal(size=4096); ang = (a / (2 * np.pi) % 1) * 4096
def ray(s, sd): v = G(np.random.default_rng(sd).normal(size=4096), s, mode="wrap"); v /= v.std(); return np.interp(ang, np.arange(4096), v)
ln = 1.0 + .42 * ray(90, 42) + .22 * ray(22, 43) + .10 * ray(5, 44)
e = np.clip(r - .385, 0, None); cor = np.exp(-e / (.13 * np.clip(ln, .3, 2.6))) * (r > .385)
cor = cor * (1 + .16 * ray(9, 45)); glow = np.exp(-e / .22) * .35
rim = np.exp(-((r - .392) / .010) ** 2); dia = np.exp(-(((x - .28) ** 2 + (y + .275) ** 2) / .0042)) * 1.3
v = cor * .95 + glow * .4 + rim + dia
stars = np.zeros((N, N)); p = np.random.default_rng(46).integers(0, N, (260, 2)); stars[p[:, 0], p[:, 1]] = np.random.default_rng(47).random(260) ** 3
stars = G(stars, .8) * 7
save("eclissi", np.dstack([v * 1.02 + stars, v * .88 + stars, v * .80 + stars * 1.05]) + np.array([.012, .013, .024]))

# CD classico
def hue(t): return np.clip(np.dstack([1.5 - np.abs(4 * t - c) for c in (3.0, 2.0, 1.0)]), 0, 1)
base = .47 + .02 * np.sin(r * 9) + .006 * grain
rgb = np.dstack([base * .99, base, base * 1.02])
def fan(c, w, warm):
    global rgb
    for side in (-1, 1): rgb = rgb + near(a, c + side * w * 1.75, w * .62)[..., None] * np.array(warm) * .42
    t = np.clip(np.angle(np.exp(1j * (a - c))) / (2 * w) + .5 + (r - .65) * .55, 0, 1)
    rgb = rgb * (1 - .75 * near(a, c, w * .8))[..., None] + (.35 + .75 * hue(t)) * near(a, c, w * .8)[..., None] * .98
fan(np.deg2rad(-129), .15, (1, .84, .66)); fan(np.deg2rad(57), .16, (1, .9, .68))
rgb += (near(a, np.deg2rad(-95), .16) * .10)[..., None] * np.array([1, .85, .65]) + (near(a, np.deg2rad(20), .3) * .10)[..., None] * np.array([1, .93, .7])
rgb *= (1 - .10 * smooth(.86, 1, r))[..., None]; rgb = np.where((r > .955)[..., None], rgb * .62 + .04, rgb)
rgb = np.where((r > .983)[..., None], .16 + .5 * near(a, np.deg2rad(-130), .7)[..., None], rgb)
ring = (r < .385) & (r > .325); rgb = np.where(ring[..., None], .30 + .05 * grain[..., None] * 0, rgb)
bars = ring & (r < .37) & (r > .34) & (np.abs(np.angle(np.exp(1j * (a - np.deg2rad(92))))) < .62) & (np.sin(a * 330 + 2 * np.sin(a * 90)) > .1)
rgb = np.where(bars[..., None], .72, rgb)
hub = r < .325; al = np.where(hub, .55, 1.0); c = np.full((N, N), .03)
for R0, w, k in ((.318, .004, .8), (.175, .006, .55), (.15, .003, .35)): c += k * np.exp(-((r - R0) / w) ** 2) * (.45 + .55 * np.cos(a - np.deg2rad(-125)) ** 2)
for c0 in (-125, 50): c += .9 * np.exp(-((r - .262) / .012) ** 2) * near(a, np.deg2rad(c0), .16)
rgb = np.where(hub[..., None], c[..., None], rgb); al = np.clip(np.where(hub, .5 + c, 1), 0, 1); al = np.where(r < .125, 0, al)
save("classico", rgb, al)

# vinile: al centro resta un buco per la copertina
gr = np.random.default_rng(51).normal(size=2048); gr = np.interp(r * 1400, np.arange(2048), G(gr, .8)); gr /= gr.std()
hi = near(a, np.deg2rad(-28), .38) + near(a, np.deg2rad(152), .38) + .35 * near(a, np.deg2rad(-75), .22) + .25 * near(a, np.deg2rad(100), .2)
v = .055 + (.20 + .075 * gr) * hi + .016 * gr
for t in (.46, .55, .62, .73, .84, .93): v -= .035 * np.exp(-((r - t) / .003) ** 2) - .02 * hi * np.exp(-((r - t - .006) / .003) ** 2)
v = np.where(r < .43, .035 + .03 * hi, v); v = np.where(r > .972, .03 + .10 * hi, v)
v += .8 * np.exp(-((r - .991) / .003) ** 2) * near(a, np.deg2rad(-35), .35); v += .006 * grain
al = smooth(.330, .336, r); v += .25 * np.exp(-((r - .338) / .004) ** 2) * (.3 + hi)
save("vinile", np.dstack([v, v, v * 1.03]), al)

# riflessi del CD nella custodia: solchi in luce a destra e in basso a sinistra
gr2 = np.interp(r * 700, np.arange(2048), G(np.random.default_rng(61).normal(size=2048), 1.1)); gr2 = np.clip(gr2 / gr2.std() * .5 + .45, 0, 1.4)
s = near(a, np.deg2rad(3), .13) * smooth(.52, .6, r) * smooth(.93, .82, r) * .85 + near(a, np.deg2rad(150), .2) * smooth(.45, .6, r) * smooth(.95, .85, r) * .35 + near(a, np.deg2rad(-150), .12) * smooth(.5, .6, r) * smooth(.95, .85, r) * .18
s = s * gr2 + .05 * (near(a, np.deg2rad(-60), .5) + near(a, np.deg2rad(120), .5))
for R0, w, k in ((.985, .004, .9), (.965, .0025, .45), (.93, .0018, .35)): s += k * np.exp(-((r - R0) / w) ** 2) * (.45 + .55 * np.cos(a * 1.0 + .8) ** 2)
save("riflessi", np.ones((N, N, 3)), np.clip(s, 0, .95))

# sfondo astratto del widget
W, H = 1000, 520
def wide(s, sd): v = G(np.random.default_rng(sd).normal(size=(H, W)), s, mode="wrap"); return v / v.std()
i, j = np.mgrid[0:H, 0:W]
f = M(wide((40, 130), 71), [i + 60 * wide(70, 72), j + 90 * wide(80, 73)], order=1, mode="wrap")
fold = (1 - np.abs(np.sin(np.pi * f * .8))) ** 5
t = smooth(-1.6, 1.6, wide((90, 160), 74))[..., None]
base = np.array([.10, .07, .24]) * (1 - t) + np.array([.42, .10, .30]) * t
light = np.array([.42, .62, 1]) * (1 - t) + np.array([1, .62, .44]) * t
rgb = base * (.55 + .30 * f.clip(-1.5, 1.5)[..., None]) + light * (fold * .55 + .10 * smooth(0, 2, f))[..., None]
Image.fromarray((np.clip(rgb, 0, 1) * 255).astype("uint8")).save(f"{out}/_astratto.png")
