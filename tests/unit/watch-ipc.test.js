// Birgə izləmənin main tərəfi: pleyer çərçivəsindən gələn mesajlar, səs, klik, ev şəbəkəsinə keçid, tam ekran və bərpa
// (Electron saxta modul ilə)
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { pathToFileURL } = require('url');
const { EventEmitter } = require('events');
const { rec, electron } = require('./electron-stub');
const film = require('../../main/film');
const media = require('../../main/media');
const security = require('../../main/security');
const { guardAttach, registerWatchIpc } = require('../../main/watch');
const { S } = require('../../main/state');
const { INDEX_PATH } = require('../../main/paths');

const app = { senderFrame: { url: pathToFileURL(INDEX_PATH).href } };
registerWatchIpc();
if (!rec.appOn['web-contents-created']) security.guardNavigation();
const T = { v: 3, play: true, pos: 10, at: 5, d: 100, vol: 0.5 };
const frame = (id) => ({ processId: 1, routingId: id, sent: [], isDestroyed: () => false, send(c, x) { this.sent.push([c, x]); } });

let open = null;
// Qoşulmuş görünüş: { wc, player, out(kanal) }
async function view(url = 'https://a.example/film') {
  const h = {}, out = [], js = [];
  const wc = Object.assign(new EventEmitter(), {
    muted: null, zoom: 1, setAudioMuted(x) { this.muted = x; }, getURL: () => url, isDestroyed: () => false, close() { this.closed = true; this.emit('destroyed'); }, loadURL: async () => {},
    setUserAgent() {}, getUserAgent: () => '', getZoomFactor: () => 1, setZoomFactor() {}, isLoading: () => false, getTitle: () => '', setWindowOpenHandler(f) { this.openHandler = f; },
    navigationHistory: { canGoBack: () => false, canGoForward: () => false }, insertCSS: async () => {}, setBackgroundThrottling() {}, reloads: 0, reload() { this.reloads++; },
    mainFrame: { framesInSubtree: [], executeJavaScript: async () => null },
  });
  S.win = { isDestroyed: () => false, getBounds: () => ({}), getContentSize: () => [1, 1], webContents: { on: (e, f) => { h[e] = f; }, send: (c, x) => out.push([c, x]), executeJavaScript: async (...a) => { js.push(a); } } };
  guardAttach(S.win);
  await rec.handle['watch-open'](app, url);
  for (const f of rec.appOn['web-contents-created']) f({}, wc);
  h['did-attach-webview']({}, wc);
  open = wc;
  wc.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false }); // yeni səhifə: əvvəlki çərçivə unudulur
  const player = frame(7);
  media.playerFrame = () => S.player;
  S.player = player;
  return { h, wc, player, js, all: out, out: (c) => out.filter((x) => x[0] === c).map((x) => x[1]) };
}
const real = { playerFrame: media.playerFrame, now: Date.now };
test.afterEach(() => { open?.close(); open = null; media.stopMediaPoll(); media.playerFrame = real.playerFrame; Date.now = real.now; S.film = S.win = null; S.filmView = false; delete S.player; });
const ev = (v, f) => ({ sender: v.wc, senderFrame: f });

