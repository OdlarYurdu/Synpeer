// Synpeer — Birgə izləmə: ortaq saat, ortaq vaxt xətti və qərarlar (təmiz funksiyalar, brauzersiz test olunur).
// Görüntü göndərilmir: hər kompüter eyni videonu özü açır. İkisinin eyni anda eyni kadrı göstərməsi üç şeyə bağlıdır:
//   1. ortaq saat — iki kompüterin saatlarının fərqi ölçülür (NTP üsulu: internet gecikməsinin təsiri çıxılır,
//      qalan səhv gediş və qayıdış gecikmələri fərqinin yarısı qədərdir);
//   2. ortaq vaxt xətti — "ortaq saatla T anında video P saniyədədir". Hər başlanğıc GƏLƏCƏK bir ana təyin olunur ki,
//      əmr hər iki tərəfə çatmış olsun və ikisi birlikdə başlasın;
//   3. gözləmə — birində video hazır deyilsə (bufer, reklam, yüklənmə), ikisi də eyni kadrda dayanıb gözləyir.
// Videonu bu xəttə bağlı saxlayan hissə pleyerin yanında işləyir: film-sync.js.
'use strict';
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.SyncLib = api;
})(typeof self !== 'undefined' ? self : this, () => {
  // ---------- 1. Ortaq saat ----------
  // add(a, b, c): a — mən göndərdim (mənim saatım), b — o cavab verdi (onun saatı), c — cavab mənə çatdı (mənim saatım).
  // Onun saatı = mənim saatım + offset. Səhv ən çox (c − a) / 2 ola bilər, ona görə ən tez cavab seçilir; köhnə ölçmə isə
  // kvars saatlarının sürüşməsinə görə (saniyədə ~0.05 ms) tədricən etibarını itirir.
  const DRIFT = 5e-5;
  function clock(keep = 30) {
    let list = [];
    const err = (s, now) => s.rtt / 2 + Math.max(0, now - s.at) * DRIFT;
    const best = (now) => list.reduce((x, s) => (!x || err(s, now) < err(x, now) ? s : x), null);
    return {
      get count() { return list.length; },
      add(a, b, c) {
        if (![a, b, c].every(Number.isFinite) || c < a || c - a > 5000) return false;
        const s = { at: c, rtt: c - a, offset: b - (a + c) / 2 };
        // Saat sıçrayıb (kompüter yuxudan qalxıb, səhifə yenilənib): köhnə ölçmələr artıq yanlışdır
        const old = best(c);
        if (old && Math.abs(s.offset - old.offset) > err(s, c) + err(old, c) + 5) list = [];
        list.push(s);
        if (list.length > keep) list.shift();
        return true;
      },
      get(now) {
        const s = best(now);
        return s ? { offset: s.offset, err: err(s, now), rtt: s.rtt } : null;
      },
      reset() { list = []; },
    };
  }

  // ---------- 2. Ortaq vaxt xətti (yalnız otaq sahibi dəyişir) ----------
  // { v, url, d, play, hold, no, pos, at }: d — filmin uzunluğu (0 = bilinmir); play — istifadəçilərin istəyi; hold — nə gözlənilir (null | 'load' | 'seek' | 'buffer' | 'ad');
  // no — pleyeri oynamaqdan imtina edən tərəf ('host' | 'guest'): hər iki tərəfdə yeni əmr gələnə qədər film gözləyir;
  // pos — `at` anındakı yer (san); at — ortaq saat (ms), gələcəkdə ola bilər.
  const running = (T) => !!T && T.play && !T.hold;
  const posAt = (T, now) => (running(T) ? T.pos + Math.max(0, now - T.at) / 1000 : T.pos);
  const next = (T, now, o) => ({ ...T, no: null, v: T.v + 1, pos: posAt(T, now), at: now, ...o });
  const open = (T, url, now, { d = 0, pos = 0 } = {}) => ({ v: (T?.v || 0) + 1, url, d, play: true, hold: 'load', pos, at: now });
  // Əmrin qarşı tərəfə çatması üçün ehtiyat vaxt
  const lead = (rtt) => Math.round(Math.min(1500, Math.max(200, (Number.isFinite(rtt) ? rtt : 200) * 1.5 + 120)));

  // İstifadəçinin əmri (hansı tərəfdən gəlməsinin fərqi yoxdur)
  function command(T, c, now, leadMs, end = T?.d) {
    if (!T) return T;
    if (c.a === 'play' && !T.play && end > 0 && T.pos >= end - 1) return next(T, now, { play: true, hold: 'seek', pos: 0 }); // film bitib → əvvəldən
    if (c.a === 'pause') return T.play ? next(T, now, { play: false, ...(Number.isFinite(c.pos) && running(T) ? { pos: Math.max(0, c.pos) } : {}) }) : T;
    if (c.a === 'play' && T.play) return T.no ? next(T, now, {}) : T; // oynamayan pleyerdə ▶ basılıb: yenidən yoxla
    if (c.a === 'play') return next(T, now, { play: true, at: now + leadMs });
    if (c.a === 'seek' && Number.isFinite(c.pos)) return next(T, now, { hold: T.hold === 'load' ? 'load' : 'seek', pos: Math.max(0, c.pos) });
    return T;
  }

  // ---------- 3. Gözləmə ----------
  // Tərəfin vəziyyəti: { v, t, d, rs, ahead, ad, busy, e, at }: busy — istifadəçi bu an sarıyır; e — xəttdən fərq (san);
  // at — vəziyyətin alındığı an, ortaq saatla
  const W = { stallMs: 350, readyMs: 250, ahead: 2, near: 0.15, staleMs: 4000, farSec: 1.5, farMs: 3000, sameSec: 3 };
  // Video göstərilən yerdədir və dərhal oynaya bilər
  function ready(s, T, now) {
    if (!s || now - s.at > W.staleMs || s.v !== T.v || s.ad || !(s.rs >= 3)) return false;
    // Bu tərəfdəki nüsxə bir az qısa ola bilər: onda sonuncu kadr da "göstərilən yer" sayılır
    if (Math.abs(s.t - (s.d > 0 ? Math.min(T.pos, Math.max(0, s.d - 0.1)) : T.pos)) > W.near) return false;
    return s.ahead >= Math.min(W.ahead, Math.max(0, (s.d || Infinity) - s.t - 0.3));
  }
  const stuck = (s, T, now) => !s || now - s.at > W.staleMs || (s.v === T.v && !s.busy && (s.ad || !(s.rs >= 3)));
  // Pleyer hazırdır, amma oynamır və ya başqa yerdədir (sayt videonu özü dayandırır)
  const far = (s, T, now) => !!s && s.v === T.v && !s.busy && !s.ad && Math.abs(s.t - posAt(T, Math.min(now, s.at))) > W.farSec;
  // Gözlənilməyən tərəf film gedə-gedə xəttə çatıb: bundan sonra yenə birlikdə. e yalnız oynayan pleyerdə olur: həmin
  // yerdə dayanıb qalan pleyer "çatmış" sayılmır
  const caught = (s, T, now) => !!s && Number.isFinite(s.e) && now - s.at <= W.staleMs && s.v === T.v && !s.ad && !s.busy && s.rs >= 3 && Math.abs(s.t - posAt(T, Math.min(now, s.at))) < 1;
  const differs = (d, T) => T.d > 0 && d > 0 && Math.abs(d - T.d) > Math.max(5, T.d * 0.02);
  // Bütün tərəflərdə xəttdəkindən başqa, bir-birinə bərabər uzunluqda film varsa — onun uzunluğu
  function otherFilm(T, sides, min) {
    const d = sides[0]?.d;
    return d >= min && sides.every((s) => s && s.v === T.v && differs(s.d, T) && !differs(s.d, { d })) ? d : 0;
  }

  // tick(T, tərəflər, now, leadMs) → yeni T və ya null. Qısa titrəmə qərar dəyişmir: ilişmə 350 ms, hazırlıq 250 ms davam etməlidir.
  function referee() {
    let badAt = 0, okAt = 0, farAt = 0, ver = -1;
    let film = '', stops = {}; // tərəf → oynamadığı yer: eyni yerdə ikinci dəfə olsa, film onu gözləyir (yoxsa hamı eyni 5 saniyəyə dövrə baxardı)
    return {
      tick(T, sides, now, leadMs) {
        if (!T || !sides.length) return null;
        if (T.v !== ver) { ver = T.v; badAt = okAt = farAt = 0; }
        if (T.url !== film) { film = T.url; stops = {}; }
        if (T.hold) {
          if (T.no && sides.some((s) => s?.who === T.no)) return null;
          if (!sides.every((s) => ready(s, T, now))) { okAt = 0; return null; }
          okAt ||= now;
          if (now - okAt < W.readyMs) return null;
          return next(T, now, { hold: null, at: now + (T.play ? leadMs : 0) });
        }
        if (!T.play || now < T.at) { badAt = farAt = 0; return null; }
        // Film bitdi: hamıda sonuncu kadrda dayanır
        const ds = [T.d, ...sides.map((s) => (s?.v === T.v && !s.ad && s.d) || 0)].filter((d) => d > 0);
        const end = ds.length ? Math.min(...ds) : 0;
        if (end > 0 && posAt(T, now) >= end - 0.1) return next(T, now, { play: false, pos: end - 0.1 });
        // Həmin yerdən keçib gedibsə, pleyer işləyir: köhnə dayanma unudulur
        for (const s of sides) if (s && Number.isFinite(s.e) && s.t > stops[s.who] + W.sameSec) delete stops[s.who];
        let bad = sides.filter((s) => stuck(s, T, now)), no = null;
        if (!sides.some((s) => far(s, T, now))) farAt = 0;
        else if (now - (farAt ||= now) > W.farMs) {
          bad = sides.filter((s) => far(s, T, now)); badAt = now - W.stallMs;
          for (const s of bad) { if (Math.abs(stops[s.who] - s.t) < W.sameSec) no = s.who ?? null; stops[s.who] = s.t; }
        }
        if (!bad.length) { badAt = 0; return null; }
        badAt ||= now;
        const ad = bad.find((s) => s?.ad);
        if (!ad && now - badAt < W.stallMs) return null;
        // İlişən tərəfin gördüyü yerdən davam edilir ki, heç kim heç nə buraxmasın. 10 saniyədən çox geridədirsə (səhifəsini
        // yeniləyib, indicə qoşulub), film geri qaytarılmır: o tərəf xəttin yerinə keçir
        const at = bad.filter((s) => s && !s.ad && Number.isFinite(s.t)).map((s) => s.t);
        const pos = Math.min(posAt(T, now), ...at);
        return next(T, now, { hold: ad ? 'ad' : 'buffer', no, pos: Math.max(0, posAt(T, now) - pos > 10 ? posAt(T, now) : pos) });
      },
    };
  }

  // ---------- Ünvan ----------
  // Eyni video fərqli ünvanlarla açıla bilər (YouTube: &t=, &list=, youtu.be, shorts)
  function videoUrl(u) {
    let x;
    try { x = new URL(u); } catch { return null; }
    if (!/^https?:$/.test(x.protocol) || x.username || x.password) return null;
    const h = x.hostname.replace(/^(www|m|music)\./, '');
    let id = null;
    if (h === 'youtu.be') id = x.pathname.slice(1).split('/')[0];
    else if (h === 'youtube.com') id = x.pathname === '/watch' ? x.searchParams.get('v') : (/^\/(?:shorts|live|embed)\/([^/]+)/.exec(x.pathname) || [])[1];
    if (h === 'youtu.be' || h === 'youtube.com') return id && /^[\w-]{6,20}$/.test(id) ? `https://www.youtube.com/watch?v=${id}` : null;
    x.hash = '';
    return x.href.length <= 2000 ? x.href : null;
  }

  // İctimai sayt ünvanı: kompüterin özü, IP və ev şəbəkəsinin adları yox
  function publicUrl(u) {
    let h;
    try { h = new URL(u).hostname; } catch { return false; }
    return /\.[a-z][a-z0-9-]*$/i.test(h) && !/(\.(local|localhost|localdomain|internal|intranet|lan|home|corp|private|arpa)|(^|\.)fritz\.box)$/i.test(h);
  }

  // Partnyordan gələn vaxt xəttinin yoxlanması. Müqayisə ("10" >= 0) mətni də buraxar, ona görə tip ayrıca yoxlanılır
  const sec = (x) => (Number.isFinite(x) && x > 0 && x < 1e6 ? x : 0); // saniyə; başqa hər şey 0
  const HOLDS = new Set([null, 'load', 'seek', 'buffer', 'ad']);
  function cleanLine(T) {
    if (!T || typeof T !== 'object') return null;
    const url = typeof T.url === 'string' ? videoUrl(T.url) : null;
    if (!url || !Number.isInteger(T.v) || T.v < 0 || !HOLDS.has(T.hold ?? null)) return null;
    if (sec(T.pos) !== T.pos || !Number.isFinite(T.at)) return null;
    return { v: T.v, url, d: sec(T.d), play: T.play === true, hold: T.hold ?? null, no: T.no === 'host' || T.no === 'guest' ? T.no : null, pos: T.pos, at: T.at };
  }
  function cleanSide(s) {
    if (!s || typeof s !== 'object' || !Number.isInteger(s.v)) return null;
    const n = (x) => (Number.isFinite(x) ? x : 0);
    return { v: s.v, t: Math.max(0, n(s.t)), d: Math.max(0, n(s.d)), rs: n(s.rs), ahead: n(s.ahead), ad: s.ad === true, busy: s.busy === true, e: Number.isFinite(s.e) ? s.e : null };
  }
  // Ünvanlar yalnız seriyanın nömrəsi ilə fərqlənir (…/seriya-1 → …/seriya-2, ?ep=1 → ?ep=2). Dublyaj, server və ya keyfiyyət
  // dəyişəndə (?server=2, /player-2, 1080p) film yerində qalmalıdır
  const NOT_EP = /(?:^|[^a-z])(server|player|pleyer|quality|kalite|keyfiyyet|res|dub|dil|lang|audio|track|source|src|mirror|cdn|time|start)[\W_]*$/i;
  const EP_KEY = /^(e|ep|eps|episode|epizod|seriya|seria|series|bolum|part|s|season|sezon|id|v)$/i;
  function episode(a, b) {
    let x, y;
    try { x = new URL(a); y = new URL(b); } catch { return false; }
    const same = (p, q) => p.replace(/\d+/g, '#') === q.replace(/\d+/g, '#');
    if (x.host !== y.host || !same(x.pathname, y.pathname)) return false;
    let diff = 0;
    const p = [...x.pathname.matchAll(/(\D*)(\d+)(p\b)?/gi)], q = [...y.pathname.matchAll(/\d+/g)];
    for (let i = 0; i < p.length; i++) if (p[i][2] !== q[i][0]) { if (p[i][3] || NOT_EP.test(p[i][1])) return false; diff++; }
    for (const k of new Set([...x.searchParams.keys(), ...y.searchParams.keys()])) {
      const m = x.searchParams.get(k) ?? '', n = y.searchParams.get(k) ?? '';
      if (m === n) continue;
      if (!EP_KEY.test(k) || !m || !n || !same(m, n)) return false;
      diff++;
    }
    return diff > 0;
  }

  return { clock, running, posAt, open, lead, command, ready, caught, referee, otherFilm, differs, videoUrl, publicUrl, sec, cleanLine, cleanSide, episode, W };
});
