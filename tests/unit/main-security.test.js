// Main prosesin təhlükəsizlik sərhədləri: IPC yalnız öz səhifəmizdən, arqumentlər yoxlanılır, naviqasiya/icazələr
// məhduddur, giriş hadisələri təmizlənir, flood limitlənir. Electron saxta modul ilə (brauzersiz).
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { pathToFileURL } = require('url');
const { rec, FakeWin } = require('./electron-stub');

const ROOT = path.resolve(__dirname, '../..');
const security = require(path.join(ROOT, 'main/security'));
const film = require(path.join(ROOT, 'main/film'));
const capture = require(path.join(ROOT, 'main/capture'));
const ipc = require(path.join(ROOT, 'main/ipc'));
const diag = require(path.join(ROOT, 'main/diag'));
const { S } = require(path.join(ROOT, 'main/state'));
const { INDEX_PATH } = require(path.join(ROOT, 'main/paths'));

const APP_URL = pathToFileURL(INDEX_PATH).href;
const appEv = { senderFrame: { url: APP_URL } };
const FOREIGN = [
  { senderFrame: { url: 'https://evil.example/' } },
  { senderFrame: { url: pathToFileURL(path.join(ROOT, 'src', 'other.html')).href } },
  { senderFrame: { url: 'file:///etc/passwd' } },
  { senderFrame: { url: 'data:text/html,<script>1</script>' } },
  { senderFrame: null },
  {},
  null,
];
ipc.registerIpc();
security.guardNavigation();

test('isAppUrl: yalnız öz index.html-imiz', () => {
  assert.ok(security.isAppUrl(APP_URL));
  for (const u of ['https://example.com/', 'file:///etc/passwd', pathToFileURL(path.join(ROOT, 'src', 'js', 'core.js')).href,
    'javascript:alert(1)', 'data:text/html,x', 'chrome://settings', '', 'not a url', null, undefined, 42]) {
    assert.strictEqual(security.isAppUrl(u), false, String(u));
  }
});

test('isWebUrl: Kino yalnız http/https açır', () => {
  assert.ok(security.isWebUrl('https://youtube.com/watch?v=x'));
  assert.ok(security.isWebUrl('http://localhost:8766/'));
  for (const u of ['javascript:alert(1)', 'file:///C:/Windows/win.ini', 'data:text/html,x', 'chrome://gpu', 'devtools://x', 'ftp://x', 'about:blank', '']) {
    assert.strictEqual(security.isWebUrl(u), false, u);
  }
});

test('hər invoke kanalı yad göndəricini rədd edir', async () => {
  const names = Object.keys(rec.handle);
  assert.ok(names.length >= 12, `kanallar: ${names}`);
  for (const n of names) {
    for (const ev of FOREIGN) {
      await assert.rejects(async () => rec.handle[n](ev, 'https://example.com/', true), /forbidden/, `${n} ← ${JSON.stringify(ev)}`);
    }
  }
});

test('send kanalları yad göndəricidən heç nə etmir', () => {
  const before = diag.lines().length;
  for (const ev of FOREIGN) rec.on['diag-log'](ev, 'yad sətir');
  assert.strictEqual(diag.lines().length, before);
  for (const ev of FOREIGN) assert.doesNotThrow(() => rec.on['film-input'](ev, { type: 'mouseDown', x: 0.5, y: 0.5 }));
});

test('film-open: təhlükəli/səhv ünvanlar rədd edilir', async () => {
  for (const u of ['javascript:alert(1)', 'file:///C:/Windows/win.ini', 'data:text/html,<b>x</b>', 'chrome://settings',
    'https://x.example/' + 'a'.repeat(5000), 123, null, { href: 'https://x' }, ['https://x']]) {
    await assert.rejects(async () => rec.handle['film-open'](appEv, u), /bad url/, String(u).slice(0, 40));
  }
});