test('əmr yalnız seçilmiş pleyer çərçivəsinə, süzülmüş halda gedir; səs onunla açılır', async () => {
  const v = await view();
  v.wc.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
  assert.strictEqual(v.wc.muted, true, 'yeni səhifə səssizdir');
  assert.strictEqual(await rec.handle['watch-set'](app, '1:8', T), false, 'başqa çərçivənin açarı');
  assert.strictEqual(v.wc.muted, true);
  assert.strictEqual(await rec.handle['watch-set'](app, '1:7', null), true);
  assert.deepStrictEqual(v.player.sent, [['sync-view', undefined], ['sync-set', null]]);
  assert.strictEqual(v.wc.muted, true, 'xətt hələ gələ bilər');
  assert.strictEqual(await rec.handle['watch-set'](app, '1:7', { ...T, evil: 1 }), true);
  assert.deepStrictEqual(v.player.sent.at(-1), ['sync-set', T]);
  assert.strictEqual(v.wc.muted, false);
  v.wc.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
  await rec.handle['watch-set'](app, '1:7', null, true);
  assert.strictEqual(v.wc.muted, false, 'bu səhifə birgə izlənməyəcək: səs qayıdır');
});
test('vəziyyət və hərəkət yalnız həmin çərçivədən, yalnız tanınan sahələrlə qəbul olunur', async () => {
  const v = await view(), ad = frame(9);
  const s = { v: 3, t: 1, d: 100, rs: 4, ahead: 9, e: 0.01, rate: 1, n: 2, ad: false, busy: true, evil: 'x' };
  rec.on['sync-side'](ev(v, v.player), s);
  assert.strictEqual(v.out('watch-side').length, 0, 'əmr verilməmiş çərçivə');
  await rec.handle['watch-set'](app, '1:7', T);
  rec.on['sync-side'](ev(v, ad), s);
  rec.on['sync-act'](ev(v, ad), { a: 'pause', pos: 1 });
  rec.on['sync-act']({ sender: {}, senderFrame: v.player }, { a: 'pause', pos: 1 });
  for (const a of [null, { a: 'evil', pos: 1 }, { a: 'seek', pos: '5' }, { a: 'seek', pos: NaN }]) rec.on['sync-act'](ev(v, v.player), a);
  assert.strictEqual(v.out('watch-side').length + v.out('watch-act').length, 0, 'reklam çərçivəsi filmi idarə edə bilmir');
  rec.on['sync-side'](ev(v, v.player), s);
  rec.on['sync-act'](ev(v, v.player), { a: 'seek', pos: 5, evil: 1 });
  const { evil, ...clean } = s;
  assert.deepStrictEqual(v.out('watch-side'), [clean]);
  assert.deepStrictEqual(v.out('watch-act'), [{ a: 'seek', pos: 5 }]);
  // Pleyer başqa çərçivəyə keçib: köhnəsi sərbəst buraxılır və artıq dinlənilmir
  S.player = ad;
  await rec.handle['watch-ping'](app).catch(() => {});
  assert.deepStrictEqual(v.player.sent.at(-1), ['sync-set', null]);
  rec.on['sync-act'](ev(v, v.player), { a: 'pause', pos: 1 });
  assert.strictEqual(v.out('watch-act').length, 1);
});
test('saat sorğusu: cavab yalnız soruşulan çərçivədən qəbul olunur, cavabsız qalsa null', async (t) => {
  const v = await view();
  const p = rec.handle['watch-ping'](app);
  const n = v.player.sent.at(-1)[1];
  rec.on['sync-pong'](ev(v, frame(9)), { n, now: 666 });
  rec.on['sync-pong']({ sender: {}, senderFrame: v.player }, { n, now: 666 });
  rec.on['sync-pong'](ev(v, v.player), { n, now: 42 });
  assert.deepStrictEqual(await p, { key: '1:7', now: 42 });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const q = rec.handle['watch-ping'](app);
  t.mock.timers.tick(1001);
  assert.strictEqual(await q, null);
});
test('istənilmiş görünüş 10 saniyədən sonra qoşula bilmir', async () => {
  const v = await view();
  v.wc.close();
  const good = { partition: 'persist:film', src: 'about:blank' };
  const attach = () => { let ok = true; v.h['will-attach-webview']({ preventDefault: () => { ok = false; } }, {}, good); return ok; };
  let now = real.now();
  Date.now = () => now;
  await rec.handle['watch-open'](app, 'https://a.example/');
  assert.ok(attach());
  now += 10001;
  assert.ok(!attach());
});
test('keçid: klikdən sonrakı ilk keçid istifadəçinindir, sonrakı yönləndirmələr saytın', async () => {
  const v = await view();
  let now = real.now() + 60000;
  Date.now = () => now;
  const go = (u) => { v.wc.emit('did-navigate', {}, u); return v.out('watch-nav').at(-1); };
  assert.strictEqual(go('https://a.example/1').user, false);
  v.wc.emit('input-event', {}, { type: 'mouseLeave', x: 5, y: 5 });
  assert.strictEqual(v.out('watch-input').length, 0, 'siçanın çıxması hərəkət deyil');
  v.wc.emit('input-event', {}, { type: 'mouseMove', x: 300, y: 200 });
  assert.strictEqual(v.out('watch-input').length, 1);
  now += 1000;
  v.wc.emit('input-event', {}, { type: 'mouseMove', x: 301, y: 201 });
  assert.strictEqual(v.out('watch-input').length, 1, 'titrəmə düymələri gətirmir');
  v.wc.emit('input-event', {}, { type: 'mouseMove', x: 306, y: 204 });
  assert.strictEqual(v.out('watch-input').length, 2);
  assert.strictEqual(go('https://a.example/2').user, false, 'siçanın tərpənməsi klik deyil');
  v.wc.emit('input-event', {}, { type: 'mouseDown' });
  now += 1000;
  assert.strictEqual(go('https://a.example/3').user, true);
  assert.strictEqual(go('https://a.example/4').user, false, 'bir klik — bir keçid');
  v.wc.emit('input-event', {}, { type: 'rawKeyDown' });
  now += 8001;
  assert.strictEqual(go('https://a.example/5').user, false, 'köhnə klik');
});
test('ictimai sayt ev şəbəkəsinə apara bilməz; istifadəçinin özü açdığı ev saytının daxilində keçid işləyir', async () => {
  const v = await view();
  const go = (e, url, isMainFrame = true) => { let ok = true; v.wc.emit(e, { preventDefault: () => { ok = false; }, isMainFrame }, url); return ok; };
  await new Promise((r) => setImmediate(r));
  for (const e of ['will-redirect', 'will-navigate']) {
    for (const u of ['http://192.168.1.1/', 'http://127.0.0.1:8080/x', 'http://localhost/', 'http://router.lan/', 'http://[::1]/', 'http://router.fritz.box/']) assert.strictEqual(go(e, u), false, `${e} ${u}`);
    assert.ok(go(e, 'https://b.example/'));
    assert.strictEqual(go(e, 'file:///etc/passwd'), false);
  }
  assert.strictEqual(v.out('watch-blocked').length, 12);
  v.wc.emit('did-navigate', {}, 'about:blank'); // görünüşün ilk boş səhifəsi ünvandan sonra da bildirilə bilər
  assert.ok(!go('will-redirect', 'http://192.168.1.1/'));
  v.wc.emit('did-navigate', {}, 'http://192.168.1.5/films');
  assert.ok(go('will-navigate', 'http://192.168.1.5/films/2'));
});
test('yeni tab linki: eyni sayt həmin pəncərədə açılır, başqası yox; popup heç vaxt açılmır', async () => {
  const v = await view();
  const opened = [];
  v.wc.loadURL = (u) => opened.push(u);
  for (const url of ['https://a.example/film/2', 'https://ads.example/x', 'javascript:alert(1)']) assert.deepStrictEqual(v.wc.openHandler({ url }), { action: 'deny' });
  assert.deepStrictEqual(opened, ['https://a.example/film/2']);
});
test('birbaşa görünüşdə sayta tam ekran verilmir, onun düyməsi tətbiqin tam ekranını dəyişir; Esc tətbiqə ötürülür', async () => {
  const v = await view();
  let ask;
  const noop = () => {};
  const ses = electron.session.fromPartition;
  electron.session.fromPartition = () => ({ setUserAgent: noop, webRequest: { onBeforeSendHeaders: noop }, setPermissionRequestHandler: (f) => { ask = f; }, setPermissionCheckHandler: noop, registerPreloadScript: noop, setDisplayMediaRequestHandler: noop, on: noop });
  try { film.setupFilmSession(); } catch {} finally { electron.session.fromPartition = ses; }
  const got = [];
  for (const p of ['fullscreen', 'fullscreen', 'media', 'geolocation']) ask(v.wc, p, (x) => got.push(x), {});
  assert.deepStrictEqual(got, [false, false, false, false]);
  v.wc.mainFrame.framesInSubtree = [v.player];
  v.wc.emit('did-frame-finish-load', {}, true);
  assert.deepStrictEqual(v.player.sent, [['sync-view', undefined]], 'pleyerə bildirilir');
  v.wc.emit('dom-ready', {});
  assert.strictEqual(v.player.sent.length, 2, 'ağır səhifənin tam yüklənməsi gözlənilmir');
  rec.on['sync-full']({ sender: {} });
  assert.deepStrictEqual(v.js, [], 'yad səhifə');
  for (let i = 0; i < 2; i++) rec.on['sync-full']({ sender: v.wc });
  assert.deepStrictEqual(v.js, [['toggleFullscreen()', true]], 'iki sorğu — bir keçid');
  S.filmView = false;
  rec.on['sync-full']({ sender: v.wc });
  ask(v.wc, 'fullscreen', (x) => got.push(x), {});
  assert.strictEqual(got.at(-1), true, 'Kino pəncərəsində adi tam ekran');
  S.filmView = true;
  v.wc.emit('before-input-event', {}, { type: 'keyDown', key: 'a' });
  v.wc.emit('before-input-event', {}, { type: 'keyDown', key: 'Escape' });
  assert.strictEqual(v.out('watch-esc').length, 1);
  let stopped = 0;
  Date.now = () => real.now() + 60000; // əvvəlki keçiddən çox sonra
  v.js.length = 0;
  for (const isAutoRepeat of [false, true]) v.wc.emit('before-input-event', { preventDefault: () => stopped++ }, { type: 'keyDown', key: 'F11', isAutoRepeat });
  assert.deepStrictEqual([v.js, stopped], [[['toggleFullscreen()', true]], 2], 'F11 saytda olanda da tam ekran edir');
});
test('birgə izləmədə bufer 15 saniyə boş qalanda səhifə yenilənir; yeri və oynamanı vaxt xətti bərpa edir', async () => {
  const v = await view();
  let now = 5_000_000;
  Date.now = () => now;
  const st = (o) => ({ ok: true, t: 60, d: 600, paused: false, ended: false, err: false, stalled: false, ad: false, why: '', ...o });
  const run = async (sec, side, s) => { for (let i = 0; i < sec; i++) { now += 1000; media.viewSide(side); await media._healTick(st(s), now); } };
  await run(3, { rs: 4, ad: false });
  await run(30, { rs: 4, ad: false }, { paused: true });
  await run(30, { rs: 1, ad: true }, { paused: true });
  assert.strictEqual(v.wc.reloads, 0, 'pauza və reklam ilişmə deyil');
  await run(14, { rs: 1, ad: false }, { paused: true });
  assert.strictEqual(v.wc.reloads, 0);
  await run(3, { rs: 1, ad: false }, { paused: true });
  assert.strictEqual(v.wc.reloads, 1);
  const cmds = [];
  v.wc.mainFrame.framesInSubtree = [{ detached: false, isDestroyed: () => false, executeJavaScript: async (c) => { cmds.push(/const act = "(\w+)"/.exec(c)?.[1]); return null; } }];
  media.onNavigated(); now += 1000;
  await media._healTick(st({ t: 0 }), now);
  assert.strictEqual(media._heal.resume, null);
  assert.ok(!cmds.includes('play') && !cmds.includes('seekTo'), 'partnyorun pauzası pozulmur');
  assert.strictEqual(v.out('film-heal').at(-1).phase, 'ok');
});
