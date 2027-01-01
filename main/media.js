// Synpeer — Kino pleyeri: saytdakı əsas videonu idarə etmək, YouTube xətasından avtomatik bərpa, keyfiyyət həddi
'use strict';
const diag = require('./diag');
const perfmon = require('./perfmon');
const gpu = require('./gpu');
const sysinfo = require('./sysinfo');
const { NA } = require('../src/lib/diag-lib');
const QualityLib = require('../src/lib/quality-lib');
const { videoUrl } = require('../src/lib/sync-lib');
const { S, filmAlive, toWin } = require('./state');

// ---------------------------------------------------------------------------
// Kino pleyeri: saytdakı əsas videonu (ən böyük, iframe-lər daxil) birbaşa idarə etmək.
// Partnyor da bunu işlədir — ona klaviatura/siçan yox, yalnız oynat/dayandır/irəli-geri verilir.
// ---------------------------------------------------------------------------
const MEDIA_ACTIONS = new Set(['get', 'toggle', 'play', 'pause', 'seek', 'seekTo']);
// Əsas video (v) və sahəsi (best): ən böyük görüntülü video. Bəzi pleyerlər (ok.ru) onu shadow DOM-da gizlədir, səhifədə isə
// yalnız görüntüsüz yoxlama videosu qalır — onda gizli qatlara da baxılır
const FIND = `const vids = [...document.querySelectorAll('video')];
  if (!vids.some((x) => x.videoWidth > 0)) {
    const walk = (root, depth) => { if (depth > 4) return; for (const n of root.querySelectorAll('*')) if (n.shadowRoot) { vids.push(...n.shadowRoot.querySelectorAll('video')); walk(n.shadowRoot, depth + 1); } };
    try { walk(document, 0); } catch {}
  }
  let v = null, best = 0, pic = false;
  for (const x of vids) {
    const r = x.getBoundingClientRect(), p = x.videoWidth > 0;
    const a = Math.max(0, r.width) * Math.max(0, r.height);
    if (a > 0 && (p === pic ? a > best : p) && (x.readyState > 0 || x.duration > 0)) { best = a; v = x; pic = p; }
  }`;
// Kod sabitdir; yalnız rəqəm (dəyər) yoxlanılaraq daxil edilir. Nəticə main-də yenidən yoxlanılır.
const mediaScript = (action, value) => `(() => {
  ${FIND}
  // Pleyerin öz xəta ekranı (YouTube: "Something went wrong" / "An error occurred")
  let err = false, why = '';
  try {
    const e = document.querySelector('.ytp-error, .html5-video-player.ytp-error-state, .vjs-error-display:not(.vjs-hidden), .jw-state-error');
    err = !!(e && e.getClientRects().length && getComputedStyle(e).display !== 'none' && getComputedStyle(e).visibility !== 'hidden');
    if (err) why = ((e.querySelector('.ytp-error-content-wrap-reason') || e).innerText || '').split('\\n')[0].trim().slice(0, 80);
  } catch {}
  const ad = !!document.querySelector('.html5-video-player.ad-showing');
  if (!v) return err ? { area: 1, err: true, why } : null;
  if (v.error && v.error.code !== 1) { err = true; why = why || 'video.error ' + v.error.code; } // 1 = istifadəçi dayandırıb, xəta deyil
  const act = ${JSON.stringify(action)}, val = ${Number(value) || 0};
  try {
    if (act === 'toggle') { if (v.paused) v.play().catch(() => {}); else v.pause(); }
    else if (act === 'play') v.play().catch(() => {});
    else if (act === 'pause') v.pause();
    else if (act === 'seek' && isFinite(v.duration)) v.currentTime = Math.min(Math.max(0, v.currentTime + val), v.duration - 0.5);
    else if (act === 'seekTo' && isFinite(v.duration)) v.currentTime = Math.min(Math.max(0, val), v.duration - 0.5);
  } catch {}
  return { area: best, t: v.currentTime, d: v.duration, paused: act === 'toggle' ? !v.paused : v.paused, ended: v.ended, rs: v.readyState, err, ad, why };
})()`;

