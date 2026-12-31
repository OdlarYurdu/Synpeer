// Sayt problemləri istifadəçiyə çatır; bərpa başqa səhifəyə tətbiq olunmur, canlı yayım və reklam yalançı "alınmadı" vermir
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('events');
require('./electron-stub');
const film = require('../../main/film');
const media = require('../../main/media');
const { S } = require('../../main/state');

const A = 'https://www.youtube.com/watch?v=aaaaaaaaaaa';
const tick = () => new Promise((r) => setImmediate(r));

function setup(t, url = A) {
  const page = { url, t: 44, d: 120, paused: false, ad: false, actions: [], reloads: 0, hard: 0, heals: [], now: 1_000_000, asks: 0 };
  const frame = {
    detached: false, isDestroyed: () => false,
    executeJavaScript: async (code) => {
      page.asks++;
      const act = /const act = "(\w+)", val = (-?[\d.e+]+)/.exec(code);
      if (act && act[1] !== 'get') page.actions.push(act[1]);
      return { area: 1000, t: page.t, d: page.d, paused: page.paused, ended: false, rs: 4, ad: page.ad };
    },
  };
  const wc = Object.assign(new EventEmitter(), {
    getURL: () => page.url, reload: () => { page.reloads++; }, reloadIgnoringCache: () => { page.hard++; },
    getUserAgent: () => '', setUserAgent() {}, getZoomFactor: () => 1, setZoomFactor() {}, isDestroyed: () => false,
    mainFrame: { framesInSubtree: [frame], executeJavaScript: async () => null },
  });
  page.wc = wc;
  page.frame = frame;
  S.film = { webContents: wc, isDestroyed: () => false };
  S.win = { isDestroyed: () => false, webContents: { send: (c, p) => { if (c === 'film-heal') page.heals.push(p); } } };
  const realNow = Date.now;
  Date.now = () => page.now;
  Object.assign(media._heal, { url: '', t: 0, d: 0, lastT: -1, tries: [], gaveUp: false, resume: null, confirm: null, watchUntil: 0 });
  media.resetFrame();
  t.after(() => { Date.now = realNow; S.film = S.win = null; });
  page.st = () => ({ ok: true, t: page.t, d: page.d, paused: page.paused, ended: false, err: false, stalled: false, ad: page.ad });
  page.step = async (ms = 1000) => { page.now += ms; await media._healTick(page.st(), page.now); };
  page.navigated = () => { page.now += 100; media.onNavigated(); };
  return page;
}

test('başqa videoda saxlanmış saniyə tətbiq olunmur; aralıq səhifədə gözlənilir', async (t) => {
  const p = setup(t);
  await p.step();
  media.smartReload();
  p.url = 'https://consent.youtube.com/m'; p.navigated();
  await media._healTick({ ok: false }, p.now);
  assert.ok(media._heal.resume, 'razılıq səhifəsi — gözlə');
  p.url = 'https://www.youtube.com/watch?v=bbbbbbbbbbb'; p.t = 0; p.navigated();
  await p.step();
  assert.deepStrictEqual(p.actions, []);
  assert.strictEqual(media._heal.resume, null);
});

test('yönləndirmənin əlavə etdiyi parametr, www və https fərqi bərpanı ləğv etmir', async (t) => {
  for (const [from, to] of [[A, `${A}&t=5s`], ['http://site.example/f/1', 'https://www.site.example/f/1?utm=x']]) {
    const p = setup(t, from);
    await p.step();
    media.smartReload();
    p.url = to; p.t = 0; p.navigated();
    await p.step();
    assert.deepStrictEqual(p.actions, ['seekTo', 'play'], to);
  }
});