test('film-media: yalnız məlum əmrlər və sonlu rəqəmlər', async () => {
  for (const a of ['eval', 'loadURL', '', 'get ', 'toString', '__proto__', 5, null]) {
    await assert.rejects(async () => rec.handle['film-media'](appEv, a, 0), /bad action/, String(a));
  }
  for (const v of [NaN, Infinity, -Infinity, '10', {}, [], null, true]) {
    await assert.rejects(async () => rec.handle['film-media'](appEv, 'seek', v), /bad value/, String(v));
  }
  assert.deepStrictEqual(await rec.handle['film-media'](appEv, 'get'), { ok: false }); // Kino açıq deyil
});

test('film-nav və film-adblock: naməlum əmr/növ', async () => {
  for (const a of ['loadURL', 'executeJavaScript', 'openDevTools', '', 7, null, { a: 1 }]) {
    assert.strictEqual(await rec.handle['film-nav'](appEv, a), false, String(a));
  }
  for (const v of ['true', 1, 0, null, undefined, {}]) {
    await assert.rejects(async () => rec.handle['film-adblock'](appEv, v), /bad value/, String(v));
  }
});

test('ekran seçimi: yalnız seçicidə göstərilən mənbə, öz pəncərəmiz gizli', async () => {
  S.win = new FakeWin({});
  const thumb = { isEmpty: () => true };
  rec.sources = [
    { id: 'screen:0:0', name: 'Ekran 1', thumbnail: thumb },
    { id: 'window:own:0', name: 'Synpeer', thumbnail: thumb },
    { id: 'window:9:0', name: 'Notepad', thumbnail: thumb },
  ];
  await assert.rejects(async () => rec.handle['select-source'](appEv, 'screen:0:0'), /unknown source/); // seçici hələ açılmayıb
  const list = await rec.handle['get-sources'](appEv);
  assert.deepStrictEqual(list.map((s) => s.id), ['screen:0:0', 'window:9:0']);
  await assert.rejects(async () => rec.handle['select-source'](appEv, 'window:own:0'), /unknown source/);
  await assert.rejects(async () => rec.handle['select-source'](appEv, 'screen:1:0'), /unknown source/);
  await rec.handle['select-source'](appEv, 'screen:0:0', 'yes'); // audio yalnız true olanda
  S.win = null;
});

test('getDisplayMedia: seçimsiz, vaxtı keçmiş, yad çərçivə və təkrar sorğu boş qalır', async () => {
  let handler;
  capture.setupDisplayMedia({ setDisplayMediaRequestHandler: (fn) => { handler = fn; } });
  const call = (url) => new Promise((resolve) => handler({ frame: { url } }, resolve));
  const left = await call(APP_URL); // əvvəlki testin seçimi (audio: 'yes' → səs yox)
  assert.strictEqual(left.video?.id, 'screen:0:0');
  assert.strictEqual(left.audio, undefined);
  assert.deepStrictEqual(await call(APP_URL), {}); // heç nə seçilməyib
  await rec.handle['get-sources'](appEv);
  await rec.handle['select-source'](appEv, 'screen:0:0');
  assert.deepStrictEqual(await call('https://evil.example/'), {}); // yad çərçivə — və seçim yanır
  assert.deepStrictEqual(await call(APP_URL), {});
  await rec.handle['select-source'](appEv, 'screen:0:0');
  const realNow = Date.now;
  Date.now = () => realNow() + capture.PICK_TTL_MS + 1000;
  try { assert.deepStrictEqual(await call(APP_URL), {}); } finally { Date.now = realNow; } // vaxtı keçib
  await rec.handle['select-source'](appEv, 'screen:0:0');
  const ok = await call(APP_URL);
  assert.strictEqual(ok.video?.id, 'screen:0:0');
  assert.strictEqual(ok.audio, undefined);
  assert.deepStrictEqual(await call(APP_URL), {}); // bir seçim = bir tutma
  await assert.rejects(async () => rec.handle['film-select'](appEv), /no film/);
});

