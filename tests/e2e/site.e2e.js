// Electron E2E — Birgə izləmə: film saytlarının davranışı bir tətbiqdə, həqiqi <webview> ilə (yeni tab linkləri, tam ekran,
// ev şəbəkəsinə yönləndirmə, ilişən bufer, qısa klip, dəyişən video, ekran paylaşımı)
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { _electron: electron } = require('playwright');
const { OUT, ROOT, FILM_PORT, electronNetArgs, harness, human } = require('../env');
const { ok, t, fail, done } = harness();
const U = (m) => `http://film.test:${FILM_PORT}/cases/?m=${m}`;
const Z = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'synpeer-site-'));
  const app = await electron.launch({
    executablePath: require(ROOT + '/node_modules/electron'), cwd: ROOT,
    args: ['--no-sandbox', `--user-data-dir=${dir}`, '--use-fake-device-for-media-stream', '--auto-select-desktop-capture-source=Synpeer', ...electronNetArgs('localhost;127.0.0.1;film.test'), '--host-resolver-rules=MAP film.test 127.0.0.1', ROOT],
  });
  const win = human(await app.firstWindow());
  win.on('pageerror', (e) => { console.log('PAGEERROR', e.message); fail(); });
  await win.setViewportSize?.({ width: 1000, height: 700 }).catch(() => {});
  await win.waitForSelector('#joinBtn');
  await win.waitForFunction(() => typeof S !== 'undefined' && S.hasMicDevice, null, { timeout: 15000 });
  await win.fill('#nameInput', 'Test'); await win.fill('#roomInput', 'sayt-' + Math.random().toString(36).slice(2, 8)); await win.click('#joinBtn');
  await win.waitForFunction(() => document.querySelector('#statusText').textContent.includes('gözlənilir'), null, { timeout: 25000 });

  // Görünüşün özü: 'url' | 'muted' | səhifədə icra olunan kod
  const view = (code) => app.evaluate(async ({ webContents }, c) => {
    const g = webContents.getAllWebContents().find((w) => w.getType() === 'webview');
    if (!g) return null;
    return c === 'url' ? g.getURL() : c === 'muted' ? g.isAudioMuted() : g.executeJavaScript(c);
  }, code);
  const input = (list) => app.evaluate(({ webContents }, l) => {
    const g = webContents.getAllWebContents().find((w) => w.getType() === 'webview');
    for (const e of l) g.sendInputEvent(e);
  }, list);
  const click = () => input(['mouseDown', 'mouseUp'].map((type) => ({ type, x: 300, y: 200, button: 'left', clickCount: 1 })));
  const until = async (f, ms = 8000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await f().catch(() => false)) return true; await Z(150); } return false; };
  const windows = () => app.evaluate(({ BrowserWindow, webContents }) => [BrowserWindow.getAllWindows().length, webContents.getAllWebContents().filter((w) => w.getType() === 'webview').length].join());
  const open = async (m, ready = 'document.readyState === "complete"') => { await win.evaluate((u) => startWatch(u), U(m)); ok(await until(async () => (await view('url')).endsWith('m=' + m) && view(ready)), `açıldı: ${m}`); };
  const playing = 'document.querySelector("video")?.currentTime > 1';

  await t('qısa klip', async () => {
    await open('short');
    ok(await view('muted'), 'Yeni səhifə əvvəl səssizdir');
    ok(await until(async () => !(await view('muted')), 9000), 'Birgə izlənməyən qısa klip: səs qayıdır');
    ok(await until(async () => (await win.textContent('#fbSync')).includes('Qısa'), 5000), 'Göstərici: qısa video');
  });

  await t('yeni tab', async () => {
    const n = await windows();
    await open('blank'); await click();
    ok(await until(async () => (await view('url')).endsWith('m=film')), 'Yeni tabda açılan film linki həmin pəncərədə açılır');
    ok(await until(() => view(playing), 12000), 'Film oynayır');
    ok(await until(async () => await view('muted') === false, 5000), 'Film səslidir');
    await open('popup'); await click(); await Z(1500);
    ok((await view('url')).endsWith('m=popup') && await windows() === n, 'Başqa saytın pəncərəsi açılmır');
  });

  await t('ev şəbəkəsi', async () => {
    await open('home'); await click();
    ok(await until(() => win.evaluate(() => /ev şəbəkəsi ünvanına keçmək istədi/.test(document.body.textContent))), 'Yönləndirmə dayandırıldı, səbəb yazıldı');
    ok((await view('url')).includes('film.test'), 'Ev şəbəkəsinin ünvanı açılmadı');
  });

  await t('görünüşün ilk səhifəsi', async () => {
    await win.evaluate(() => syncClose());
    await open('home'); await click();
    ok(!await until(async () => !(await view('url')).includes('film.test'), 2500), 'Yeni açılmış görünüşdə də ev şəbəkəsinə yönləndirmə bloklanır');
  });

  await t('tam ekran', async () => {
    await open('full', playing);
    await click();
    ok(await until(() => win.evaluate(() => !!document.fullscreenElement)), 'Saytın tam ekran düyməsi tətbiqi tam ekran edir');
    ok(await view('window.fs') === 'rədd', 'Sayt özü tam ekrana keçmir');
    await Z(900); await click();
    ok(await until(() => win.evaluate(() => !document.fullscreenElement)), 'İkinci klik tam ekrandan çıxarır');
    const under = await win.evaluate(() => { const r = el.stage.getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.tagName; });
    ok(under === 'WEBVIEW', `Siçan kliki saytın özünə düşür, üstünü heç nə örtmür (${under})`);
    await win.evaluate(() => document.querySelector('webview').focus());
    ok(await until(() => win.isVisible('#filmHint')), 'Klaviatura filmdədir → işarə görünür');
    await win.screenshot({ path: `${OUT}/site-hint.png` });
    await input([{ type: 'keyDown', keyCode: 'Escape' }, { type: 'keyUp', keyCode: 'Escape' }]);
    ok(await until(() => win.evaluate(() => document.activeElement?.tagName !== 'WEBVIEW' && el.filmHint.classList.contains('hidden'))), 'Esc klaviaturanı tətbiqə qaytarır');
  });

  await t('video dəyişir', async () => {
    await open('swap', playing);
    await view('swap()');
    ok(await until(() => view('old.paused'), 4000), 'Səhifədən çıxarılan köhnə video susur');
    ok(await until(() => view(playing), 15000), 'Yeni video oynayır');
  });

  await t('ilişmə', async () => {
    await open('stall', playing);
    await view('window.mark = 1');
    const t0 = Date.now();
    ok(await until(async () => (await view('window.mark === undefined')) === true, 45000), `Bufer dolmayanda səhifə özü yenilənir (${Math.round((Date.now() - t0) / 1000)} san)`);
  });

  await t('ekran paylaşımı', async () => {
    await open('film', playing);
    await win.evaluate(async () => { const s = document.createElement('canvas'); s.getContext('2d'); setupShare(s.captureStream(5), 0); }).catch((e) => console.log('INFO', e.message));
    ok(await until(() => win.evaluate(() => !Y.on && !document.querySelector('webview') && !!S.screenStream)), 'Ekran paylaşılanda birgə izləmə bağlanır');
  });

  await app.close().catch(() => {});
  fs.rmSync(dir, { recursive: true, force: true });
  done();
})().catch((e) => { console.log('FAIL', e.message); process.exit(1); });
