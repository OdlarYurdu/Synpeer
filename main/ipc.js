// Synpeer — Pəncərə ↔ main IPC. Bütün kanallar buradadır: hər biri əvvəlcə göndərənin öz səhifəmiz
// olduğunu (assertApp), sonra arqumentlərin növünü və həddini yoxlayır.
'use strict';
const fs = require('fs');
const path = require('path');
const { app, dialog, ipcMain, screen } = require('electron');
const adblock = require('./adblock');
const capture = require('./capture');
const diag = require('./diag');
const film = require('./film');
const gpu = require('./gpu');
const media = require('./media');
const perfmon = require('./perfmon');
const shot = require('./shot');
const { sanitize } = require('../src/lib/diag-lib');
const updater = require('./updater');
const { registerWatchIpc } = require('./watch');
const { S, toWin } = require('./state');
const { assertApp, fromApp, isWebUrl } = require('./security');

const FILM_NAV = new Set(['back', 'forward', 'reload', 'stop', 'show', 'hide', 'close']);
const DIAG_PER_SEC = 30; // pəncərə jurnalı doldurmasın
const DIAG_SNAP_MAX = 256 * 1024; // saniyəlik media statistikası (JSON) — bundan böyüyü atılır
const DIAG_EVENT_MAX = 4096;
const DIAG_SAVE_MAX = 80e6;
const FILM_INPUT_PER_SEC = 600; // siçan ~20/san, təkər və klaviatura ekran tezliyi qədər; bundan çoxu sui-istifadədir

// Saniyəlik sayğac: limiti keçən mesajlar sakitcə atılır
function rateLimit(max) {
  let t = 0, n = 0;
  return () => {
    const now = Date.now();
    if (now - t > 1000) { t = now; n = 0; }
    return ++n <= max;
  };
}

