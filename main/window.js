// Synpeer — Tətbiq pəncərəsi
'use strict';
const { app, BrowserWindow } = require('electron');
const { INDEX_PATH, PRELOAD, ICON } = require('./paths');
const { S, filmAlive } = require('./state');
const perfmon = require('./perfmon');
const { guardAttach } = require('./watch');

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
  win.loadFile(INDEX_PATH);
  win.on('closed', () => {
    S.win = null;
    if (filmAlive()) S.film.destroy(); // gizli Kino pəncərəsi tətbiqi açıq saxlamasın
  });
  return win;
}

module.exports = { createWindow };