test('tətbiq icazələri: yalnız lazımi icazələr, yalnız öz səhifəmizə', () => {
  let req, check;
  security.setupAppPermissions({ setPermissionRequestHandler: (fn) => { req = fn; }, setPermissionCheckHandler: (fn) => { check = fn; } });
  const ask = (perm, url) => { let r; req({ getURL: () => url }, perm, (v) => { r = v; }, { requestingUrl: url }); return r; };
  assert.strictEqual(ask('media', APP_URL), true);
  assert.strictEqual(ask('display-capture', APP_URL), true);
  for (const p of ['geolocation', 'notifications', 'midi', 'hid', 'serial', 'usb', 'openExternal', 'clipboard-read']) assert.strictEqual(ask(p, APP_URL), false, p);
  assert.strictEqual(ask('media', 'https://evil.example/'), false);
  assert.strictEqual(check(null, 'media'), false);
  assert.strictEqual(check({ getURL: () => 'https://evil.example/' }, 'media'), false);
  assert.strictEqual(check({ getURL: () => APP_URL }, 'media'), true);
});

test('naviqasiya qoruyucusu: tətbiq pəncərəsi kənara getmir, popup-lar bağlanır', () => {
  const fn = rec.appOn['web-contents-created'].at(-1);
  const h = {};
  let openHandler;
  const wc = { on: (ev, f) => { h[ev] = f; }, setWindowOpenHandler: (f) => { openHandler = f; } };
  fn({}, wc);
  const nav = (ev, url) => { let blocked = false; h[ev]({ preventDefault: () => { blocked = true; } }, url); return blocked; };
  for (const ev of ['will-navigate', 'will-redirect']) {
    assert.strictEqual(nav(ev, 'https://evil.example/'), true);
    assert.strictEqual(nav(ev, 'file:///etc/passwd'), true);
    assert.strictEqual(nav(ev, APP_URL), false);
  }
  // Saytın içindən <webview> qoşula bilməz (tətbiq pəncərəsininki main/watch.js-də yoxlanılır — aşağıda)
  const attach = (url) => { let ok = true; wc.getURL = () => url; h['will-attach-webview']({ preventDefault: () => { ok = false; } }); return ok; };
  assert.strictEqual(attach('https://evil.example/'), false);
  assert.strictEqual(attach(APP_URL), true);
  rec.external.length = 0;
  for (const u of ['javascript:alert(1)', 'file:///C:/x.exe', 'ms-settings:privacy', 'https://github.com/']) {
    assert.deepStrictEqual(openHandler({ url: u }), { action: 'deny' });
  }
  assert.deepStrictEqual(rec.external, ['https://github.com/']); // yalnız http(s) xarici brauzerdə
});

test('birgə izləmə: <webview> yalnız istənildiyi an və yalnız bizim ayarlarla qoşulur', async () => {
  const { guardAttach } = require('../../main/watch');
  const h = {};
  guardAttach({ webContents: { on: (ev, f) => { h[ev] = f; } } });
  const attach = (params, prefs = {}) => { let ok = true; h['will-attach-webview']({ preventDefault: () => { ok = false; } }, prefs, params); return ok ? prefs : null; };
  const good = { partition: 'persist:film', src: 'about:blank' };
  assert.strictEqual(attach(good), null); // heç kim istəməyib
  for (const u of ['file:///etc/passwd', 'javascript:alert(1)', 5, null]) await assert.rejects(async () => rec.handle['watch-open'](appEv, u));
  await assert.rejects(async () => rec.handle['watch-open']({ senderFrame: { url: 'https://evil.example/' } }, 'https://a.example/'));
  assert.strictEqual(await rec.handle['watch-open'](appEv, 'https://a.example/'), 'attach');
  assert.strictEqual(attach({ ...good, partition: 'persist:other' }), null);
  assert.strictEqual(attach({ ...good, src: 'https://a.example/' }), null);
  const p = attach(good, { preload: 'file:///evil.js', nodeIntegration: true, contextIsolation: false, sandbox: false, webSecurity: false, enableBlinkFeatures: 'X', webviewTag: true });
  assert.ok(p.sandbox && p.contextIsolation && p.webSecurity && !p.nodeIntegration && !p.webviewTag && !p.enableBlinkFeatures);
  assert.match(p.preload, /film-guard\.js$/);
  // Əmrlər: səhv tipli dəyər rədd edilir
  for (const x of [{}, { v: 1, play: 'x', pos: 0, at: 0, d: 0, vol: 1 }, { v: 1, play: true, pos: NaN, at: 0, d: 0, vol: 1 }]) await assert.rejects(async () => rec.handle['watch-set'](appEv, 'k', x));
});

