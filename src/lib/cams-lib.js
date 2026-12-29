// Synpeer — Sərbəst kameralar: yer və ölçü hesabı (təmiz funksiyalar, brauzersiz test olunur).
// Yer sahənin (filmin göründüyü hissə) boş qalan enindəki/hündürlüyündəki payla, ölçü isə sahənin eninə nisbətlə saxlanılır:
// pəncərə böyüyəndə, tam ekranda və başqa monitorda kamera həmin küncdə qalır və heç vaxt sahədən kənara çıxmır.
'use strict';
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CamsLib = api;
})(typeof self !== 'undefined' ? self : this, () => {
  const RATIO = 16 / 9, MIN_W = 140, MAX_PART = 0.7; // ən kiçik en (px); sahənin ən çox bu payı
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const part = (x) => (Number.isFinite(x) ? clamp(x, 0, 1) : 0);

  // r: { x, y, w, h } — kameranın gəzə bildiyi sahə
  const maxW = (r) => Math.max(1, Math.min(r.w * MAX_PART, r.h * RATIO));
  const fitW = (w, r) => { const m = maxW(r); return clamp(w, Math.min(MIN_W, m), m); };

  // Yaddaşdakı yer { x, y, w } (0..1) → piksel
  function toRect(p, r) {
    const w = fitW(p.w * r.w, r), h = w / RATIO;
    return { x: r.x + part(p.x) * (r.w - w), y: r.y + part(p.y) * (r.h - h), w, h };
  }
  // Piksel → yaddaş; sahədən kənara çıxan yer kənara dirənir
  function toPos({ x, y, w }, r) {
    const fw = fitW(w, r), fh = fw / RATIO;
    const share = (v, room) => (room > 0.5 ? clamp(v / room, 0, 1) : 0);
    return { x: share(x - r.x, r.w - fw), y: share(y - r.y, r.h - fh), w: fw / r.w };
  }
  // Bir kamera daşınandan sonra yadda saxlanacaq yerlər. was: [[ad, ekrandakı düzbucaqlı]], moved: daşınan kamera.
  // O biri kameraya sahə dəyişməyibsə toxunulmur; dəyişibsə, ekrandakı yerində qalır, seçilmiş ölçüsü isə saxlanılır
  // (dar pəncərədə müvəqqəti kiçilmiş ölçü yaddaşa düşsəydi, pəncərə böyüyəndə kamera kiçik qalardı)
  function keep(pos, was, moved, before, after) {
    const same = ['x', 'y', 'w', 'h'].every((k) => Math.abs(before[k] - after[k]) < 0.5), out = {};
    for (const [name, c] of was) {
      if (name === moved) out[name] = toPos(c, after);
      else if (!same) out[name] = { ...toPos(c, after), w: pos[name].w };
    }
    return out;
  }
  // Ölçü tutacağı sahənin ortasına baxan küncdədir: kamera divara yaxın olanda da böyütməyə yer olur
  const corner = (c, r) => (c.y + c.h / 2 > r.y + r.h / 2 ? 'n' : 's') + (c.x + c.w / 2 > r.x + r.w / 2 ? 'w' : 'e');
  // c — başlanğıc yer, k — tutulan künc, (dx, dy) — siçanın yolu. Qarşı künc yerində qalır.
  function resize(c, k, dx, dy, r) {
    const west = k.includes('w'), north = k.includes('n');
    const right = c.x + c.w, bottom = c.y + c.h;
    const room = Math.min(west ? right - r.x : r.x + r.w - c.x, (north ? bottom - r.y : r.y + r.h - c.y) * RATIO);
    const gx = west ? -dx : dx, gy = (north ? -dy : dy) * RATIO; // siçan hansı istiqamətdə çox gedibsə, o həlledicidir
    const w = Math.min(fitW(c.w + (Math.abs(gx) >= Math.abs(gy) ? gx : gy), r), Math.max(1, room)), h = w / RATIO;
    return { x: west ? right - w : c.x, y: north ? bottom - h : c.y, w, h };
  }
  // localStorage-dən gələn mətn: zədəlidirsə kameralar adi yerində qalır
  function parse(text) {
    const out = { remote: null, local: null };
    let o = null;
    try { o = JSON.parse(text); } catch {}
    for (const k of Object.keys(out)) {
      const p = o?.[k];
      if (p && [p.x, p.y, p.w].every((v) => typeof v === 'number' && v >= 0 && v <= 1) && p.w > 0) out[k] = { x: p.x, y: p.y, w: p.w };
    }
    return out;
  }
  return { RATIO, MIN_W, fitW, toRect, toPos, keep, corner, resize, parse };
});
