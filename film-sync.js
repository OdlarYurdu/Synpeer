// Birgə izləmə: videonu ortaq vaxt xəttinə bağlı saxlayır (Kino sessiyasının preload-u, hər çərçivədə yüklənir).
// Əmr gəlməyincə heç nə etmir. Sayta heç bir API açılmır: kod ayrı (təcrid olunmuş) dünyadadır, sayt onu görmür və dəyişə bilmir
// (yeganə istisna — 'sync-view': birbaşa görünüşdə saytın tam ekran çağırışı əvəz olunur).
//
// main → 'sync-set'  { v, play, pos, at, d, vol } | null   at — BU səhifənin saatı ilə (performance.now), gələcəkdə ola bilər
// main → 'sync-ping' n  → 'sync-pong' { n, now }    saatların fərqi üçün
// → main 'sync-side'  vəziyyət (saniyədə 4 dəfə)
// main → 'sync-view'  bu, birbaşa görünüşdür  → 'sync-full'  istifadəçi saytda tam ekran istədi
// → main 'sync-act'   { a: 'play' | 'pause' | 'seek', pos }  yalnız istifadəçinin öz hərəkəti
'use strict';
const { ipcRenderer, contextBridge } = require('electron');

// ---------- Düzəliş ----------
// Fərq kiçikdirsə, video hiss olunmadan bir az tez/yavaş oynadılır (səsin tonu dəyişmir), böyükdürsə, sarınır.
const P = { start: 0.008, stop: 0.003, gain: 1.5, max: 0.08, jump: 0.6 };
// e: video − ortaq vaxt (san, müsbət = irəlidədir); on: düzəliş artıq gedir → oynatma sürəti, null = sarımaq lazımdır
function steer(e, on) {
  const a = Math.abs(e);
  if (a > P.jump) return null;
  if (a < (on ? P.stop : P.start)) return 1;
  return Math.round((1 - Math.max(-P.max, Math.min(P.max, e / P.gain))) * 1000) / 1000;
}
const median3 = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
if (typeof module === 'object' && module) module.exports = { steer, P };

// ---------- Pleyer ----------
let T = null; // indiki əmr
let video = null;
let timer = null, startTimer = null, sideTimer = null;
let errs = []; // son fərqlər (ortanca götürülür)
let quietUntil = 0; // sarımadan/başlanğıcdan sonra ölçmə oturuşana qədər düzəliş yoxdur
let measure = null; // 'start' | 'seek' — növbəti ölçmə hansı gecikməni öyrədir
let startLead = 0.03; // play() deyəndən ilk kadra qədər keçən vaxt (san), hər başlanğıcda dəqiqləşir
let seekLead = 0.12;
let ownUntil = 0; // bu ana qədər gələn hadisələr bizim öz əməlimizdir
let actTimer = null, seekFrom = null;
let refused = 0;
let jumps = 0; // bir əmrdə dayanmış videonu yerinə qaytarma cəhdləri (sarına bilməyən yayımda sonsuz dövr olmasın)
let vol = null; // tətbiqin səs slayderi; yalnız dəyişəndə tətbiq olunur
let others = []; // səhifədəki digər videolar
let deep = [], deepAt = -Infinity; // shadow DOM-dakı videolar; bütün səhifəni gəzmək ağırdır, ona görə saniyədə ən çox 2 dəfə
let source = 0; // pleyerin yüklədiyi videonun sıra nömrəsi (eyni uzunluqlu növbəti seriya bundan bilinir)