let mediaFrame = null; // son tapılan pleyer çərçivəsi (hər saniyə bütün iframe-ləri gəzməmək üçün)
const num = (x) => (Number.isFinite(x) ? x : null);
function cleanMedia(r) {
  if (!r || typeof r !== 'object') return null;
  const t = num(r.t), d = num(r.d);
  const why = typeof r.why === 'string' ? r.why.replace(/https?:\/\/\S+/g, '').slice(0, 80) : ''; // yalnız jurnal üçün
  if (t === null) return r.err === true ? { t: null, d: null, paused: true, ended: false, err: true, why } : null;
  return { t: Math.max(0, t), d: d !== null && d > 0 && d < 1e7 ? d : null, paused: !!r.paused, ended: !!r.ended, err: r.err === true, stalled: num(r.rs) !== null && r.rs < 3, ad: r.ad === true, why };
}
// İstifadəçi jesti yalnız oynatma üçün lazımdır; hər saniyəlik yoxlama ("get") jest kimi göndərilmir
const GESTURE = new Set(['toggle', 'play']);
// Səhifə keçidi anında soruşulan çərçivə bəzən HEÇ VAXT cavab vermir (nə nəticə, nə xəta). Limitsiz gözləmə bütün
// yoxlamanı — pleyer panelini, idarəni və avtomatik bərpanı — tətbiq bağlanana qədər dayandırırdı.
const ASK_MS = 2000;
async function runMedia(frame, action, value) {
  let timer;
  try {
    const late = new Promise((res) => { timer = setTimeout(() => res(null), ASK_MS); });
    return await Promise.race([frame.executeJavaScript(mediaScript(action, value), GESTURE.has(action)), late]);
  } catch { return null; } finally { clearTimeout(timer); }
}
async function filmMedia(action, value = 0, rescan = false) {
  if (!filmAlive() || !MEDIA_ACTIONS.has(action)) return { ok: false };
  const v = Math.max(-1e6, Math.min(1e6, Number(value) || 0));
  let frame = mediaFrame && !mediaFrame.isDestroyed?.() && mediaFrame.detached !== true ? mediaFrame : null;
  // Adi yoxlamada yalnız tapılmış çərçivə soruşulur; bütün çərçivələr (reklam iframe-ləri də) ara-sıra skan olunur
  if (frame && action === 'get' && !rescan) {
    const r = cleanMedia(await runMedia(frame, 'get', 0));
    if (r && r.t !== null) return { ok: true, ...r }; // canlı yayımda uzunluq yoxdur (d null)
  }
  if (!filmAlive()) return { ok: false }; // cavab gözlənilərkən Kino bağlanıb
  if (!frame || action === 'get') {
    // Ən böyük videosu olan çərçivəni tap (YouTube: əsas səhifə; film saytları: çox vaxt iframe)
    const frames = S.film.webContents.mainFrame.framesInSubtree;
    const res = await Promise.all(frames.map(async (f) => [f, await runMedia(f, 'get', 0)]));
    let best = null;
    for (const [f, r] of res) if (r && num(r.area) && (!best || r.area > best[1].area)) best = [f, r];
    mediaFrame = best ? best[0] : null;
    frame = mediaFrame;
    if (action === 'get') return best ? { ok: true, ...cleanMedia(best[1]) } : { ok: false };
  }
  if (!frame) return { ok: false };
  const r = cleanMedia(await runMedia(frame, action, v));
  return r ? { ok: true, ...r } : { ok: false };
}
// Pəncərəyə yalnız lazım olan sahələr gedir (daxili xəta/ilişmə işarələri yox)
function publicMedia(st) {
  if (!st || !st.ok || st.t === null || st.t === undefined) return { ok: false };
  return { ok: true, t: st.t, d: st.d, paused: st.paused, ended: st.ended, fps: watch.fps.fps, rate: watch.fps.rate };
}