function registerIpc() {
  registerWatchIpc();
  // ---- Ekran seçicisi ----
  ipcMain.handle('get-sources', (e) => { assertApp(e); return capture.getSources(); });
  ipcMain.handle('select-source', (e, id, audio) => { assertApp(e); capture.selectSource(id, audio); });

  // ---- Kino brauzeri ----
  ipcMain.handle('film-open', async (e, url, hd) => {
    assertApp(e);
    if (typeof url !== 'string' || url.length > 4096 || !isWebUrl(url)) throw new Error('bad url');
    await film.open(url, hd);
    return true;
  });
  ipcMain.handle('film-nav', (e, action) => {
    assertApp(e);
    if (typeof action !== 'string' || !FILM_NAV.has(action)) return false;
    return film.nav(action);
  });
  ipcMain.handle('film-select', (e) => { assertApp(e); capture.selectFilm(); });
  ipcMain.handle('film-hold', (e) => { assertApp(e); return film.hold(e.sender); });
  ipcMain.handle('film-media', (e, action, value) => {
    assertApp(e);
    if (typeof action !== 'string' || !media.MEDIA_ACTIONS.has(action)) throw new Error('bad action');
    if (value !== undefined && (typeof value !== 'number' || !Number.isFinite(value))) throw new Error('bad value');
    return media.control(action, value);
  });
  ipcMain.handle('film-adblock', (e, on) => {
    assertApp(e);
    if (typeof on !== 'boolean') throw new Error('bad value');
    return film.setAdblock(on);
  });
  ipcMain.handle('film-state', (e) => { assertApp(e); return film.filmState(); });
  const inputBudget = rateLimit(FILM_INPUT_PER_SEC);
  ipcMain.on('film-input', (e, ev) => { if (fromApp(e) && inputBudget()) film.forwardInput(ev); });

  // ---- Ekran şəkli ----
  ipcMain.handle('shot-save', (e, png) => { assertApp(e); return shot.save(png); });
  ipcMain.handle('shot-view', (e) => { assertApp(e); return shot.view(); });
  ipcMain.handle('shot-show', (e) => { assertApp(e); return shot.show(); });

  // ---- Diaqnostika ----
  const diagBudget = rateLimit(DIAG_PER_SEC);
  ipcMain.on('diag-log', (e, text) => {
    if (!fromApp(e) || typeof text !== 'string' || !diagBudget()) return;
    diag.log('R', text.slice(0, 400));
  });
  // Pəncərənin saniyəlik media/renderer statistikası (perfmon snapshot-a birləşdirir)
  const snapBudget = rateLimit(4);
  ipcMain.on('diag-snap', (e, part) => {
    if (!fromApp(e) || !snapBudget() || !part || typeof part !== 'object' || Array.isArray(part)) return;
    let size = 0;
    try { size = JSON.stringify(part).length; } catch { return; }
    if (size > DIAG_SNAP_MAX) return;
    perfmon.setRenderer(part);
  });
  // Pəncərədən strukturlu hadisə (otaq, paylaşım, bağlantı vəziyyəti və s.)
  const evBudget = rateLimit(DIAG_PER_SEC);
  ipcMain.on('diag-event', (e, type, data) => {
    if (!fromApp(e) || !evBudget() || typeof type !== 'string' || !/^[\w:.-]{1,60}$/.test(type)) return;
    let ok = data === undefined;
    try { ok = ok || JSON.stringify(data).length <= DIAG_EVENT_MAX; } catch {}
    if (!ok) return;
    diag.event('R', type, data);
    if (type === 'quality-step' || type === 'share-start' || type === 'screen-in-start') perfmon.probe(type);
  });
  // Tam yerli hesabat (main-də də təmizlənir; pəncərə otaq kodunu da çıxarır və partnyorunkunu birləşdirir)
  ipcMain.handle('diag-report', async (e, maxSnapshots) => {
    assertApp(e);
    const n = Number.isInteger(maxSnapshots) && maxSnapshots >= 0 && maxSnapshots <= 1800 ? maxSnapshots : 1800;
    const ab = adblock.state();
    const kino = film.diagInfo();
    const rep = await perfmon.report({ maxSnapshots: n, extra: { gpuChoice: gpu.state(), kino: { ...(kino || { open: false }), adblock: `${ab.enabled ? 'açıq' : 'bağlı'}${ab.ready ? '' : ' (filtrlər yüklənməyib)'}` }, lines: diag.lines() } });
    return sanitize(rep);
  });
  ipcMain.handle('diag-live', async (e) => {
    assertApp(e);
    return sanitize({ ...perfmon.live(), gpuChoice: gpu.state() });
  });
  // Videokart seçimi: pəncərə aparat H.264-ü yoxlayıb bildirir; istifadəçi seçimi dəyişə bilər
  ipcMain.handle('gpu-report', (e, enc, dec) => {
    assertApp(e);
    if (typeof enc !== 'boolean' || typeof dec !== 'boolean') throw new Error('bad value');
    return gpu.report({ enc, dec });
  });
  ipcMain.handle('gpu-mode', (e, mode) => { assertApp(e); return gpu.setMode(mode); });
  // Donma təklifi qəbul olundu: güclü kart seçilir və Synpeer yenidən açılır (yüklənmiş yeniləmə varsa, o da quraşdırılır)
  ipcMain.handle('gpu-boost', (e) => {
    assertApp(e);
    gpu.setMode('auto');
    if (updater.install()) return true;
    app.relaunch();
    setImmediate(() => app.quit());
    return true;
  });
  ipcMain.handle('diag-opts', (e, o) => {
    assertApp(e);
    if (!o || typeof o !== 'object' || typeof o.deep !== 'boolean' || typeof o.signIn !== 'boolean') throw new Error('bad opts');
    media.setDiagOpts(o);
    return { deep: perfmon.setDeep(o.deep), signIn: o.signIn };
  });
  ipcMain.handle('diag-ping', (e) => { assertApp(e); return Date.now(); });
  // Hesabatı fayla saxla: yer və ad istifadəçi tərəfindən seçilir
  ipcMain.handle('diag-save', async (e, kind, content) => {
    assertApp(e);
    if (!['json', 'txt'].includes(kind) || typeof content !== 'string' || content.length > DIAG_SAVE_MAX) throw new Error('bad report');
    const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
    const r = await dialog.showSaveDialog(S.win, {
      title: 'Diaqnostika hesabatını saxla',
      defaultPath: path.join(app.getPath('downloads'), `synpeer-diaq-${stamp}.${kind}`),
      filters: [kind === 'json' ? { name: 'JSON', extensions: ['json'] } : { name: 'Mətn', extensions: ['txt'] }],
    });
    if (r.canceled || !r.filePath) return null;
    await fs.promises.writeFile(r.filePath, content, 'utf8');
    diag.event('M', 'diag-saved', { kind, bytes: content.length });
    return path.basename(r.filePath);
  });
  ipcMain.handle('diag-get', (e) => {
    assertApp(e);
    let disp = '';
    try { const d = screen.getDisplayMatching(S.win.getBounds()); disp = `${d.size.width}x${d.size.height} DIP @${d.scaleFactor}x`; } catch {}
    const ab = adblock.state();
    return {
      version: app.getVersion(),
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      os: `${process.platform} ${process.getSystemVersion?.() || ''} ${process.arch}`,
      display: disp,
      film: film.diagInfo(),
      adblock: `${ab.enabled ? 'açıq' : 'bağlı'}${ab.ready ? '' : ' (filtrlər yüklənməyib)'}`,
      update: updater.state(),
      lines: diag.lines(),
    };
  });

  // ---- Avtomatik yeniləmə ----
  updater.init((st) => toWin('update-state', { ...st, current: app.getVersion() }));
  ipcMain.handle('update-state', (e) => { assertApp(e); return { ...updater.state(), current: app.getVersion() }; });
  ipcMain.handle('update-check', (e) => { assertApp(e); return updater.check(); });
  ipcMain.handle('update-install', (e) => { assertApp(e); return updater.install(); });
}

module.exports = { registerIpc, rateLimit, FILM_NAV };
