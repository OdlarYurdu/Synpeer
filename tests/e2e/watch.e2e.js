// Electron E2E — Birgə izləmə: tətbiqin İKİ tam nüsxəsi, aralarında süni şəbəkə gecikməsi; ekranlardakı kadrların
// həqiqi vaxt fərqi ölçülür (hər ikisi bu kompüterdədir, ona görə ortaq saat dəqiq məlumdur — proqram isə bunu bilmir)
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { _electron: electron } = require('playwright');
const { OUT, ROOT, FILM_PORT, FILM_TLS_PORT, electronNetArgs, harness, human } = require('../env');
const { ok, t, fail, done } = harness();
const ROOM = 'birge-' + Math.random().toString(36).slice(2, 8);
const FILM = `http://film.test:${FILM_PORT}/filmpage/`;
const Z = (ms) => new Promise((r) => setTimeout(r, ms));

const dirs = [];
async function launch(name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'synpeer-watch-'));
  dirs.push(dir);
  const app = await electron.launch({
    executablePath: require(ROOT + '/node_modules/electron'), cwd: ROOT,
    args: ['--no-sandbox', `--user-data-dir=${dir}`, '--use-fake-device-for-media-stream', ...electronNetArgs('localhost;127.0.0.1;film.test;www.youtube.com'),
      `--host-resolver-rules=MAP film.test 127.0.0.1, MAP www.youtube.com:443 127.0.0.1:${FILM_TLS_PORT}`,
      ...(process.env.WP_TEST_SPKI ? [`--ignore-certificate-errors-spki-list=${process.env.WP_TEST_SPKI}`] : []), ROOT],
  });
  const win = human(await app.firstWindow());
  win.on('pageerror', (e) => { console.log(name, 'PAGEERROR', e.message); fail(); });
  win.on('console', (m) => { if (m.type() === 'error') console.log(name, 'CONSOLE', m.text().slice(0, 200)); });
  await win.setViewportSize?.({ width: 1000, height: 700 }).catch(() => {});
  await win.waitForSelector('#joinBtn');
  await win.waitForLoadState('load');
  await win.waitForFunction(() => typeof S !== 'undefined' && S.hasMicDevice, null, { timeout: 15000 });
  // Pleyer çərçivəsində kod (ən böyük videosu olan çərçivə)
  const player = (code) => app.evaluate(async ({ webContents }, code) => {
    const g = webContents.getAllWebContents().find((w) => w.getType() === 'webview');
    if (!g) return null;
    for (const f of g.mainFrame.framesInSubtree) if (await f.executeJavaScript('!!document.querySelector("video")').catch(() => false)) return f.executeJavaScript(code);
    return null;
  }, code);
  const click = () => app.evaluate(({ webContents }) => {
    const g = webContents.getAllWebContents().find((w) => w.getType() === 'webview');
    for (const type of ['mouseDown', 'mouseUp']) g.sendInputEvent({ type, x: 300, y: 200, button: 'left', clickCount: 1 });
  });
  return { name, app, win, player, click };
}
// Eyni vaxtda hər iki pleyerdə: at — filmin vaxtı − dünya vaxtı (ms, pleyerin saatı ilə); fr — ekrana çıxan kadrlarla eyni
// fərq (kadr 33 ms olduğu üçün pilləlidir); slow — videonun tez/yavaş oynadıldığı vaxtın payı
const PROBE = (ms) => `new Promise((res) => { const v = document.querySelector('video'), a = [], c = []; let r = 0; const t0 = performance.now();
  const f = (n, m) => { a.push(m.mediaTime * 1000 - (performance.timeOrigin + m.expectedDisplayTime)); if (performance.now() - t0 < ${ms}) v.requestVideoFrameCallback(f); };
  v.requestVideoFrameCallback(f);
  const iv = setInterval(() => { c.push(v.currentTime * 1000 - (performance.timeOrigin + performance.now())); if (v.playbackRate !== 1) r++; }, 20);
  const med = (x) => (x.length < 5 ? null : x.sort((p, q) => p - q)[x.length >> 1]);
  setTimeout(() => { clearInterval(iv); res({ at: med(c), fr: med(a), slow: r / c.length }); }, ${ms}); })`;