test('birgə izləmə: görünüş filtrlər yüklənərkən bağlansa, gizli Kino pəncərəsi açılmır', async () => {
  const { EventEmitter } = require('events');
  const { S } = require('../../main/state');
  const adblock = require('../../main/adblock');
  const real = adblock.whenReady, was = S.film, wasView = S.filmView;
  let go;
  adblock.whenReady = () => new Promise((r) => { go = r; });
  const view = { webContents: new EventEmitter(), isDestroyed: () => false, isVisible: () => true, getContentSize: () => [1, 1] };
  S.film = view; S.filmView = true;
  try {
    const p = film.open('https://a.example/film');
    S.film = null; S.filmView = false; // istifadəçi bağladı
    go();
    await p;
    assert.strictEqual(S.film, null);
  } finally { adblock.whenReady = real; S.film = was; S.filmView = wasView; }
});

test('Kino-ya ötürülən giriş hadisələri təmizlənir', () => {
  const t = (ev) => film.toInputEvent(ev, 1600, 900);
  assert.deepStrictEqual(t({ type: 'mouseDown', x: 0.5, y: 0.25, button: 'left', clickCount: 1, modifiers: [] }),
    { type: 'mouseDown', x: 800, y: 225, button: 'left', clickCount: 1, modifiers: [] });
  for (const ev of [null, 'x', 5, {}, { type: 'mouseDown', x: 2, y: 0.5 }, { type: 'mouseDown', x: -0.1, y: 0.5 }, { type: 'mouseDown', x: NaN, y: 0.5 },
    { type: 'mouseDown', x: '0.5', y: 'abc' }, { type: 'gestureTap', x: 0.5, y: 0.5 }, { type: '__proto__' },
    { type: 'keyDown', keyCode: 'a'.repeat(25) }, { type: 'keyDown', keyCode: '\u0000' }, { type: 'keyDown', keyCode: 13 }, { type: 'keyDown' }]) {
    assert.strictEqual(t(ev), null, JSON.stringify(ev));
  }
  const m = t({ type: 'mouseUp', x: 0, y: 1, button: 'evil', clickCount: 99, modifiers: ['shift', 'evil', 'alt', 1, null] });
  assert.strictEqual(m.button, 'left');
  assert.strictEqual(m.clickCount, 3);
  assert.deepStrictEqual(m.modifiers, ['shift', 'alt']);
  const w = t({ type: 'mouseWheel', x: 0.5, y: 0.5, deltaX: 1e9, deltaY: -1e9 });
  assert.strictEqual(w.deltaX, 2000);
  assert.strictEqual(w.deltaY, -2000);
  assert.deepStrictEqual(t({ type: 'keyDown', keyCode: 'Enter', modifiers: 'ctrl' }), { type: 'keyDown', keyCode: 'Enter', modifiers: [] });
});

