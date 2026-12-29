// Tətbiq pəncərəsi: səhifə yenilənəndə/çökəndə Kino-nun taleyi, çökmə həddi, gözləyən açılış (saxta Electron)
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('events');
const { electron } = require('./electron-stub');

const dialogs = [];
electron.dialog = { showMessageBox: (_w, o) => { dialogs.push(o); return new Promise(() => {}); } };
electron.BrowserWindow = class extends EventEmitter {
  constructor() { super(); this.webContents = Object.assign(new EventEmitter(), { reloads: 0, reload() { this.reloads++; }, send() {} }); }
  isDestroyed() { return false; }
  setMenuBarVisibility() {} loadFile() {}
};
const { createWindow } = require('../../main/window');
const film = require('../../main/film');
const adblock = require('../../main/adblock');
const { S } = require('../../main/state');

const tick = () => new Promise((r) => setImmediate(r));
const fakeKino = () => (S.film = { destroyed: false, isDestroyed() { return this.destroyed; }, destroy() { this.destroyed = true; } });
const nav = (win, extra = {}) => win.webContents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false, ...extra });
test.afterEach(() => { S.film = S.win = null; S.filmView = false; });

test('tətbiq səhifəsi yenilənəndə gizli Kino bağlanır; səhifə daxili keçiddə yox', () => {
  const win = createWindow();
  const kino = fakeKino();
  nav(win, { isSameDocument: true });
  nav(win, { isMainFrame: false });
  assert.strictEqual(kino.destroyed, false);
  nav(win);
  assert.strictEqual(kino.destroyed, true);
});

test('çökən səhifə 5 dəqiqədə ən çox 3 dəfə yenidən yüklənir, sonra xəbər verilir', async () => {
  const win = createWindow();
  const crash = async (reason = 'crashed') => { win.webContents.emit('render-process-gone', {}, { reason, exitCode: 1 }); await tick(); await tick(); };
  const kino = fakeKino();
  await crash('clean-exit');
  assert.strictEqual(win.webContents.reloads, 0);
  assert.strictEqual(kino.destroyed, true, 'səhifə yoxdur — Kino da');
  for (let i = 0; i < 3; i++) await crash();
  assert.strictEqual(win.webContents.reloads, 3);
  assert.strictEqual(dialogs.length, 0);
  await crash();
  assert.strictEqual(win.webContents.reloads, 3, 'dövr yoxdur');
  assert.strictEqual(dialogs.length, 1);
  S.quitting = true;
  await crash();
  S.quitting = false;
  assert.strictEqual(dialogs.length, 1);
});

test('film.open() adblock gözləyərkən səhifə yenilənsə, Kino açılmır', async (t) => {
  const win = createWindow();
  let release, opened = 0;
  t.mock.method(adblock, 'whenReady', () => new Promise((r) => { release = r; }));
  // Pəncərə yaradılsa, sayılsın
  t.mock.method(electron.BrowserWindow.prototype, 'setMenuBarVisibility', () => { opened++; });
  const p = film.open('https://a.example/');
  nav(win);
  release();
  await p.catch(() => {});
  assert.strictEqual(S.film, null);
  assert.strictEqual(opened, 0);
});

test('səhifə yenilənəndə gözlənilən <webview> açılışı ləğv olunur', () => {
  const { rec } = require('./electron-stub');
  const { registerWatchIpc } = require('../../main/watch');
  const { pathToFileURL } = require('url');
  const { INDEX_PATH } = require('../../main/paths');
  registerWatchIpc();
  const win = createWindow();
  const attach = () => {
    let denied = false;
    win.webContents.emit('will-attach-webview', { preventDefault: () => { denied = true; } }, {}, { partition: film.FILM_PARTITION, src: 'about:blank' });
    return !denied;
  };
  return rec.handle['watch-open']({ senderFrame: { url: pathToFileURL(INDEX_PATH).href } }, 'https://a.example/').then(() => {
    assert.strictEqual(attach(), true);
    nav(win);
    assert.strictEqual(attach(), false);
  });
});
