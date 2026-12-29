// Yeniləmə quraşdırılmasa bunu demək; reklam siyahıları yüklənməyəndə təkrar cəhd (saxta saatla)
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Module = require('module');
const { EventEmitter } = require('events');
const { electron, ghostery } = require('./electron-stub');

const autoUpdater = Object.assign(new EventEmitter(), { quitAndInstall() {}, checkForUpdates: async () => {} });
const load = Module._load;
Module._load = function (request, ...rest) { return request === 'electron-updater' ? { autoUpdater } : load.call(this, request, ...rest); };

const tick = () => new Promise((r) => setImmediate(r));
// Fayl yazılışı həqiqidir: yüklü kompüterdə neçə dövr çəkəcəyi bilinmir, ona görə hədd həqiqi vaxtdır (saxta saat buna toxunmur)
const until = async (f) => { for (const end = performance.now() + 10000; performance.now() < end && !f();) await tick(); };

test('quraşdırma alınmasa mərhələ və versiya qalır, sonra yenə yoxlamaq olur', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { ...platform, value: 'win32' });
  electron.app.isPackaged = true;
  t.after(() => { Object.defineProperty(process, 'platform', platform); electron.app.isPackaged = false; });
  const updater = require('../../main/updater');
  updater.init(() => {});
  const ready = () => { autoUpdater.emit('update-downloaded', { version: '9.9.9' }); assert.strictEqual(updater.state().phase, 'ready'); };
  const failed = { phase: 'error', stage: 'install', version: '9.9.9', message: 'EPERM' };

  ready();
  autoUpdater.quitAndInstall = () => { throw new Error('EPERM'); };
  updater.install();
  await tick();
  assert.deepStrictEqual(updater.state(), failed);
  assert.strictEqual(updater.check(), true);

  ready();
  autoUpdater.quitAndInstall = () => { autoUpdater.emit('error', new Error('EPERM')); };
  updater.install();
  await tick();
  assert.deepStrictEqual(updater.state(), failed);

  autoUpdater.emit('error', new Error('net'));
  assert.deepStrictEqual(updater.state(), { phase: 'error', message: 'net' }, 'quraşdırma deyil');
});

test('siyahılar yüklənməsə 30 s, 1, 2, 5, sonra hər 10 dəqiqə; keş yazılmasa da mühərrik işləyir', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let calls = 0, offline = true;
  const engine = { onBeforeRequest() {}, onInjectCosmeticFilters() {}, updateEnv() {}, serialize: () => new Uint8Array(1), isBlockingEnabled: () => false, enableBlockingInSession() {} };
  ghostery.ElectronBlocker.fromLists = async () => { calls++; if (offline) throw new Error('offline'); return engine; };
  const adblock = require('../../main/adblock');
  await adblock.init({}, () => {});
  assert.strictEqual(calls, 1);
  for (const [i, s] of [30, 60, 120, 300, 600, 600].entries()) {
    t.mock.timers.tick(s * 1000 - 1);
    await tick();
    assert.strictEqual(calls, i + 1, `${s} san bitməyib`);
    t.mock.timers.tick(1);
    await until(() => calls === i + 2);
    assert.strictEqual(calls, i + 2);
    await tick();
  }
  offline = false;
  t.mock.timers.tick(600e3);
  await until(() => adblock.state().ready);
  assert.strictEqual(adblock.state().ready, true);
  t.mock.timers.tick(3600e3);
  await tick();
  assert.strictEqual(calls, 8, 'alındı — daha cəhd yoxdur');
});