const now = () => performance.now();
const own = (ms = 600) => { ownUntil = now() + ms; };
const running = () => !!T && T.play;
const want = () => (running() ? T.pos + Math.max(0, now() - T.at) / 1000 : T.pos);
const differs = (d, x) => Math.abs(d - x) > Math.max(5, x * 0.02);
// Reklam: YouTube-da pleyerin öz işarəsi; başqa saytlarda videonun uzunluğu filminkindən fərqlidir (reklam çarxı).
// Eyni filmin başqa nüsxəsi (dublyaj, montaj) isə reklam deyil: hər ikisi 10 dəqiqədən uzundur, fərq 30 %-dən çox deyil və
// bir müddət dəyişmir. Səhifə belə açılıbsa 5 san, film gedərkən dəyişibsə (növbəti seriya da ola bilər) 20 san gözlənilir.
const COPY = { min: 600, share: 0.3, firstMs: 5000, laterMs: 20000 };
let base = 0; // bu səhifədəki filmin uzunluğu (0 — hələ bilinmir)
let odd = null; // başqa uzunluqlu video: { d, at }
const YT_AD = '.html5-video-player.ad-showing';
// Reklam filmin üstündə ayrıca videoda gedir: filmin çox hissəsini örtən, oynayan, qısa video. Fon videosu (loop, görünməyən və ya
// filmin altındakı) və görüntüsüz yoxlama videosu reklam deyil
function coverAd() {
  if (!T?.d || !video || !others.length) return false;
  const f = video.getBoundingClientRect(), area = f.width * f.height;
  if (!(area > 0)) return false;
  const stack = document.elementsFromPoint((f.left + f.right) / 2, (f.top + f.bottom) / 2), own = stack.indexOf(video);
  return others.some((x) => {
    if (!(x.videoWidth > 0) || x.isConnected === false || x.paused || x.ended || !(x.readyState > 1) || !Number.isFinite(x.duration) || !differs(x.duration, T.d) || x.duration > 600 || x.loop) return false;
    if (x.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) === false) return false;
    const at = stack.indexOf(x);
    if (at < 0 || (own >= 0 && own < at)) return false;
    const r = x.getBoundingClientRect();
    const w = Math.min(f.right, r.right) - Math.max(f.left, r.left), h = Math.min(f.bottom, r.bottom) - Math.max(f.top, r.top);
    return w > 0 && h > 0 && w * h > area * 0.6;
  });
}
function adOn() {
  if (document.querySelector(YT_AD) || coverAd()) return true;
  const d = video?.duration;
  if (!T?.d || !Number.isFinite(d)) return false;
  if (!differs(d, T.d)) { base = T.d; odd = null; return false; }
  if (base && !differs(d, base)) { odd = null; return false; }
  if (odd?.d !== d) odd = { d, at: now() };
  const copy = Math.min(d, T.d) >= COPY.min && Math.abs(d - T.d) <= T.d * COPY.share && want() < Math.min(d, T.d) * 0.95;
  if (!copy || now() - odd.at < (base ? COPY.laterMs : COPY.firstMs)) return true;
  base = d;
  odd = null;
  return false;
}

// Pleyer videonu dəyişib (dublyaj, keyfiyyət): köhnəsi görünmədən oynamağa davam etməsin
function dropVideo() {
  for (const [e, f] of HOOKS) video.removeEventListener(e, f, true);
  if (video.playbackRate !== 1) video.playbackRate = 1;
  if (!video.paused) video.pause();
  video = null;
}
function findVideo() {
  if (video?.isConnected === false) dropVideo();
  let best = 0, v = null, pic = false;
  const vids = [...document.querySelectorAll('video')];
  // Bəzi pleyerlər videonu shadow DOM-da gizlədir (media.js də belə axtarır)
  const walk = (root, depth) => { if (depth > 4) return; for (const n of root.querySelectorAll('*')) if (n.shadowRoot) { deep.push(...n.shadowRoot.querySelectorAll('video')); walk(n.shadowRoot, depth + 1); } };
  if (!vids.some((x) => x.videoWidth > 0)) {
    if (now() - deepAt >= 500) { deepAt = now(); deep = []; walk(document, 0); }
    vids.push(...deep.filter((x) => x.isConnected !== false));
  }
  for (const x of vids) {
    const r = x.getBoundingClientRect(), p = x.videoWidth > 0; // görüntüsüz yoxlama videosu film sayılmasın
    const a = Math.max(0, r.width) * Math.max(0, r.height);
    if (a > 0 && (p === pic ? a > best : p) && (x.readyState > 0 || x.duration > 0)) { best = a; v = x; pic = p; }
  }
  others = vids.filter((x) => x !== (v || video));
  if (v === video || !v) return;
  if (video) dropVideo();
  video = v;
  source++;
  refused = jumps = 0;
  if (vol !== null) v.volume = vol;
  if (T && v.preload !== 'auto') v.preload = 'auto'; // başlamamış video da yüklənsin, yoxsa "hazır" olmaz
  errs = [];
  for (const [e, f] of HOOKS) v.addEventListener(e, f, true);
}
function setRate(r) { if (Math.abs(video.playbackRate - r) > 0.0005) video.playbackRate = r; }
function jump(t) {
  own();
  errs = [];
  quietUntil = now() + 900;
  video.currentTime = Math.max(0, Number.isFinite(video.duration) ? Math.min(t, video.duration) : t);
}
function play() {
  own();
  quietUntil = now() + 350;
  errs = [];
  measure = 'start';
  video.play().then(() => { refused = 0; }, () => { refused++; });
}
function pause() { own(); video.pause(); }