test('flood: diaqnostika jurnalı saniyədə 30 sətir, uzun sətir kəsilir', () => {
  const before = diag.lines().length;
  for (let i = 0; i < 200; i++) rec.on['diag-log'](appEv, `sətir ${i}`);
  rec.on['diag-log'](appEv, { text: 'obyekt' });
  const added = diag.lines().length - before;
  assert.ok(added <= 30, `əlavə olundu: ${added}`);
  const lim = ipc.rateLimit(3);
  assert.deepStrictEqual([lim(), lim(), lim(), lim()], [true, true, true, false]);
});

test('ölçü tutucusu: ölçü miqyasa görə, icazə birdəfəlik və yalnız tətbiqin öz sorğusuna', () => {
  // 1920×1080 real pikselə çevrilən ölçü; miqyas yoxdursa tutucu lazım deyil
  assert.strictEqual(film.holdSize(1080, 1), null);
  assert.strictEqual(film.holdSize(1080, undefined), null);
  assert.deepStrictEqual(film.holdSize(1080, 2.5), { width: 768, height: 432 });
  assert.deepStrictEqual(film.holdSize(900, 2.5), { width: 640, height: 360 });
  assert.deepStrictEqual(film.holdSize(1080, 1.25), { width: 1536, height: 864 });
  for (const q of [900, 1080]) for (const s of [1.1, 1.25, 1.5, 1.75, 2, 2.25, 2.5, 3, 3.5, 4]) {
    const h = film.holdSize(q, s), real = h.width * s;
    assert.ok(Number.isInteger(h.height) && h.width * 9 === h.height * 16, `${q}@${s} 16:9`);
    assert.ok(real <= (q * 16) / 9 && real > (q * 16) / 9 - 16 * s, `${q}@${s}: ${real}`);
  }
  const { electron } = require('./electron-stub');
  const own = { mediaTypes: ['video'], securityOrigin: 'file:///', requestingUrl: 'https://www.youtube.com/' };
  const displays = (...s) => { electron.screen.getAllDisplays = () => s.map((scaleFactor) => ({ scaleFactor })); };
  // Miqyasları fərqli monitorlar: Kino hansına keçsə də görüntü hədəfdən kiçik çəkilməməlidir
  displays(2.5, 1); assert.strictEqual(film.holdSize(1080), null);
  displays(2.5, 1.5); assert.deepStrictEqual(film.holdSize(1080), { width: 1280, height: 720 });
  displays(); assert.strictEqual(film.holdSize(1080), null);
  displays(2.5);
  const now = Date.now;
  try {
    assert.strictEqual(film.hold({}), null); // Kino açıq deyil
    S.film = new FakeWin({});
    const wc = S.film.webContents;
    wc.getMediaSourceId = () => 'tab-id';
    assert.strictEqual(film.takeHold(wc, 'display-capture', own), false); // soruşulmayıb
    assert.deepStrictEqual(film.hold({}), { id: 'tab-id', width: 640, height: 360 });
    // Sayt, başqa pəncərə, səsli və ya kamera sorğusu — rədd, tətbiqin haqqı qalır
    assert.strictEqual(film.takeHold(wc, 'display-capture', { ...own, securityOrigin: 'https://www.youtube.com/' }), false);
    assert.strictEqual(film.takeHold(wc, 'display-capture', { ...own, mediaTypes: ['audio', 'video'] }), false);
    assert.strictEqual(film.takeHold(wc, 'media', own), false);
    assert.strictEqual(film.takeHold({}, 'display-capture', own), false);
    assert.strictEqual(film.takeHold(wc, 'display-capture', undefined), false);
    assert.strictEqual(film.takeHold(wc, 'display-capture', own), true);
    assert.strictEqual(film.takeHold(wc, 'display-capture', own), false); // birdəfəlik
    film.hold({});
    const t = now();
    Date.now = () => t + 11000;
    assert.strictEqual(film.takeHold(wc, 'display-capture', own), false); // vaxtı keçib
  } finally { Date.now = now; delete electron.screen.getAllDisplays; S.film = null; }
});
