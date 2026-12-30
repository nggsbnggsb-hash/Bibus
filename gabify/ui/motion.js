'use strict';
/* I piccoli movimenti tra una schermata e l'altra. Chi ha chiesto meno animazioni al sistema non ne vede nessuna. */
const Motion = (() => {
  const SOFT = 'cubic-bezier(.2,.8,.25,1)';
  // solo cio' che si vede: animare il resto non serve a nessuno
  function seen(max = 14) {
    const box = $('content').getBoundingClientRect(), out = [];
    for (const el of $('content').children) {
      const r = el.getBoundingClientRect();
      if (r.top >= Math.min(box.bottom, innerHeight)) break;
      if (r.bottom > box.top) out.push(el);
      if (out.length >= max) break;
    }
    return out;
  }
  const at = dir => dir ? `translateX(${dir * 34}px)` : 'translateY(16px)';

  /* dir: 1 si va piu' dentro, -1 si torna indietro, 0 si cambia sezione */
  function enter(dir = 0) {
    seen().forEach((el, i) => el.animate([{ opacity: 0, transform: at(dir) }, { opacity: 1, transform: 'none' }], { duration: 300, delay: i * 26, easing: SOFT, fill: 'backwards' }));
    $('actions').animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, easing: OUT });
  }
  /* La schermata di prima se ne va; restituisce quanto aspettare. */
  function out(dir) {
    if (calm()) return 0;
    seen().forEach((el, i) => el.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: at(-dir) }], { duration: 130, delay: i * 8, easing: 'cubic-bezier(.4,0,1,1)', fill: 'forwards' }));
    return 140;
  }

  /* Le sezioni piu' in basso arrivano man mano che si scorre. */
  let watch = null;
  function reveal(list, show) {
    watch?.disconnect(); watch = null;
    if (calm() || !list.length) return;
    const low = Math.min($('content').getBoundingClientRect().bottom, innerHeight), later = list.filter(el => el.getBoundingClientRect().top >= low);
    if (!later.length) return;
    later.forEach(el => (el.style.opacity = 0));
    const w = watch = new IntersectionObserver(all => all.forEach(e => {
      if (!e.isIntersecting) return;
      w.unobserve(e.target); e.target.style.opacity = '';
      e.target.animate([{ opacity: 0, transform: 'translateY(22px)' }, { opacity: 1, transform: 'none' }], { duration: 340, easing: SOFT });
      show?.(e.target);
    }), { root: $('content'), rootMargin: `0px 0px -${PHONE ? 110 : 16}px 0px` });
    later.forEach(el => w.observe(el));
  }

  /* Ridisegna sul posto con una dissolvenza, senza perdere il punto in cui si era. */
  function swap(fn) {
    const run = () => { const y = $('content').scrollTop; fn(); $('content').scrollTop = y; };
    if (document.startViewTransition && !calm()) document.startViewTransition(run); else run();
  }
  const fade = el => { if (!calm()) el.animate([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { duration: 220, easing: SOFT }); };

  /* I cursori scivolano fino ai valori nuovi. */
  function sliders(list, values) {
    const from = list.map(i => +i.value), t0 = performance.now(), id = list[0].slide = (list[0].slide || 0) + 1;
    const put = k => list.forEach((i, n) => (i.value = from[n] + (values[n] - from[n]) * k));
    if (calm()) return put(1);
    list.forEach(i => (i.step = 'any'));
    const step = now => {
      if (list[0].slide !== id) return;
      const k = Math.max(0, Math.min(1, (now - t0) / 320));
      put(1 - (1 - k) ** 3);
      if (k < 1) requestAnimationFrame(step); else list.forEach(i => (i.step = 1));
    };
    requestAnimationFrame(step);
  }
  /* Le voci di un elenco si spostano da dov'erano. */
  function shift(box, draw) {
    const was = new Map([...box.children].map(e => [e.dataset.k, e.getBoundingClientRect().top]));
    draw();
    if (calm()) return;
    for (const e of box.children) {
      const d = was.get(e.dataset.k) - e.getBoundingClientRect().top;
      if (d) e.animate([{ transform: `translateY(${d}px)` }, { transform: 'none' }], { duration: 260, easing: SOFT });
    }
  }

  /* Wrapped: il numero sale, il disco arriva girando, le barre crescono quando si vedono. */
  function wrapped(page) {
    if (calm() || !page) return;
    const big = page.querySelector('.wbig b'), cd = page.querySelector('.wsong .cd'), art = cd?.querySelector('.cdart');
    if (big) {
      const end = big.textContent, n = +big.dataset.n, f = new Intl.NumberFormat(lang), t0 = performance.now();
      const step = now => {
        if (!big.isConnected) return;
        const k = Math.max(0, Math.min(1, (now - t0) / 900));
        big.textContent = k < 1 ? f.format(Math.round(n * (1 - (1 - k) ** 4))) : end;
        if (k < 1) requestAnimationFrame(step);
      };
      big.textContent = f.format(0); requestAnimationFrame(step);
    }
    art?.animate([{ transform: 'rotate(-150deg)' }, { transform: 'none' }], { duration: 1100, easing: 'cubic-bezier(.15,.75,.2,1)' });
    const parts = el => {
      el.querySelectorAll('li').forEach((li, i) => li.animate([{ opacity: 0, transform: 'translateX(26px)' }, { opacity: 1, transform: 'none' }], { duration: 320, delay: 60 + i * 55, easing: SOFT, fill: 'backwards' }));
      el.querySelectorAll('.wbars i').forEach((b, i) => b.animate([{ transform: 'scaleY(0)' }, { transform: 'none' }], { duration: 480, delay: 60 + i * 32, easing: SOFT, fill: 'backwards' }));
    };
    const all = [...page.children], low = Math.min($('content').getBoundingClientRect().bottom, innerHeight);
    all.filter(el => el.getBoundingClientRect().top < low).forEach(parts);
    reveal(all, parts);
  }
  return { enter, out, reveal, swap, fade, sliders, shift, wrapped, SOFT };
})();
