// Electron-un standart menyusu (Ctrl+R, Ctrl+W) Windows/Linux-da pəncərə yaradılmazdan əvvəl götürülür
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { electron } = require('./electron-stub');

test('menyu pəncərədən əvvəl götürülür (macOS-da qalır)', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const order = [];
  const any = () => new Proxy(function () {}, { get: (_t, k) => (k === 'then' ? undefined : any()), apply: () => any() });
  electron.Menu = { setApplicationMenu: (m) => order.push(`menu:${m}`) };
  Object.assign(electron.app, { requestSingleInstanceLock: () => true, whenReady: async () => {}, quit() {} });
  electron.session = { fromPartition: any, defaultSession: any() };
  electron.BrowserWindow = class {
    constructor() { order.push('window'); this.webContents = any(); }
    isDestroyed() { return false; }
    setMenuBarVisibility() {} loadFile() {} on() {}
  };
  require('../../main.js');
  await new Promise((r) => setImmediate(r));
  assert.deepStrictEqual(order, process.platform === 'darwin' ? ['window'] : ['menu:null', 'window']);
});