async function gap(A, B, ms = 2000) {
  const [a, b] = await Promise.all([A.player(PROBE(ms)), B.player(PROBE(ms))]);
  const r = { at: a.at - b.at, fr: a.fr === null || b.fr === null ? NaN : a.fr - b.fr, slow: Math.max(a.slow, b.slow) };
  r.text = `${r.at.toFixed(1)} ms (kadrla ${r.fr.toFixed(0)} ms, düzəliş vaxtın ${Math.round(r.slow * 100)}%-i)`;
  r.good = Math.abs(r.at) < 20 && Math.abs(r.fr) < 40; // bir kadrdan az
  return r;
}

(async () => {
  const [A, B] = await Promise.all([launch('A'), launch('B')]);
  const both = (f, arg, ms = 15000) => Promise.all([A, B].map((x) => x.win.waitForFunction(f, arg, { timeout: ms })));
  const running = () => Y.T && SyncLib.running(Y.T) && hostNow() > Y.T.at && Number.isFinite(Y.mine?.e);
  const shown = async (x) => x.win.textContent('#fbSync');

  await t('qoşulma', async () => {
    for (const x of [A, B]) await x.win.evaluate(() => Y.trusted.add('evvelki.example')); // əvvəlki partnyora verilmiş icazə
    await A.win.fill('#nameInput', 'Hacı'); await A.win.fill('#roomInput', ROOM); await A.win.click('#joinBtn');
    await A.win.waitForFunction(() => document.querySelector('#statusText').textContent.includes('gözlənilir'), null, { timeout: 25000 });
    await B.win.fill('#nameInput', 'Stark'); await B.win.fill('#roomInput', ROOM); await B.win.click('#joinBtn');
    await A.win.waitForSelector('#admit:not(.hidden)', { timeout: 30000 }); await A.win.click('#admitYes');
    await both(() => S.admitted && Y.peerOk, null, 30000);
    // Süni şəbəkə: hər istiqamətdə 60–90 ms (ardıcıllıq qorunur)
    for (const x of [A, B]) await x.win.evaluate(() => {
      const c = S.conn, send = c.send.bind(c); let last = 0;
      c.send = (m) => { last = Math.max(last, performance.now() + 60 + Math.random() * 30); setTimeout(() => send(m), last - performance.now()); };
      Y.hostClock.reset();
    });
    ok((await Promise.all([A, B].map((x) => x.win.evaluate(() => Y.trusted.size)))).join() === '0,0', 'Əvvəlki partnyora verilmiş icazə yenisinə keçmir');
    ok(true, 'İki tam proqram qoşuldu, hər ikisi birgə izləməni bacarır');
  });

  // Siçan filmin üstündə tərpənəndə gizlənmiş düymələr qayıdır (hərəkəti tətbiq yox, sayt görür)
  const wake = async (x) => { await x.app.evaluate(({ webContents }) => webContents.getAllWebContents().find((w) => w.getType() === 'webview').sendInputEvent({ type: 'mouseMove', x: 320, y: 220 })); await x.win.waitForFunction(() => !document.body.classList.contains('idle'), null, { timeout: 3000 }); };
  await t('film saytı', async () => {
    await A.win.click('#shareBtn');
    await A.win.click('#filmTab');
    await A.win.click('#watchOpt');
    await A.win.fill('#filmUrl', FILM);
    ok((await A.win.textContent('#filmGo')).includes('birgə'), 'Seçicidə "Aç və birgə izlə"');
    await A.win.screenshot({ path: `${OUT}/watch-picker.png` });
    await A.win.click('#filmGo');
    await A.win.waitForSelector('#watchView webview', { timeout: 8000 });
    await B.win.waitForSelector('#watchAsk:not(.hidden)', { timeout: 15000 });
    ok((await B.win.textContent('#watchAskText')).includes('film.test'), 'Partnyordan yeni sayt üçün icazə istənir');
    await B.win.screenshot({ path: `${OUT}/watch-ask.png` });
    await Z(800);
    ok(await A.player('document.querySelector("video").paused'), 'Partnyor hazır olmayınca film başlamır');
    await B.win.click('#watchYes');
    await both(running);
    await Z(4000);
    const g = await gap(A, B);
    console.log('INFO başlanğıcdan sonra', g.text, '| göstərici:', await shown(A), '/', await shown(B));
    ok(g.good, `İki ekranda eyni an: fərq ${g.text}`);
    await wake(A);
    await Z(500);
    await A.win.screenshot({ path: `${OUT}/watch-a.png` });
  });

  const same = async () => { const [a, b] = await Promise.all([A, B].map((x) => x.player('({ t: document.querySelector("video").currentTime, p: document.querySelector("video").paused })'))); return { a, b, d: Math.abs(a.t - b.t) }; };
  await t('pauza və sarıma', async () => {
    await B.win.evaluate(() => mediaCmd('toggle'));
    await both(() => Y.T && !Y.T.play);
    await Z(700);
    const s = await same();
    ok(s.a.p && s.b.p && s.d < 0.021, `Partnyor dayandırdı → ikisi də eyni kadrda durur (fərq ${(s.d * 1000).toFixed(1)} ms)`);
    await B.win.evaluate(() => mediaCmd('seekTo', 60));
    await Z(300);
    await A.win.evaluate(() => mediaCmd('toggle'));
    await both(running);
    await Z(3500);
    const g = await gap(A, B);
    const pos = (await same()).a.t;
    ok(pos > 60 && pos < 72, `Sarıma hər ikisində: ${pos.toFixed(1)} san`);
    ok(g.good, `Sarıma və davamdan sonra fərq ${g.text}`);
  });

  await t('sürüşmə', async () => {
    await B.player('document.querySelector("video").currentTime += 0.3');
    const list = [];
    for (let i = 0; i < 9; i++) list.push(await gap(A, B, 600));
    console.log('INFO 0.3 san sürüşmə düzəlir:', list.map((x) => x.at.toFixed(0)).join(' → '), 'ms');
    ok(list.at(-1).good, `Sürüşmə film dayanmadan düzəldi: ${list.at(-1).text}`);
  });

  await t('reklam', async () => {
    await B.player('document.querySelector(".html5-video-player").classList.add("ad-showing")');
    await both(() => Y.T?.hold === 'ad', null, 5000);
    await Z(500);
    ok(await A.player('document.querySelector("video").paused'), 'Partnyorda reklam → bu tərəf gözləyir');
    await B.player('document.querySelector(".html5-video-player").classList.remove("ad-showing")');
    await both(running);
    await Z(3000);
    const g = await gap(A, B);
    ok(g.good, `Reklamdan sonra birlikdə davam: fərq ${g.text}`);
  });

  await t('partnyor başqa səhifədə', async () => {
    const film = await B.win.evaluate(() => Y.T.url);
    const address = async (u) => { await B.win.evaluate((u) => { el.fbUrl.value = u; el.fbForm.requestSubmit(); }, u); };
    await address(FILM.replace('filmpage/', 'cases/?m=blank'));
    await A.win.waitForFunction(() => !el.fbSkip.classList.contains('hidden'), null, { timeout: 10000 });
    ok((await shown(A)).includes('başqa səhifədədir') && await A.player('document.querySelector("video").paused'), 'Film gözləyir, səbəbi və "Onsuz davam et" görünür');
    await wake(A); await Z(400);
    await A.win.screenshot({ path: `${OUT}/watch-skip.png` });
    await A.win.click('#fbSkip');
    await A.win.waitForFunction(running, null, { timeout: 5000 });
    await Z(1500);
    ok(!await A.player('document.querySelector("video").paused') && !await A.win.isVisible('#fbSkip'), 'Bu tərəf onsuz davam edir');
    await address(film);
    await both(running, null, 20000);
    await A.win.waitForFunction(() => !Y.skip, null, { timeout: 15000 });
    await Z(3500);
    const g = await gap(A, B);
    ok(g.good, `Partnyor qayıtdı → yenidən birlikdə: fərq ${g.text}`);
  });

  await t('uzun sayt adı', async () => {
    await B.win.evaluate(() => send({ type: 'sy-open', url: `https://${'a'.repeat(60)}.${'b'.repeat(60)}.${'c'.repeat(60)}.example/x`, d: 0, pos: 0 }));
    await A.win.waitForSelector('#watchAsk:not(.hidden)', { timeout: 5000 });
    const fit = await A.win.evaluate(() => { const p = el.watchAskText, c = p.parentElement; return p.scrollWidth <= p.clientWidth + 1 && c.scrollWidth <= c.clientWidth + 1 && p.textContent.includes('c'.repeat(60) + '.example'); });
    await A.win.screenshot({ path: `${OUT}/watch-long.png` });
    ok(fit, 'Uzun sayt adı pəncərəyə bütöv sığır');
    await A.win.click('#watchNo');
    await both(running, null, 10000);
  });

  await t('saytın pleyeri', async () => {
    await A.click();
    await both(() => Y.T && !Y.T.play, null, 6000);
    await Z(1500);
    const s = await same();
    ok(s.a.p && s.b.p && s.d < 0.021, `Saytın pleyerinə klik → ikisi də dayanır (fərq ${(s.d * 1000).toFixed(1)} ms)`);
  });

  await t('ekran şəkli', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'synpeer-pic-'));
    dirs.push(dir);
    await A.app.evaluate(({ app }, d) => app.setPath('pictures', d), dir);
    await A.win.mouse.move(300, 30); await A.win.mouse.move(320, 20);
    const view = await A.win.evaluate(() => ({ w: el.watchView.clientWidth * devicePixelRatio, h: el.watchView.clientHeight * devicePixelRatio }));
    await A.win.click('#shotBtn');
    await A.win.waitForSelector('.toast.shot');
    const text = await A.win.textContent('.toast.shot'), f = fs.existsSync(path.join(dir, 'Synpeer')) ? fs.readdirSync(path.join(dir, 'Synpeer')) : [];
    const b = f.length ? fs.readFileSync(path.join(dir, 'Synpeer', f[0])) : Buffer.alloc(24), w = b.readUInt32BE(16), h = b.readUInt32BE(20);
    ok(f.length === 1 && Math.abs(w - view.w) < 2 && Math.abs(h - view.h) < 2, `Birgə izləmədə yalnız saytın görüntüsü çəkilir: ${w}x${h}, sahə ${view.w}x${view.h} (${text})`);
    if (f.length) fs.copyFileSync(path.join(dir, 'Synpeer', f[0]), `${OUT}/v220-watch-shot.png`);
  });

  await t('səs və kamera', async () => {
    await A.win.evaluate(() => setFilmVol(2));
    ok(await A.win.evaluate(() => el.mbVol.max === '1' && volLevel() === 1), 'Birgə izləmədə səs 100 %-də dayanır');
    await A.win.evaluate(() => setFilmVol(0.4));
    await Z(1500);
    ok(Math.abs(await A.player('document.querySelector("video").volume') - 0.4) < 0.01 && await B.player('document.querySelector("video").volume') === 1, 'Slayder saytın pleyerinə keçir, partnyorda dəyişmir');
    await A.win.evaluate(() => setFilmVol(1));
    const c = await A.win.evaluate(() => { const r = el.remoteTile.getBoundingClientRect(); return { x: r.left + 20, y: r.top + 30 }; });
    await A.win.mouse.move(c.x, c.y); await A.win.mouse.down(); await A.win.mouse.move(400, 250, { steps: 5 }); await A.win.mouse.move(150, 400, { steps: 5 }); await A.win.mouse.up();
    await Z(300);
    const r = await A.win.evaluate(() => { const t = el.remoteTile.getBoundingClientRect(), v = el.watchView.getBoundingClientRect(), e = document.elementFromPoint(t.left + 40, t.top + 40); return { on: el.remoteTile.contains(e) || (e?.id || e?.className || e?.tagName), in: t.top >= v.top && t.bottom <= v.bottom, x: t.left, busy: Cams.busy }; });
    ok(r.on === true && r.in && r.x < 160 && r.busy === null, `Kamera saytın (webview) üstünə daşınır ${JSON.stringify(r)}`);
    await A.win.screenshot({ path: `${OUT}/v216-watch-cam.png` });
    await A.win.evaluate(() => el.remoteTile.querySelector('.tile-home').click());
  });
  await t('youtube', async () => {
    await A.win.evaluate(() => { el.fbUrl.value = 'https://youtu.be/dQw4w9WgXcQ?t=5'; el.fbForm.requestSubmit(); });
    await both(() => /v=dQw4w9WgXcQ$/.test(Y.T?.url || ''), null, 10000);
    ok(await B.win.evaluate(() => el.watchAsk.classList.contains('hidden')), 'YouTube partnyorda soruşmadan açılır');
    await both(running, null, 20000);
    await Z(4000);
    const g = await gap(A, B);
    ok(g.good, `YouTube kimi səhifə: fərq ${g.text}`);
    const r = await A.player('JSON.stringify([innerWidth, document.querySelector("#movie_player").getBoundingClientRect().width])').then(JSON.parse);
    ok(r[0] === r[1], `Pleyer bütün sahəni tutur (${r.join(' / ')})`);
    // Qonaq başqa video açır, sonra panelin "Geri" düyməsini basır
    await B.win.evaluate(() => { el.fbUrl.value = 'https://www.youtube.com/watch?v=aaaaaaaaaaa'; el.fbForm.requestSubmit(); });
    await both(() => /v=aaaaaaaaaaa$/.test(Y.T?.url || '') && /v=aaaaaaaaaaa$/.test(Y.page), null, 10000);
    await both(running, null, 20000);
    await wake(B);
    await B.win.click('#fbBack', { timeout: 5000 });
    await both(() => /v=dQw4w9WgXcQ$/.test(Y.T?.url || ''), null, 10000);
    await both(running, null, 20000);
    ok(true, 'Qonağın "Geri" düyməsi əvvəlki videonu hər ikisində açır');
  });

  await t('bağlama', async () => {
    await wake(B);
    ok(true, 'Siçan filmin üstündə tərpəndi → düymələr göründü');
    await B.win.click('#shareBtn', { timeout: 5000 });
    await A.win.waitForFunction(() => Y.peerOut, null, { timeout: 5000 });
    await A.win.evaluate(() => mediaCmd('seekTo', 20));
    await Z(1500);
    ok(await B.win.evaluate(() => !Y.on && !document.querySelector('webview') && !S.film.open), 'Partnyor çıxdı → görünüş bağlanır');
    ok(await A.win.evaluate(() => Y.on && SyncLib.running(Y.T)), 'Qalan tərəf tək davam edir, çıxan tərəf geri çağırılmır');
    // Partnyor həmin videonu özü yenidən açır → film əvvəldən başlamır, olduğu yerdən birgə davam edir
    await B.win.evaluate(() => startWatch('https://www.youtube.com/watch?v=dQw4w9WgXcQ'));
    await both(running, null, 15000);
    await B.win.waitForFunction(() => Y.T && Y.theirs, null, { timeout: 5000 });
    await Z(2500);
    const g = await gap(A, B), pos = (await same()).b.t;
    ok(pos > 20 && g.good, `Qayıdan partnyor eyni yerdən qoşulur: ${pos.toFixed(1)} san, fərq ${g.text}`);
    // Filmin sonu: hər ikisi dayanır, ▶ əvvəldən başladır
    await A.win.evaluate(() => mediaCmd('seekTo', 118));
    await both(() => Y.T && !Y.T.play && Y.T.pos > 115, null, 12000);
    await B.win.evaluate(() => mediaCmd('toggle'));
    await both(running);
    ok((await same()).a.t < 10, 'Film bitdi → hər ikisi dayandı, ▶ əvvəldən başlatdı');
    await wake(B);
    await B.win.click('#shareBtn', { timeout: 5000 });
    await A.win.waitForFunction(() => Y.peerOut, null, { timeout: 5000 });
    await wake(A);
    await A.win.click('#shareBtn', { timeout: 5000 });
    await A.win.waitForFunction(() => !Y.on && !S.film.open, null, { timeout: 5000 });
    ok(true, 'Birgə izləmə bağlandı');
  });

  await Promise.all([A, B].map((x) => x.app.close().catch(() => {})));
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
  done();
})().catch((e) => { console.log('FAIL', e.message); process.exit(1); });
