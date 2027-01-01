// Synpeer — Birgə izləmə (main tərəfi): sayt tətbiq pəncərəsinin içində birbaşa açılır (<webview>, tutma yoxdur);
// pleyerin yanındakı film-sync.js ilə tətbiq pəncərəsi arasında əmr və vəziyyət mesajlarını yoxlayıb ötürür.
'use strict';
const { ipcMain } = require('electron');
const film = require('./film');
const media = require('./media');
const { S, isFilm, filmAlive, toWin } = require('./state');
const { assertApp, isWebUrl } = require('./security');
const { cleanTarget, cleanState, cleanAct } = require('./watch-clean');

const ATTACH_MS = 10000;
let lastInput = 0, lastMove = 0, restX = NaN, restY = NaN;
let wanted = null; // { url, at } — pəncərə görünüş istəyib, <webview>-un qoşulması gözlənilir

// <webview> yalnız tətbiqin öz pəncərəsində, yalnız istənildiyi an və yalnız bizim ayarlarla qoşula bilər
function guardAttach(win) {
  win.webContents.on('will-attach-webview', (e, prefs, params) => {
    const ok = wanted && Date.now() - wanted.at < ATTACH_MS && params.partition === film.FILM_PARTITION && params.src === 'about:blank';
    if (!ok) { e.preventDefault(); return; }
    for (const k of Object.keys(prefs)) if (/^(preload|nodeIntegration|enableBlinkFeatures|disableBlinkFeatures|additionalArguments|webviewTag)/.test(k)) delete prefs[k];
    Object.assign(prefs, film.sitePrefs());
  });
  win.webContents.on('did-attach-webview', (_e, wc) => {
    const w = wanted;
    wanted = null;
    if (!w) { wc.close(); return; }
    film.adopt(wc);
    wc.on('input-event', onInput);
    wc.on('before-input-event', (e, i) => {
      if (i.type !== 'keyDown') return;
      if (i.key === 'Escape') toWin('watch-esc');
      else if (i.key === 'F11') { e.preventDefault(); if (!i.isAutoRepeat) film.viewFullscreen(); } // fokus saytda olanda da işləsin
    });
    // Tam ekran çağırışı əvəz olunsun (film-sync.js); təkrarı zərərsizdir. Pleyer çərçivəsinə set() də bildirir
    for (const e of ['dom-ready', 'did-frame-finish-load']) wc.on(e, () => { for (const f of wc.mainFrame.framesInSubtree) post(f, 'sync-view'); });
    // Yeni səhifə videonu özü başlada bilər — ortaq vaxt xətti pleyerə çatana qədər səssizdir
    wc.on('did-start-navigation', (e) => { if (e.isMainFrame && !e.isSameDocument) { target = null; media.resetFrame(); wc.setAudioMuted(true); } });
    const nav = (url, inPage) => {
      if (isWebUrl(url)) S.filmFrom = url; // görünüşün ilk about:blank-ı sayılmır
      const user = Date.now() - lastInput < 8000;
      lastInput = 0; // bir klik — bir keçid; sonrakı yönləndirmələri partnyorun səhifəsi özü edəcək
      toWin('watch-nav', { url, user, inPage });
    };
    wc.on('did-navigate', (_e2, url) => nav(url, false));
    wc.on('did-navigate-in-page', (_e2, url, main) => { if (main) nav(url, true); });
    film.open(w.url).catch(() => {});
  });
}
const dropWanted = () => { wanted = null; };
function onInput(_e, ev) {
  const t = Date.now();
  if (ev.type === 'mouseDown' || ev.type === 'rawKeyDown' || ev.type === 'keyDown') lastInput = t;
  if (ev.type === 'mouseLeave' || ev.type === 'mouseEnter') return;
  if (ev.type === 'mouseMove') { // yerində titrəyən siçan hərəkət sayılmır (controls.js-dəki kimi)
    if (Math.hypot(ev.x - restX, ev.y - restY) < 4) return;
    restX = ev.x; restY = ev.y;
  }
  if (t - lastMove > 400) { lastMove = t; toWin('watch-input'); } // düymələr siçan filmin üstündə olanda da görünsün
}

// ---- Pleyer çərçivəsi ----
let target = null; // əmr verilmiş çərçivə
const alive = (f) => !!f && !f.isDestroyed?.() && f.detached !== true;
const keyOf = (f) => `${f.processId}:${f.routingId}`;
const post = (f, ch, x) => { try { if (alive(f)) f.send(ch, x); } catch {} };
function player() {
  const f = S.filmView && filmAlive() ? media.playerFrame() : null;
  if (target && (!alive(f) || keyOf(f) !== keyOf(target))) { post(target, 'sync-set', null); target = null; }
  return alive(f) ? f : null;
}
const fromPlayer = (e) => isFilm(e.sender) && S.filmView && !!e.senderFrame && !!target && keyOf(e.senderFrame) === keyOf(target);

let seq = 0;
const pings = new Map();
// Pleyer çərçivəsinin saatı: { key, now }; pleyer hələ yoxdursa null
function ping() {
  const f = player();
  if (!f) return null;
  const n = ++seq;
  return new Promise((res) => {
    const timer = setTimeout(() => { pings.delete(n); res(null); }, 1000);
    pings.set(n, { key: keyOf(f), done: (now) => { clearTimeout(timer); pings.delete(n); res(Number.isFinite(now) ? { key: keyOf(f), now } : null); } });
    post(f, 'sync-ping', n);
  });
}
// free: bu səhifə üçün vaxt xətti olmayacaq — səs qaytarılır
function set(key, t, free) {
  const f = player();
  if (!f || keyOf(f) !== key) return false;
  if (target !== f) post(f, 'sync-view');
  target = f;
  post(f, 'sync-set', t);
  if (t || free === true) S.film.webContents.setAudioMuted(false);
  return true;
}

function registerWatchIpc() {
  // Tətbiq <webview>-u yaratmazdan əvvəl ünvanı bildirir; görünüş artıq açıqdırsa, sadəcə yeni ünvana keçilir
  ipcMain.handle('watch-open', async (e, url) => {
    assertApp(e);
    if (typeof url !== 'string' || url.length > 4096 || !isWebUrl(url)) throw new Error('bad url');
    lastInput = 0;
    if (filmAlive() && S.filmView) { await film.open(url); return 'open'; }
    if (filmAlive()) film.nav('close'); // gizli Kino pəncərəsi
    wanted = { url, at: Date.now() };
    return 'attach';
  });
  ipcMain.handle('watch-ping', (e) => { assertApp(e); return ping(); });
  ipcMain.handle('watch-set', (e, key, t, free) => {
    assertApp(e);
    if (typeof key !== 'string') throw new Error('bad key');
    return set(key, cleanTarget(t), free);
  });
  ipcMain.on('sync-pong', (e, r) => {
    const p = isFilm(e.sender) && e.senderFrame ? pings.get(r?.n) : null;
    if (p && p.key === keyOf(e.senderFrame)) p.done(r.now);
  });
  ipcMain.on('sync-side', (e, s) => {
    const x = fromPlayer(e) && cleanState(s);
    if (!x) return;
    media.viewSide(x);
    toWin('watch-side', x);
  });
  ipcMain.on('sync-full', (e) => { if (isFilm(e.sender)) film.viewFullscreen(); });
  ipcMain.on('sync-act', (e, a) => {
    const x = fromPlayer(e) && cleanAct(a);
    if (x) toWin('watch-act', x);
  });
}

module.exports = { guardAttach, registerWatchIpc, dropWanted };
