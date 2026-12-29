// Synpeer — Electron main process (giriş nöqtəsi)
// Modullar main/ qovluğundadır:
//   security — etibar sərhədləri və icazələr   window  — tətbiq pəncərəsi
//   film     — Kino brauzeri pəncərəsi          media   — video idarəsi, avtomatik bərpa
//   capture  — ekran/Kino tutma                 ipc     — bütün pəncərə ↔ main kanalları
//   gpu      — videokart seçimi                 adblock, updater, diag, migrate
'use strict';

const path = require('path');
const { app, BrowserWindow, Menu, session, screen } = require('electron');
const diag = require('./main/diag');
const perfmon = require('./main/perfmon');
const film = require('./main/film');
const gpu = require('./main/gpu');
const capture = require('./main/capture');
const { migrateUserData } = require('./main/migrate');
const { registerIpc } = require('./main/ipc');
const { guardNavigation, setupAppPermissions } = require('./main/security');
const { createWindow } = require('./main/window');
const { S, isFilm } = require('./main/state');

// Arxa fonda olanda heç nə yavaşlamasın (film, zəng, ekran tutma)
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
// SpareRendererForSitePerProcess: Chromium hər zaman bir ehtiyat (boş) renderer prosesi saxlayır — ~40 MB boşuna
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion,SpareRendererForSitePerProcess');

let migrated = null;
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // Köhnə adla ("Watch Party") quraşdırılmış versiyanın ayarları — yalnız quraşdırılmış tətbiqdə, bir dəfə
  if (app.isPackaged) migrated = migrateUserData(path.join(app.getPath('appData'), 'Watch Party'), app.getPath('userData'));
  gpu.init(); // Chromium açarı — 'ready'-dən əvvəl
  app.on('second-instance', () => {
    if (S.win) {
      if (S.win.isMinimized()) S.win.restore();
      S.win.focus();
    }
  });
  app.whenReady().then(init);
}

guardNavigation();

function init() {
  diag.hookConsole();
  perfmon.start(); // diaqnostika: sessiya faylı, saniyəlik ölçmələr, proses/enerji hadisələri
  // Rədd edilmiş promise-lər (məs. reklam bloklayıcının saytda xəta verən skriptləri) — Node-un iki sətirlik
  // xəbərdarlığı əvəzinə qısa, təkrarlanmayan jurnal sətri
  const seenRejections = new Map();
  process.on('unhandledRejection', (r) => {
    const msg = String(r?.message || r).slice(0, 160);
    const n = (seenRejections.get(msg) || 0) + 1;
    seenRejections.set(msg, n);
    if (n === 1 || n === 10 || n % 100 === 0) diag.log('M', `rədd edilmiş promise (${n}x):`, msg);
  });
  diag.log('M', `Synpeer ${app.getVersion()} · Electron ${process.versions.electron} · Chrome ${process.versions.chrome} · ${process.platform} ${process.getSystemVersion?.() || ''} ${process.arch}`);
  if (migrated) diag.log('M', 'Watch Party ayarları köçürüldü:', migrated.items.join(', ') || '—', `(${migrated.files} fayl${migrated.failed ? `, ${migrated.failed} alınmadı` : ''})`);
  try { const d = screen.getPrimaryDisplay(); diag.log('M', 'ekran:', `${d.size.width}x${d.size.height} DIP @${d.scaleFactor}x`, 'iş sahəsi', `${d.workArea.width}x${d.workArea.height}`); } catch {}
  app.on('render-process-gone', (_e, wc, d) => { if (!isFilm(wc)) diag.log('M', 'pəncərə prosesi düşdü:', d?.reason, d?.exitCode); });
  app.on('child-process-gone', (_e, d) => diag.log('M', 'proses düşdü:', d?.type, d?.reason, d?.exitCode));

  film.setupFilmSession();
  setupAppPermissions(session.defaultSession);
  capture.setupDisplayMedia(session.defaultSession);
  registerIpc();

  // Electron-un standart menyusu Ctrl+R / F5 / Ctrl+W verir: səhifə yenilənəndə otaq qırılır, gizli Kino isə idarəsiz
  // oynayır. Kopyalama/yapışdırma menyusuz da işləyir; macOS-da menyu qalır (orada onlar menyudan gəlir)
  if (process.platform !== 'darwin') Menu.setApplicationMenu(null);
  createWindow();
  app.on('activate', () => BrowserWindow.getAllWindows().length === 0 && createWindow());
}

// Main prosesdə tutulmamış xəta: jurnala və dərhal diskə yaz. Monitor hadisəsi Electron-un adi davranışını (xəta pəncərəsi) dəyişmir
process.on('uncaughtExceptionMonitor', (e) => {
  diag.event('M', 'uncaught-exception', `${e?.name}: ${e?.message}`.slice(0, 300));
  diag.flush(true);
});
app.on('before-quit', () => { S.quitting = true; perfmon.stop(); diag.endSession('quit'); });
app.on('window-all-closed', () => app.quit());
