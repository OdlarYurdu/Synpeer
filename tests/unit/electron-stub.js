// Main proses modullarını Electron-suz yükləmək üçün saxta "electron" modulu (yalnız unit testlər).
// Qeydə alınan handler-lər testlərdə birbaşa çağırılır.
'use strict';
const Module = require('module');
const fs = require('fs'), os = require('os'), path = require('path');
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'synpeer-unit-'));
process.on('exit', () => fs.rmSync(DATA, { recursive: true, force: true }));

const rec = { handle: {}, on: {}, appOn: {}, external: [], sources: [], sent: [] };
class FakeWin {
  constructor(opts) { this.opts = opts; this.destroyed = false; this.webContents = { send: (c, p) => rec.sent.push([c, p]), on() {} }; }
  isDestroyed() { return this.destroyed; }
  getMediaSourceId() { return 'window:own:0'; }
  getBounds() { return { x: 0, y: 0, width: 1280, height: 800 }; }
  setMenuBarVisibility() {} loadFile() {} on() {}
}
const electron = {
  app: {
    isPackaged: false, userAgentFallback: 'Mozilla/5.0 Chrome/1 Electron/45 synpeer/2.0.0',
    getPath: () => DATA, getVersion: () => '0.0.0-test',
    on: (ev, fn) => { (rec.appOn[ev] ||= []).push(fn); },
    commandLine: { appendSwitch() {} },
  },
  ipcMain: { handle: (n, fn) => { rec.handle[n] = fn; }, on: (n, fn) => { rec.on[n] = fn; } },
  shell: { openExternal: (u) => { rec.external.push(u); } },
  screen: { on() {}, getDisplayMatching() { throw new Error('no display'); }, getPrimaryDisplay() { return { workArea: { width: 1920, height: 1040 }, size: { width: 1920, height: 1080 }, scaleFactor: 1 }; } },
  desktopCapturer: { getSources: async () => rec.sources },
  session: { fromPartition: () => ({}), defaultSession: {} },
  BrowserWindow: FakeWin,
  net: {},
};
const ghostery = { ElectronBlocker: {}, adsAndTrackingLists: [] }; // test fromLists əlavə edə bilər
const orig = Module._load;
Module._load = function load(request, ...rest) {
  if (request === 'electron') return electron;
  if (request === '@ghostery/adblocker-electron') return ghostery;
  return orig.call(this, request, ...rest);
};

module.exports = { electron, rec, FakeWin, ghostery };
