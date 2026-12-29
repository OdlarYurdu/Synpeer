// Synpeer — Tətbiq pəncərəsi
'use strict';
const { app, BrowserWindow, dialog } = require('electron');
const { INDEX_PATH, PRELOAD, ICON } = require('./paths');
const { S, filmAlive } = require('./state');
const diag = require('./diag');
const perfmon = require('./perfmon');
const { guardAttach, dropWanted } = require('./watch');

// Tətbiq səhifəsi yenilənəndə və ya çökəndə otaq itir: gizli Kino idarəsiz oynamasın, gözləyən istəklər atılsın
// (<webview> görünüşü səhifə ilə birlikdə özü gedir)
function appPageGone() {
  S.page++;
  dropWanted();
  if (filmAlive() && !S.filmView) S.film.destroy();
}

// Çökən səhifə yenidən yüklənir, amma sonsuz dövrə düşmür
const CRASH_WINDOW_MS = 5 * 60e3;
const CRASH_MAX = 3;
function watchAppPage(win) {
  let crashes = [];
  win.webContents.on('did-start-navigation', (e) => { if (e.isMainFrame && !e.isSameDocument) appPageGone(); });
  win.webContents.on('render-process-gone', (_e, d) => {
    appPageGone();
    if (d?.reason === 'clean-exit' || S.quitting) return;
    const now = Date.now();
    crashes = crashes.filter((x) => now - x < CRASH_WINDOW_MS);
    const retry = crashes.length < CRASH_MAX;
    crashes.push(now);
    diag.event('M', 'app-page-crash', { reason: d?.reason, exitCode: d?.exitCode, retry });
    // Hadisənin içindən yenidən yükləmək Electron-u çökdürə bilər
    setImmediate(() => {
      if (win.isDestroyed() || S.quitting) return;
      if (retry) { win.webContents.reload(); return; }
      dialog.showMessageBox(win, {
        type: 'error',
        title: 'Synpeer',
        message: 'Synpeer pəncərəsi dəfələrlə çökdü',
        detail: 'Pəncərə 5 dəqiqə ərzində bir neçə dəfə çökdü və daha avtomatik bərpa olunmur. Synpeer-i bağlayıb yenidən açın. Təkrarlanarsa, videokart sürücüsünü yeniləyin.',
        buttons: ['Synpeer-i bağla'],
      }).then(() => app.quit()).catch(() => {});
    });
  });
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 760,
    minHeight: 520,
    backgroundColor: '#050507',
    title: 'Synpeer',
    autoHideMenuBar: true,
    icon: ICON,
    webPreferences: {
      preload: PRELOAD,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      webviewTag: true, // Birgə izləmə; hər qoşulma main/watch.js-də yoxlanılır
      devTools: !app.isPackaged, // quraşdırılmış versiyada DevTools bağlıdır
      backgroundThrottling: false, // fonda olanda da yayım dayanmasın
    },
  });
  S.win = win;
  win.setMenuBarVisibility(false);
  perfmon.attachWindow(win, 'app');
  guardAttach(win);
  watchAppPage(win);
  win.loadFile(INDEX_PATH);
  win.on('closed', () => {
    S.win = null;
    if (filmAlive()) S.film.destroy(); // gizli Kino pəncərəsi tətbiqi açıq saxlamasın
  });
  return win;
}

module.exports = { createWindow };