// ---------------------------------------------------------------------------
// Diaqnostika: pleyerin dərin statistikası (2 saniyədən bir, yalnız tapılmış pleyer çərçivəsində).
// Bufer, atılan/korlanmış kadrlar, ekrana çıxan kadrlar (requestVideoFrameCallback), waiting/stalled/seeking,
// səhifənin görünməsi, YouTube pleyer vəziyyəti və "Stats for nerds" (video ID-si, cpn və ünvanlar olmadan).
// Google hesabına girişin olub-olmaması yalnız istifadəçi diaqnostika panelində icazə veribsə yoxlanılır.
// ---------------------------------------------------------------------------
const diagOpts = { signIn: false };
const statsScript = (signIn) => `(() => {
  const D = window.__spDiag || (window.__spDiag = { vis: 0, waiting: 0, stalled: 0, seeking: 0, waitMs: 0, waitAt: 0, pres: 0, maxGap: 0, lastPres: 0, v: null, errs: 0, vid: 0, seen: new WeakSet() });
  if (!D.hooked) { D.hooked = true; document.addEventListener('visibilitychange', () => { D.vis++; }); }
  ${FIND}
  if (!v) return null;
  if (D.v !== v) {
    D.v = v; D.pres = null; D.lastPres = 0; D.maxGap = 0; D.waitAt = 0;
    const vid = ++D.vid;
    const endWait = () => { if (D.v === v && D.waitAt) { D.waitMs += performance.now() - D.waitAt; D.waitAt = 0; } };
    // Əvvəl görülmüş <video>-ya qayıdanda (A → B → A) dinləyicilər ikinci dəfə qoşulmasın; sayğac yalnız cari video üçündür
    if (!D.seen.has(v)) {
      D.seen.add(v);
      v.addEventListener('waiting', () => { if (D.v !== v) return; D.waiting++; if (!D.waitAt) D.waitAt = performance.now(); });
      v.addEventListener('stalled', () => { if (D.v === v) D.stalled++; });
      v.addEventListener('seeking', () => { if (D.v === v) D.seeking++; });
      v.addEventListener('error', () => { if (D.v === v) D.errs++; });
      v.addEventListener('playing', endWait); v.addEventListener('canplay', endWait); v.addEventListener('pause', endWait);
    }
    if (v.requestVideoFrameCallback) {
      const f = (now, meta) => {
        if (D.vid !== vid) return;
        if (D.lastPres) D.maxGap = Math.max(D.maxGap, now - D.lastPres);
        D.lastPres = now; D.pres = meta.presentedFrames;
        v.requestVideoFrameCallback(f);
      };
      v.requestVideoFrameCallback(f);
    }
  }
  const q = v.getVideoPlaybackQuality ? v.getVideoPlaybackQuality() : null;
  let ahead = null;
  try { for (let i = 0; i < v.buffered.length; i++) if (v.buffered.start(i) <= v.currentTime + 0.1 && v.buffered.end(i) >= v.currentTime) ahead = v.buffered.end(i) - v.currentTime; } catch {}
  const out = {
    vid: D.vid, vw: v.videoWidth, vh: v.videoHeight, t: v.currentTime, d: isFinite(v.duration) ? v.duration : null, rate: v.playbackRate, paused: v.paused, ended: v.ended,
    rs: v.readyState, ns: v.networkState, ahead: ahead === null ? null : Math.round(ahead * 10) / 10, ranges: v.buffered.length,
    total: q ? q.totalVideoFrames : null, dropped: q ? q.droppedVideoFrames : null, corrupted: q && q.corruptedVideoFrames !== undefined ? q.corruptedVideoFrames : null,
    presented: v.requestVideoFrameCallback ? D.pres : null, maxGapMs: Math.round(D.maxGap), sinceFrameMs: D.lastPres ? Math.round(performance.now() - D.lastPres) : null,
    waiting: D.waiting, stalled: D.stalled, seeking: D.seeking, mediaErrors: D.errs, waitMs: Math.round(D.waitMs + (D.waitAt ? performance.now() - D.waitAt : 0)),
    vis: document.visibilityState, hidden: document.hidden, visChanges: D.vis, err: v.error ? v.error.code : null,
  };
  D.maxGap = 0;
  const p = document.getElementById('movie_player');
  if (p) {
    try { out.ytState = p.getPlayerState(); } catch {}
    try { out.quality = p.getPlaybackQuality(); } catch {}
    try {
      const n = p.getStatsForNerds && p.getStatsForNerds();
      if (n && typeof n === 'object') {
        const keep = {};
        for (const [k, val] of Object.entries(n)) {
          if (/id|cpn|url|debug|mystery|session/i.test(k) || !/codec|resol|dims|frame|bandwidth|buffer|network|color|drm|latency|viewport|volume|live/i.test(k)) continue;
          keep[k] = String(val && typeof val === 'object' ? JSON.stringify(val) : val).slice(0, 120);
        }
        out.nerds = keep;
      }
    } catch {}
    const e = document.querySelector('.ytp-error');
    if (e && e.getClientRects().length) out.why = ((e.querySelector('.ytp-error-content-wrap-reason') || e).innerText || '').split('\\n')[0].trim().slice(0, 80);
  }
  if (${signIn ? 'true' : 'false'}) {
    out.signedIn = document.querySelector('#avatar-btn, ytd-topbar-menu-button-renderer img') ? 'bəli' : document.querySelector('a[href*="ServiceLogin"], ytd-button-renderer a[href*="accounts.google.com"]') ? 'xeyr' : 'naməlum';
  }
  return out;
})()`;
const cleanNum = (x) => (Number.isFinite(x) ? Math.round(x * 100) / 100 : null);
function cleanStats(r) {
  if (!r || typeof r !== 'object') return null;
  const out = {};
  for (const k of ['vid', 'vw', 'vh', 't', 'd', 'rate', 'rs', 'ns', 'ahead', 'ranges', 'total', 'dropped', 'corrupted', 'presented', 'maxGapMs', 'sinceFrameMs', 'waiting', 'stalled', 'seeking', 'mediaErrors', 'waitMs', 'visChanges', 'err', 'ytState']) out[k] = cleanNum(r[k]);
  for (const k of ['paused', 'ended', 'hidden']) out[k] = typeof r[k] === 'boolean' ? r[k] : null;
  for (const k of ['vis', 'quality', 'why', 'signedIn']) if (typeof r[k] === 'string') out[k] = r[k].replace(/https?:\/\/\S+/g, '').slice(0, 80);
  if (r.nerds && typeof r.nerds === 'object') {
    out.nerds = {};
    for (const [k, v] of Object.entries(r.nerds).slice(0, 20)) if (typeof v === 'string') out.nerds[String(k).slice(0, 40)] = v.replace(/https?:\/\/\S+/g, '').slice(0, 120);
  }
  return out;
}
let statsBusy = false;
// Videonun kadr sürəti (tutma ona uyğunlaşır) və təkrarlanan donma (ikinci, güclü videokart təklif olunur)
const watch = { fps: QualityLib.fpsWatch(), freeze: QualityLib.freezeWatch(), told: false };
function watchReset() { watch.fps = QualityLib.fpsWatch(); watch.freeze = QualityLib.freezeWatch(); }
function watchStats(s) {
  watch.fps.push(s);
  if (!watch.freeze.push(s, Date.now()) || watch.told) return;
  const name = gpu.suggest(sysinfo.cached()?.gpus);
  if (!name) return;
  watch.told = true; // bir açılışda bir dəfə
  diag.event('M', 'gpu-suggest', { name });
  toWin('gpu-suggest', { name });
}
async function pollStats() {
  const frame = mediaFrame && !mediaFrame.isDestroyed?.() && mediaFrame.detached !== true ? mediaFrame : null;
  if (!frame) { perfmon.setYt(null); return; }
  if (statsBusy) return;
  statsBusy = true;
  let timer;
  try {
    const late = new Promise((_r, rej) => { timer = setTimeout(() => rej(new Error('səhifə 3 san cavab vermədi')), 3000); });
    const s = cleanStats(await Promise.race([frame.executeJavaScript(statsScript(diagOpts.signIn)), late]));
    perfmon.setYt(s);
    watchStats(s);
  } catch (e) { perfmon.setYt(NA('failed', String(e?.message || e).slice(0, 120))); } finally { clearTimeout(timer); statsBusy = false; }
}