function begin() {
  clearTimeout(startTimer);
  startTimer = null;
  if (!running() || !video || adOn()) return;
  const wait = T.at - startLead * 1000 - now();
  if (wait > 4) { startTimer = setTimeout(begin, wait); return; }
  if (video.paused) play();
}
function tick() {
  if (!T) return;
  findVideo();
  if (!video) return;
  if (adOn()) { // reklama toxunulmur, o biri tərəf gözləyir
    adAt = now();
    setRate(1);
    if (coverAd()) { if (!video.paused) pause(); } // film reklamın altında görünmədən getməsin
    else if (video.paused) { own(); video.play().catch(() => {}); }
    return;
  }
  if (userBusy()) return;
  if (!running()) {
    setRate(1);
    if (!video.paused) pause();
    // Dayananda hər iki ekranda eyni kadr olsun
    const pos = Number.isFinite(video.duration) ? Math.min(T.pos, Math.max(0, video.duration - 0.1)) : T.pos; // buradakı nüsxə qısa ola bilər
    if (!video.seeking && video.readyState > 0 && Math.abs(video.currentTime - pos) > 0.02 && now() > quietUntil && jumps < 5) { jumps++; jump(pos); }
    return;
  }
  if (now() < T.at - startLead * 1000) { if (!video.paused) pause(); if (!startTimer) begin(); return; }
  if (video.paused) { if (!video.ended && refused < 5 && now() > ownUntil) play(); return; }
  if (video.seeking || video.readyState < 3 || now() < quietUntil) return;
  errs.push(video.currentTime - want());
  if (errs.length > 3) errs.shift();
  if (errs.length < 3) return;
  const e = median3(errs);
  if (measure === 'start') startLead = Math.max(0, Math.min(0.5, startLead - e * 0.6));
  if (measure === 'seek') seekLead = Math.max(0, Math.min(1.5, seekLead - e * 0.6));
  measure = null;
  const r = steer(e, video.playbackRate !== 1);
  if (r === null) { jump(want() + seekLead); measure = 'seek'; return; }
  setRate(r);
}

// ---------- İstifadəçi saytın öz pleyerini idarə edir ----------
// Sayt videonu özü də dayandırıb-oynada bilər (avtomatik başlama, bufer). İstifadəçi olduğu yalnız səhifəyə təzəcə
// klikləyib və ya düymə basıbsa qəbul edilir; əks halda video sadəcə vaxt xəttinə qaytarılır.
// Reklamda və ondan dərhal sonra saytın özü keçid edir ("Skip ad" kliki istifadəçinin sarıması deyil)
let adAt = -1e9;
const byUser = () => now() > ownUntil && navigator.userActivation.isActive && !adOn() && now() - adAt > 2000;
const userBusy = () => !!actTimer;
function act() {
  clearTimeout(actTimer);
  // Sarıyanda pleyerlər videonu bir anlıq dayandırır — nəticəyə hərəkət bitəndən sonra baxılır. Yeni yerin yüklənməsi
  // gözlənilmir (currentTime artıq odur): yavaş internetdə o biri tərəf bunu ilişmə sayıb videonu geri qaytarardı
  actTimer = setTimeout(() => {
    actTimer = null;
    if (!T || !video) return;
    const pos = video.currentTime;
    const seeked = seekFrom !== null;
    seekFrom = null;
    if (seeked && Math.abs(pos - want()) > 0.3) ipcRenderer.send('sync-act', { a: 'seek', pos });
    else if (video.paused === T.play) ipcRenderer.send('sync-act', { a: video.paused ? 'pause' : 'play', pos });
    else return;
    if (!video.paused) pause(); // cavab gələnə qədər qabağa qaçmasın: ikisi birlikdə davam edəcək
    own(1200);
    quietUntil = now() + 1200;
  }, seekFrom !== null ? 250 : 120);
}
const HOOKS = [
  ['emptied', () => { source++; }],
  ['pause', () => { if (T && byUser() && !video.ended) act(); }],
  ['play', () => { if (T && byUser()) act(); }],
  ['seeking', () => { if (T && byUser()) { seekFrom ??= video.currentTime; act(); } }],
];

