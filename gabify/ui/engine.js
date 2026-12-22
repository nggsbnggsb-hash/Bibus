'use strict';
/* Su Android la musica la suona il motore nativo (android/Engine.kt). Questo oggetto si comporta come un <audio>,
   cosi' il resto della pagina non deve sapere chi sta suonando. */
class NativeAudio extends EventTarget {
  constructor(n) {
    super();
    this.n = n; this.s = { playing: false, position: 0, duration: 0, at: 0, index: -1, rev: 0 };
    this.volume = 1; this.error = null; this.sent = ''; this.opt = ''; this.ear = null; this.lastError = 0; this.hold = 0;
    setInterval(() => { if (this.s.moving && !document.hidden) this.fire('timeupdate'); }, 250);
  }
  fire(type) { this.dispatchEvent(new Event(type)); }
  get paused() { return !this.s.playing; }
  get duration() { return this.s.duration ? this.s.duration / 1000 : NaN; }
  get currentTime() { return Math.max(0, this.s.position + (this.s.moving ? Date.now() - this.s.at : 0)) / 1000; }
  set currentTime(v) { Object.assign(this.s, { position: v * 1000, at: Date.now() }); this.n.seek(v * 1000); this.fire('timeupdate'); this.fire('seeked'); }
  get src() { return this.s.count ? 'native' : ''; }
  get currentSrc() { return this.src; }
  play() { this.n.play(); return Promise.resolve(); }
  pause() { this.n.pause(); }
  /* coda: si rispedisce intera solo se e' cambiata */
  key(q) { return q.map(t => t.id).join('|'); }
  start(q, i, at = 0) {
    const k = this.key(q); this.hold = Date.now() + 700;
    if (k === this.sent && this.s.count === q.length && !at) this.n.jump(i);
    else { this.sent = k; this.n.load(JSON.stringify(q), i, at * 1000, true); }
  }
  edit(q, i) { const k = this.key(q); if (k !== this.sent && q.length) { this.sent = k; this.n.edit(JSON.stringify(q), Math.max(0, i)); } }
  options(o) { const k = JSON.stringify(o); if (k !== this.opt) { this.opt = k; this.n.options(k); } }
  pull() { try { const q = JSON.parse(this.n.queue()); this.sent = this.key(q); return q; } catch { return []; } }
  take(s) {
    const was = this.s; this.s = s;
    if (s.playing !== was.playing) this.fire(s.playing ? 'play' : 'pause');
    if (s.duration !== was.duration) this.fire('loadedmetadata');
    this.fire('timeupdate');
  }
}
/* Gli ultimi campioni suonati, trasformati nello spettro che serve a Vibing. */
class NativeEar {
  constructor(n) { this.n = n; this.fftSize = 2048; this.frequencyBinCount = 1024; this.rate = 48000; this.w = new Float32Array(2048); this.re = new Float32Array(2048); this.im = new Float32Array(2048); }
  getFloatTimeDomainData(out) {
    const b = Uint8Array.from(atob(this.n.samples()), c => c.charCodeAt(0)), v = new DataView(b.buffer);
    this.rate = v.getInt32(0);
    for (let i = 0; i < 2048; i++) out[i] = this.w[i] = v.getInt16(4 + i * 2) / 32768;
  }
  getFloatFrequencyData(out) {
    const n = 2048, re = this.re, im = this.im;
    for (let i = 0, j = 0; i < n; i++) {
      const x = 2 * Math.PI * i / n; re[j] = this.w[i] * (0.42 - 0.5 * Math.cos(x) + 0.08 * Math.cos(2 * x)); im[j] = 0; // Blackman, come WebAudio
      let m = n >> 1; while (m >= 1 && j & m) { j ^= m; m >>= 1; } j |= m;
    }
    for (let len = 2; len <= n; len <<= 1) {
      const a = -2 * Math.PI / len, wr = Math.cos(a), wi = Math.sin(a);
      for (let i = 0; i < n; i += len) for (let k = 0, cr = 1, ci = 0; k < len / 2; k++) {
        const p = i + k, q = p + len / 2, xr = re[q] * cr - im[q] * ci, xi = re[q] * ci + im[q] * cr;
        re[q] = re[p] - xr; im[q] = im[p] - xi; re[p] += xr; im[p] += xi;
        [cr, ci] = [cr * wr - ci * wi, cr * wi + ci * wr];
      }
    }
    for (let i = 0; i < 1024; i++) out[i] = 20 * Math.log10(Math.hypot(re[i], im[i]) / n + 1e-12);
  }
}