// ---------------------------------------------------------------------------
// Avtomatik bərpa: YouTube bəzən bir müddət sonra "Something went wrong" deyib ilişir (reklam
// bloklayıcısı söndürülsə də). Tətbiqi yenidən açmaq düzəldir, çünki səhifə sıfırdan yüklənir —
// eyni şeyi avtomatik edirik: xəta ekranı və ya uzun ilişmə görüləndə səhifə yenilənir və video
// eyni saniyədən (eyni oynat/dayandır vəziyyətində) davam edir. Sonsuz dövr olmasın deyə limitlidir.
// ---------------------------------------------------------------------------
const HEAL_ERR_MS = 1200; // xəta ekranı bu qədər qalsa (bir yoxlama səhvi yox, həqiqətən ilişib)
const HEAL_STALL_MS = 15000; // oynayır, amma vaxt irəliləmir və bufer boşdur
// Bərpadan sonrakı 1 dəqiqədə video yenə donarsa (YouTube-da eyni yerdə ilişmə) — çox gözləmədən yenidən
const HEAL_AFTER_MS = 60000;
const HEAL_AFTER_STALL_MS = 6000;
const HEAL_OK_SEC = 1.5; // "bərpa olundu" yalnız video həqiqətən bu qədər irəli gedəndə deyilir
const HEAL_MAX = 5; // 10 dəqiqədə ən çox (bərpa artıq ~3 san çəkir)
const heal = { url: '', t: 0, d: 0, playing: false, lastT: -1, movedAt: 0, errAt: 0, tries: [], resume: null, confirm: null, gaveUp: false, watchUntil: 0 };
function healNotify(info) {
  diag.log('K', 'bərpa:', info);
  toWin('film-heal', info);
}
function healReset() { Object.assign(heal, { url: '', t: 0, d: 0, playing: false, lastT: -1, movedAt: Date.now(), errAt: 0, resume: null, confirm: null, watchUntil: 0, side: null, dryAt: 0 }); }
// Birgə izləmədə ilişən video qəsdən dayandırılır (o biri tərəf gözləsin deyə), ona görə bufer pleyerin yanındakı koddan bilinir
function viewSide(s) { heal.side = { rs: s.rs, ad: s.ad, at: Date.now() }; }
// Eyni video/səhifədirmi: YouTube-da videonu v müəyyən edir; başqa saytlarda yönləndirmənin əlavə etdiyi parametrlər,
// http/https və www. fərqi sayılmır
function pageKey(u) {
  const v = videoUrl(u);
  if (v?.startsWith('https://www.youtube.com/watch?v=')) return v;
  try { const x = new URL(u); return x.host.replace(/^www\./, '') + x.pathname; } catch { return u; }
}
// reason 'crash' — saytın prosesi düşüb (bir hadisəyə bir xəbər: 'crash' və ya 'crash-stop'). Qaytarır: yeniləndimi
function healRecover(reason, why = '') {
  if (!filmAlive()) return false;
  const crash = reason === 'crash';
  const wc = S.film.webContents;
  const now = Date.now();
  heal.confirm = null;
  heal.tries = heal.tries.filter((x) => now - x < 10 * 60e3);
  if (heal.tries.length >= HEAL_MAX) {
    heal.resume = null; // səhifə daha yenilənmir: əvvəlki cəhdin gözləməsi 45 san sonra ikinci xəbər verməsin
    if (crash) healNotify({ phase: 'crash-stop' });
    if (!heal.gaveUp) {
      heal.gaveUp = true;
      if (!crash) healNotify({ phase: 'fail', reason });
      perfmon.healEvent('fail', { reason, why, tries: heal.tries.length });
    }
    return false;
  }
  heal.gaveUp = false;
  heal.tries.push(now);
  const url = wc.getURL();
  const saved = heal.url === url;
  const t = saved ? heal.t : 0;
  // navAt: yeni səhifə açılan an (onNavigated) — ondan əvvəlki yoxlamalar köhnə səhifəyə aiddir.
  // Çökmədə yadda saxlanmış yer yoxdursa bərpa gözlənilmir (yoxsa öz-özünə başlayan video dayandırılardı)
  heal.resume = crash && !saved ? null : { url, reason, t, play: heal.playing, d: heal.d, at: now, until: now + 45000, navAt: 0 };
  heal.errAt = 0;
  heal.movedAt = now;
  mediaFrame = null;
  if (why) diag.log('K', 'pleyer xətası:', why);
  perfmon.healEvent('start', { reason, why, pos: Math.round(t * 10) / 10, try: heal.tries.length });
  healNotify(crash ? { phase: 'crash' } : { phase: 'reload', reason, t });
  wc.reload();
  return true;
}
// "Yenilə" düyməsi: səhifəni yeniləyir, video oynayırdısa (və ya ilişmişdisə) eyni saniyədən davam edir.
// Avtomatik bərpanın limitinə daxil deyil (istifadəçinin öz istəyidir).
function smartReload({ ignoreCache = false } = {}) {
  if (!filmAlive()) return;
  const wc = S.film.webContents;
  const now = Date.now();
  heal.confirm = null;
  if (heal.url && heal.url === wc.getURL() && heal.t > 1) {
    heal.resume = { url: heal.url, reason: 'manual', t: heal.t, play: heal.playing, d: heal.d, at: now, until: now + 45000, navAt: 0 };
    heal.errAt = 0;
    heal.movedAt = now;
    healNotify({ phase: 'reload', reason: 'manual', t: heal.t });
    perfmon.healEvent('start', { reason: 'manual', pos: Math.round(heal.t * 10) / 10 });
  }
  mediaFrame = null;
  if (ignoreCache) wc.reloadIgnoringCache(); else wc.reload();
}
// YouTube: pleyer 1080p-dən yuxarı (1440p/4K) seçibsə, 1080p-yə endirilir — partnyora onsuz da ən çox 1080p
// gedir, 4K isə RAM/GPU yeyir və "Something went wrong" xətalarına səbəb ola bilir. Yalnız aşağı salır.
let ytLastCheck = 0;
let ytLastQ = '';
const YT_SCRIPT = `(() => {
  const p = document.getElementById('movie_player');
  if (!p || typeof p.getPlaybackQuality !== 'function') return null;
  const q = p.getPlaybackQuality();
  const lv = typeof p.getAvailableQualityLevels === 'function' ? p.getAvailableQualityLevels() : [];
  if (['highres', 'hd2880', 'hd2160', 'hd1440'].includes(q) && typeof p.setPlaybackQualityRange === 'function') {
    const want = ['hd1080', 'hd720'].find((x) => lv.includes(x));
    if (want) { p.setPlaybackQualityRange(want, want); return q + '>' + want; }
  }
  return q;
})()`;
async function ytQualityCap() {
  const now = Date.now();
  if (now - ytLastCheck < 5000 || !filmAlive()) return;
  ytLastCheck = now;
  let host = '';
  try { host = new URL(S.film.webContents.getURL()).hostname; } catch { return; }
  if (!/(^|\.)youtube\.com$/.test(host)) return;
  const r = await S.film.webContents.mainFrame.executeJavaScript(YT_SCRIPT).catch(() => null);
  if (typeof r === 'string' && r.length < 40 && r !== ytLastQ) { ytLastQ = r; diag.log('K', 'youtube keyfiyyət:', r); }
}

