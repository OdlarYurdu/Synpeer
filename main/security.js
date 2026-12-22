// Synpeer — Təhlükəsizlik sərhədləri: hansı səhifəyə etibar olunur, hara getmək olar, hansı icazələr verilir
'use strict';
const { app, shell } = require('electron');
const { fileURLToPath } = require('url');
const { INDEX_PATH } = require('./paths');
const { isFilm } = require('./state');

const isWebUrl = (u) => { try { return ['http:', 'https:'].includes(new URL(u).protocol); } catch { return false; } };

// Yalnız öz index.html-imizdən gələn sorğulara etibar edirik
function isAppUrl(u) {
  try {
    const url = new URL(u);
    if (url.protocol !== 'file:') return false;
    const p = fileURLToPath(url);
    return process.platform === 'win32' ? p.toLowerCase() === INDEX_PATH.toLowerCase() : p === INDEX_PATH;
  } catch {
    return false;
  }
}
const fromApp = (e) => !!e?.senderFrame && isAppUrl(e.senderFrame.url);
// IPC: tətbiq səhifəsindən gəlməyən hər sorğu rədd edilir
function assertApp(e) {
  if (!fromApp(e)) throw new Error('forbidden');
}

// Heç bir pəncərə/webview tətbiqdən kənara çıxa bilməsin.
// Kino brauzeri yalnız http/https saytlara gedə bilər; tətbiq pəncərəsi yalnız öz səhifəsinə.
function guardNavigation() {
  app.on('web-contents-created', (_e, wc) => {
    const allowed = (url) => (isFilm(wc) ? isWebUrl(url) : isAppUrl(url));
    // Tətbiqin öz pəncərəsinin qoşulmaları main/watch.js-də yoxlanılır, qalan hər yerdə <webview> qadağandır
    wc.on('will-attach-webview', (ev) => { if (!isAppUrl(wc.getURL())) ev.preventDefault(); });
    wc.on('will-navigate', (ev, url) => { if (!allowed(url)) ev.preventDefault(); });
    wc.on('will-redirect', (ev, url) => { if (!allowed(url)) ev.preventDefault(); });
    wc.setWindowOpenHandler(({ url }) => {
      if (isFilm(wc)) {
        // Reklam popup-ları bloklanır; eyni saytın "yeni tab" linki isə həmin pəncərədə açılır
        try {
          if (isWebUrl(url) && new URL(url).hostname === new URL(wc.getURL()).hostname) wc.loadURL(url);
        } catch {}
        return { action: 'deny' };
      }
      try {
        const u = new URL(url);
        if (u.protocol === 'https:' || u.protocol === 'http:') shell.openExternal(u.href);
      } catch {}
      return { action: 'deny' };
    });
  });
}

// Tətbiq sessiyası: yalnız lazım olan icazələr və yalnız öz səhifəmizə — kamera/mikrofon, ekran, tam ekran, kopyalama
const APP_PERMISSIONS = new Set(['media', 'display-capture', 'fullscreen', 'clipboard-sanitized-write']);
function setupAppPermissions(ses) {
  ses.setPermissionRequestHandler((wc, permission, cb, details) => {
    cb(APP_PERMISSIONS.has(permission) && isAppUrl(details?.requestingUrl || wc?.getURL()));
  });
  ses.setPermissionCheckHandler((wc, permission) => APP_PERMISSIONS.has(permission) && !!wc && isAppUrl(wc.getURL()));
}

module.exports = { isWebUrl, isAppUrl, fromApp, assertApp, guardNavigation, setupAppPermissions, APP_PERMISSIONS };