test('45 san-də hazır olmayan video bir dəfə "fail" deyir; başqa səhifəyə keçibsə susur; reklam vaxtı sayılmır', async (t) => {
  const p = setup(t);
  await p.step();
  media.smartReload(); p.navigated();
  p.heals.length = 0;
  p.ad = true;
  for (let i = 0; i < 60; i++) await p.step();
  assert.deepStrictEqual(p.heals, [], 'reklam gedir');
  p.ad = false;
  for (let i = 0; i < 50; i++) { p.now += 1000; await media._healTick({ ok: false }, p.now); }
  assert.deepStrictEqual(p.heals, [{ phase: 'fail', reason: 'manual' }]);

  await p.step();
  media.smartReload(); p.heals.length = 0;
  p.url = 'https://www.youtube.com/'; p.navigated();
  p.now += 50000; await media._healTick({ ok: false }, p.now);
  assert.deepStrictEqual(p.heals, []);
});

test('canlı yayım (uzunluq yoxdur): geri çəkilmədən bitir', async (t) => {
  const p = setup(t);
  p.d = null;
  await p.step();
  media.smartReload(); p.t = 3; p.navigated();
  await p.step();
  assert.strictEqual(media._heal.resume, null);
  assert.deepStrictEqual(p.actions, ['play']);
});

test('tapılmış canlı yayım çərçivəsi soruşulanda bütün çərçivələr skan olunmur', async (t) => {
  const p = setup(t);
  p.d = null;
  let others = 0;
  p.wc.mainFrame.framesInSubtree = [p.frame, { executeJavaScript: async () => { others++; return null; } }];
  await media.filmMedia('get');
  await media.filmMedia('get');
  await media.filmMedia('get');
  assert.strictEqual(others, 1);
});

test('reklam bloklayıcı dəyişəndə film yerindən davam edir, keşsiz yenilənir', async (t) => {
  const p = setup(t);
  film.setAdblock(true);
  assert.strictEqual(p.hard, 1, 'yer yoxdursa da yenilənir');
  assert.strictEqual(media._heal.resume, null);
  await p.step();
  film.setAdblock(false);
  assert.strictEqual(p.hard, 2);
  assert.strictEqual(media._heal.resume.t, 44);
});

test('yüklənməyən səhifə və çökən sayt xəbər verilir; çökmə eyni bərpa həddinə daxildir', async (t) => {
  const p = setup(t);
  S.film = null; S.filmView = false;
  S.win.getBounds = () => ({}); S.win.getContentSize = () => [800, 450];
  t.mock.timers.enable({ apis: ['setInterval'] });
  p.wc.setMaxListeners = () => {}; p.wc.insertCSS = async () => {};
  film.adopt(p.wc);
  t.after(() => { p.wc.emit('destroyed'); S.filmView = false; });
  p.heals.length = 0;
  p.wc.emit('did-fail-load', {}, -105, 'x', 'https://nope.example/a?q=1', true);
  p.wc.emit('did-fail-load', {}, -3, 'x', A, true);
  p.wc.emit('did-fail-load', {}, -105, 'x', A, false);
  assert.deepStrictEqual(p.heals, [{ phase: 'load-fail', code: -105, host: 'nope.example' }]);

  Object.assign(media._heal, { url: A, t: 44, d: 120, playing: true });
  p.heals.length = 0;
  const crash = async (reason = 'crashed') => { p.wc.emit('render-process-gone', {}, { reason }); await tick(); await tick(); };
  await crash('clean-exit');
  assert.strictEqual(p.reloads, 0);
  for (let i = 0; i < 7; i++) await crash();
  assert.strictEqual(p.reloads, 5);
  assert.deepStrictEqual(p.heals.map((h) => JSON.stringify(h)), [...Array(5).fill('{"phase":"crash"}'), ...Array(2).fill('{"phase":"crash-stop"}')]);
  // Son cəhdin gözləməsi 45 saniyə sonra əlavə "fail" xəbəri vermir
  p.now += 60000; await media._healTick({ ok: false }, p.now);
  assert.strictEqual(p.heals.length, 7);
});

test('yadda saxlanmış yer yoxdursa çökmədən sonra video dayandırılmır', async (t) => {
  const p = setup(t);
  assert.strictEqual(media.healRecover('crash'), true);
  p.navigated(); await p.step();
  assert.deepStrictEqual(p.actions, []);
});