function healDone(c) {
  heal.confirm = null;
  healNotify({ phase: 'ok', t: c.t, reason: c.reason });
  perfmon.healEvent('ok', { reason: c.reason, pos: Math.round(c.t * 10) / 10, loadedAt: Math.round(c.before * 10) / 10, durationMs: Date.now() - c.at });
}
// Əmr verildi, amma video hələ yüklənməyə bilər (YouTube ~60-cı saniyədən o yana vermirsə, orada qalır).
// Vaxt həqiqətən irəliləyəndə bərpa bitmiş sayılır; donarsa healRecover gözləməni ləğv edir.
function healConfirm(st, now) {
  const c = heal.confirm;
  if (now > c.until || S.film.webContents.getURL() !== c.url) { heal.confirm = null; return; }
  if (st.ad || st.paused || st.ended) { c.last = -1; return; } // reklamın öz vaxtı var — sonra sıfırdan ölçülür
  const step = c.last < 0 ? 0 : st.t - c.last;
  c.last = st.t;
  if (step > 0 && step < 5) c.ran += step; // daha böyük addım irəli çəkmədir, oynama deyil
  if (c.ran >= HEAL_OK_SEC) healDone(c);
}
async function healTick(st, askedAt = Date.now()) {
  const now = Date.now();
  if (heal.resume) {
    // Yeniləmədən sonra: video hazır olan kimi əvvəlki saniyəyə qayıt
    const r = heal.resume;
    const url = S.film.webContents.getURL();
    if (st.ok && st.ad) r.until += now - (r.seen || r.at); // reklamın vaxtı 45 saniyəyə sayılmır
    r.seen = now;
    if (now > r.until) {
      heal.resume = null;
      if (pageKey(url) !== pageKey(r.url)) return; // istifadəçi başqa səhifəyə keçib
      healNotify({ phase: 'fail', reason: r.reason });
      perfmon.healEvent('fail', { reason: r.reason, why: 'video 45 san ərzində hazır olmadı' });
      return;
    }
    // Yeni səhifə hələ açılmayıb (və ya bu cavab köhnə səhifədən gəlib) — gözlə. Əvvəllər bərpa köhnə
    // səhifəyə tətbiq olunurdu və yenilənmiş video əvvəldən başlayırdı.
    if (!heal.resume.navAt || askedAt < heal.resume.navAt) return;
    if (!st.ok || st.err || st.ad || st.t === null) return;
    // Başqa səhifədə (razılıq, giriş, yönləndirmə) video yoxdursa gözlənilir; orada video hazırdırsa — bərpa ləğv olunur
    if (pageKey(url) !== pageKey(r.url)) { heal.resume = null; return; }
    const live = !(r.d > 0); // canlı yayım (uzunluğu yoxdur): geri çəkilmir
    if (!live && !(st.d > 0)) return;
    // Yeniləmədən dərhal sonra əvvəlcə başqa video (reklam/önizləmə) hazır ola bilər — eyni uzunluqda olanı gözlə.
    // (Ölçüyə görə gözləmək olmaz: tam ekrandan çıxanda pleyer kiçilir və bərpa 10+ san gecikirdi.)
    if (heal.resume.d > 0 && Math.abs(st.d - heal.resume.d) > 3 && now - heal.resume.at < 8000) return;
    const { play, at } = r;
    const t = live ? 0 : r.t;
    const reason = r.reason === 'manual' ? 'manual' : 'auto';
    heal.resume = null;
    const before = st.t;
    // Birgə izləmədə yeri və oynamanı vaxt xətti bərpa edir (bu arada partnyor pauza basmış ola bilər)
    if (S.filmView) { healDone({ t, before, at, reason }); return; }
    if (t > 1 && Math.abs(st.t - t) > 1.5) await filmMedia('seekTo', t);
    await filmMedia(play ? 'play' : 'pause');
    heal.movedAt = Date.now();
    heal.lastT = -1;
    heal.watchUntil = Date.now() + HEAL_AFTER_MS;
    const c = { t, before, at, reason, until: heal.watchUntil, url: S.film.webContents.getURL(), ran: 0, last: -1 };
    if (play) heal.confirm = c; else healDone(c); // dayandırılmış video irəliləməyəcək — gözləməyə dəyməz
    return;
  }
  if (!st.ok) { heal.errAt = 0; return; }
  if (st.err) {
    if (!heal.errAt) heal.errAt = now;
    else if (now - heal.errAt >= HEAL_ERR_MS) healRecover('error', st.why);
    return;
  }
  heal.errAt = 0;
  if (heal.confirm) healConfirm(st, now);
  if (st.paused || st.ended || Math.abs(st.t - heal.lastT) > 0.05) heal.movedAt = now;
  heal.lastT = st.t;
  if (st.ad) return; // reklam gedirsə vaxtı yadda saxlamırıq
  if (!st.ended && st.t > 0.5) Object.assign(heal, { url: S.film.webContents.getURL(), t: st.t, d: st.d || 0, playing: !st.paused });
  ytQualityCap();
  if (S.filmView) {
    const s = heal.side;
    const dry = s && now - s.at < 3000 && s.rs < 3 && !s.ad && !st.ended && heal.t > 0.5 && heal.url === S.film.webContents.getURL();
    if (!dry) heal.dryAt = 0;
    else if (now - (heal.dryAt ||= now) > HEAL_STALL_MS) { heal.dryAt = 0; healRecover('stall', `${HEAL_STALL_MS / 1000} san bufer boşdur (birgə izləmə)`); }
    return;
  }
  if (st.paused || st.ended) return;
  const frozen = now - heal.movedAt;
  if (now < heal.watchUntil && frozen > HEAL_AFTER_STALL_MS) healRecover('stall', `bərpadan sonra ${Math.round(frozen / 1000)} san irəliləmir`);
  else if (st.stalled && frozen > HEAL_STALL_MS) healRecover('stall', `${Math.round(frozen / 1000)} san bufer boşdur`);
}

