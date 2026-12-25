"""Confronta i campioni usciti dal motore di Bibus con quelli decodificati da ffmpeg."""
import numpy as np, subprocess, sys
def leggi(p): return np.fromfile(p, "<f4").reshape(-1, 2).astype(np.float64)
def rif(f): return np.frombuffer(subprocess.run(["ffmpeg", "-v", "error", "-i", f, "-f", "f32le", "-ac", "2", "-"], capture_output=True).stdout, "<f4").reshape(-1, 2).astype(np.float64)
def confronta(nome, a, r):
    if not len(a): return print(nome, "NESSUN CAMPIONE")
    # allineamento: si cerca un pezzo del riferimento nella registrazione
    k = len(r) // 2; m = 4096; lo = max(0, k - 6000); seg = a[lo:k + 6000 + m, 0]
    c = np.correlate(seg, r[k:k + m, 0], "valid"); s = lo + int(np.argmax(c)) - k
    x, y = (a[s:], r) if s >= 0 else (a, r[-s:]); n = min(len(x), len(y)); d = x[:n] - y[:n]; mid = d[2000:-2000]
    e = np.sqrt((mid ** 2).mean()); snr = 999 if e == 0 else 20 * np.log10(np.sqrt((y ** 2).mean()) / e)
    print(f"{nome}: campioni {len(a)} su {len(r)}, sfasamento {s}, diversi {int((np.abs(mid) > 0).sum())}, scarto massimo {np.abs(mid).max():.2e}, SNR {snr:.1f} dB")
q = sys.argv[1]
confronta("FLAC 16 bit, due brani di seguito", leggi(q + "/a.f32"), np.vstack([rif("brani/qa1.flac"), rif("brani/qa2.flac")]))
confronta("FLAC 24 bit 96 kHz", leggi(q + "/b.f32"), rif("brani/qb.flac"))
confronta("Opus 160k", leggi(q + "/c.f32"), rif("brani/qc.webm"))
confronta("Opus scaricato da Bibus, con copertina", leggi(q + "/f.f32"), rif("brani/qf.opus"))
confronta("AAC 256k", leggi(q + "/d.f32"), rif("brani/qd.m4a"))
e, b = leggi(q + "/e.f32"), leggi(q + "/b.f32")
def tono(x, f): n = 96000; t = np.arange(n) / 96000; return 20 * np.log10(abs((x[n:2 * n, 0] * np.exp(-2j * np.pi * f * t)).mean()))
if len(e) and len(b): print("Equalizzatore +6 a 1 kHz:", " ".join(f"{f}Hz {tono(e, f) - tono(b, f):+.2f}dB" for f in (100, 1000, 9000)), "picco", round(float(np.abs(e).max()), 3))