function side() {
  if (!T) return;
  const v = video;
  if (!v) { ipcRenderer.send('sync-side', { v: T.v, t: 0, d: 0, rs: 0, ahead: 0, ad: adOn(), area: 0, n: source }); return; }
  let ahead = 0;
  for (let i = 0; i < v.buffered.length; i++) if (v.buffered.start(i) <= v.currentTime + 0.1 && v.buffered.end(i) >= v.currentTime) ahead = v.buffered.end(i) - v.currentTime;
  const r = v.getBoundingClientRect();
  const live = running() && !v.paused && !v.seeking && now() > T.at + 50;
  ipcRenderer.send('sync-side', {
    v: T.v, t: v.currentTime, d: Number.isFinite(v.duration) ? v.duration : 0, rs: v.seeking ? 0 : v.readyState, ahead, ad: adOn(), busy: userBusy(),
    e: live ? v.currentTime - want() : null, rate: v.playbackRate, area: Math.round(r.width * r.height), n: source,
  });
}

// Saytın tam ekranı kameraları və düymələri örtərdi, rədd edilsə isə istək Chromium-da asılı qalır (film.js). Ona görə çağırış
// brauzerə çatmır: sayt rədd cavabı alır, tətbiq isə öz tam ekranını açır/bağlayır — yalnız istifadəçinin öz hərəkəti ilə
let fullReady = false;
ipcRenderer.on('sync-view', () => {
  if (fullReady) return;
  fullReady = true;
  contextBridge.executeInMainWorld({
    func: (ask) => {
      const no = function () {
        ask();
        setTimeout(() => this.dispatchEvent(new Event('fullscreenerror', { bubbles: true, composed: true })));
        return Promise.reject(new TypeError('Permissions check failed'));
      };
      const quiet = function () { no.call(this).catch(() => {}); }; // köhnə adlar heç nə qaytarmır
      for (const [C, names, f] of [[Element, ['requestFullscreen'], no], [Element, ['webkitRequestFullscreen', 'webkitRequestFullScreen'], quiet],
        [HTMLVideoElement, ['webkitEnterFullscreen', 'webkitEnterFullScreen'], quiet]]) {
        for (const k of names) if (k in C.prototype) Object.defineProperty(C.prototype, k, { value: f, configurable: true, writable: true });
      }
    },
    args: [() => { if (navigator.userActivation.isActive) ipcRenderer.send('sync-full'); }],
  });
});
ipcRenderer.on('sync-ping', (_e, n) => ipcRenderer.send('sync-pong', { n, now: now() }));
ipcRenderer.on('sync-set', (_e, next) => {
  const was = T;
  T = next && Number.isInteger(next.v) ? { v: next.v, play: next.play === true, pos: Number(next.pos) || 0, at: Number(next.at) || 0, d: Number(next.d) || 0 } : null;
  if (!T) {
    clearInterval(timer); clearInterval(sideTimer); clearTimeout(startTimer); clearTimeout(actTimer);
    timer = sideTimer = startTimer = actTimer = null;
    if (video && was) setRate(1);
    return;
  }
  if (next.vol >= 0 && next.vol <= 1 && next.vol !== vol) { vol = next.vol; if (video) video.volume = vol; }
  // İstifadəçinin yarımçıq hərəkəti (actTimer) qalır: gözləmə əmri onun sarımasını ləğv etməsin
  if (was?.v !== T.v) { clearTimeout(startTimer); startTimer = null; quietUntil = 0; errs = []; refused = jumps = 0; }
  if (was?.d !== T.d) { base = 0; odd = null; } // başqa film
  if (!timer) { timer = setInterval(tick, 100); sideTimer = setInterval(side, 250); }
  tick();
  side();
});