let mediaTimer = null;
let mediaTick = 0;
let lastMediaJson = '';
let mediaBusy = false;
function startMediaPoll() {
  if (mediaTimer) return;
  healReset();
  watchReset();
  heal.tries = [];
  heal.gaveUp = false;
  mediaTimer = setInterval(async () => {
    if (!filmAlive()) { stopMediaPoll(); return; }
    if (mediaBusy) return; // əvvəlki yoxlama hələ bitməyib (ağır səhifə) — üst-üstə yığılmasın
    mediaBusy = true;
    try {
      mediaTick++;
      const askedAt = Date.now();
      const st = await filmMedia('get', 0, mediaTick % 4 === 0);
      await healTick(st, askedAt);
      if (mediaTick % 2 === 0) pollStats(); // gözləmədən: statistika bərpanı və idarəni gecikdirməsin
      const pub = publicMedia(st);
      const j = JSON.stringify(pub);
      if (j !== lastMediaJson) { lastMediaJson = j; toWin('film-media', pub); }
    } catch {} finally { mediaBusy = false; }
  }, 1000);
}
function stopMediaPoll() {
  clearInterval(mediaTimer);
  mediaTimer = null;
  mediaFrame = null;
  mediaBusy = false;
  heal.resume = null;
  heal.confirm = null;
  lastMediaJson = '';
  perfmon.setYt(null);
  toWin('film-media', { ok: false });
}

