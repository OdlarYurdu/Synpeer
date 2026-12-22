// Synpeer — Birgə izləmə (main tərəfi): sayt tətbiq pəncərəsinin içində birbaşa açılır (<webview>, tutma yoxdur);
// pleyerin yanındakı film-sync.js ilə tətbiq pəncərəsi arasında əmr və vəziyyət mesajlarını yoxlayıb ötürür.
'use strict';
const { ipcMain } = require('electron');
const film = require('./film');
const media = require('./media');
const { S, isFilm, filmAlive, toWin } = require('./state');
const { assertApp, isWebUrl } = require('./security');

const ATTACH_MS = 10000;
let lastInput = 0, lastMove = 0;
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
    // Yeni səhifə videonu özü başlada bilər — ortaq vaxt xətti pleyerə çatana qədər səssizdir
    wc.on('did-start-navigation', (e) => { if (e.isMainFrame && !e.isSameDocument) { target = null; media.resetFrame(); wc.setAudioMuted(true); } });
    const nav = (url, inPage) => {
      const user = Date.now() - lastInput < 8000;
      lastInput = 0; // bir klik — bir keçid; sonrakı yönləndirmələri partnyorun səhifəsi özü edəcək
      toWin('watch-nav', { url, user, inPage });
    };
    wc.on('did-navigate', (_e2, url) => nav(url, false));
    wc.on('did-navigate-in-page', (_e2, url, main) => { if (main) nav(url, true); });
    film.open(w.url).catch(() => {});
  });
}
function onInput(_e, ev) {
  const t = Date.now();
  if (ev.type === 'mouseDown' || ev.type === 'rawKeyDown' || ev.type === 'keyDown') lastInput = t;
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
const num = (x) => typeof x === 'number' && Number.isFinite(x);
function set(key, t) {
  const f = player();
  if (!f || keyOf(f) !== key) return false;
  target = f;
  post(f, 'sync-set', t);
  if (t) S.film.webContents.setAudioMuted(false);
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
  ipcMain.handle('watch-set', (e, key, t) => {
    assertApp(e);
    if (typeof key !== 'string') throw new Error('bad key');
    if (t !== null && !(t && Number.isInteger(t.v) && typeof t.play === 'boolean' && num(t.pos) && num(t.at) && num(t.d) && num(t.vol))) throw new Error('bad target');
    return set(key, t && { v: t.v, play: t.play, pos: t.pos, at: t.at, d: t.d, vol: t.vol });
  });
  ipcMain.on('sync-pong', (e, r) => {
    const p = isFilm(e.sender) && e.senderFrame ? pings.get(r?.n) : null;
    if (p && p.key === keyOf(e.senderFrame)) p.done(r.now);
  });
  ipcMain.on('sync-side', (e, s) => {
    if (!fromPlayer(e) || !s || typeof s !== 'object') return;
    const out = {};
    for (const k of ['v', 't', 'd', 'rs', 'ahead', 'e', 'rate']) out[k] = num(s[k]) ? s[k] : null;
    toWin('watch-side', { ...out, ad: s.ad === true, busy: s.busy === true });
  });
  ipcMain.on('sync-act', (e, a) => {
    if (!fromPlayer(e) || !['play', 'pause', 'seek'].includes(a?.a) || !num(a.pos)) return;
    toWin('watch-act', { a: a.a, pos: a.pos });
  });
}

module.exports = { guardAttach, registerWatchIpc };