// Pəncərədən gələn idarəetmə (oynat/dayandır/irəli-geri). Nəticə dərhal pəncərəyə də göndərilir.
async function control(action, value) {
  const st = publicMedia(await filmMedia(action, value));
  if (action !== 'get') {
    heal.movedAt = Date.now(); // istifadəçi idarə edir — ilişmə sayğacı sıfırdan
    setTimeout(async () => { // vəziyyət dərhal yenilənsin (1 san gözləmədən)
      const s2 = publicMedia(await filmMedia('get'));
      lastMediaJson = JSON.stringify(s2);
      toWin('film-media', s2);
    }, 250);
  }
  return st;
}
const playerFrame = () => (mediaFrame && !mediaFrame.isDestroyed?.() && mediaFrame.detached !== true ? mediaFrame : null);
const resetFrame = () => { mediaFrame = null; lastMediaJson = ''; }; // yeni səhifənin ilk vəziyyəti mütləq göndərilsin
// Kino-da yeni sənəd açıldı (əsas çərçivə) — gözləyən bərpa artıq yeni səhifəyə tətbiq oluna bilər
function onNavigated() {
  mediaFrame = null;
  if (heal.resume && !heal.resume.navAt) heal.resume.navAt = Date.now();
}

const setDiagOpts = (o) => { diagOpts.signIn = o?.signIn === true; };

module.exports = { setDiagOpts, cleanStats, statsScript, MEDIA_ACTIONS, control, smartReload, healRecover, startMediaPoll, stopMediaPoll, resetFrame, viewSide, playerFrame, onNavigated, filmMedia, publicMedia, cleanMedia, _mediaScript: mediaScript, _heal: heal, _healTick: healTick };
