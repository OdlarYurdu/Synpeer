const { chromium } = require('playwright');
const { OUT: SP, ROOT, APP_URL, FILM_URL, PROXY, electronNetArgs } = require('../env'); // eslint-disable-line no-unused-vars
const ROOM = 'e2etest-' + Math.random().toString(36).slice(2, 8);
const URL = `${APP_URL}/index.html?room=${ROOM}`;
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
(async () => {
  const b = await chromium.launch({
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
      '--auto-select-desktop-capture-source=Entire screen', '--auto-accept-this-tab-capture', '--autoplay-policy=no-user-gesture-required'],
    proxy: PROXY,
  });
  const pages = [];
  const mk = async (name, opts = {}) => {
    const ctx = await b.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: opts.dsf || 1 });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => { console.log(name, 'PAGEERROR', e.message); fails++; });
    p.on('console', (m) => m.type() === 'error' && console.log(name, 'CONSOLE', m.text()));
    await p.goto(URL);
    await p.waitForFunction(() => S.hasMicDevice, null, { timeout: 10000 });
    await p.fill('#nameInput', name);
    if (opts.noCam) { await p.click('#pvCam'); await p.waitForFunction(() => !S.camOn); }
    if (opts.shot) await p.screenshot({ path: `${SP}/${opts.shot}` });
    await p.click('#joinBtn');
    pages.push(p);
    return p;
  };
  const waitText = (p, sel, txt, t = 25000) => p.waitForFunction(([s, x]) => document.querySelector(s).textContent.includes(x), [sel, txt], { timeout: t });
  const visible = (p, sel) => p.evaluate((s) => !document.querySelector(s).classList.contains('hidden'), sel);
  const stageOk = (p) => p.waitForFunction(() => { const v = document.querySelector('#stageVideo'); return v.srcObject && v.srcObject === S.remoteScreen && v.videoWidth > 0; }, null, { timeout: 25000 });
  const stageEmpty = (p) => p.waitForFunction(() => !S.remoteScreen && !S.screenStream, null, { timeout: 15000 });
  const t = async (name, fn) => { try { await fn(); } catch (e) { ok(false, name + ': ' + e.message.split('\n')[0]); } };

  // 1. Host + təsdiq
  const A = await mk('Haci', { dsf: 2, shot: 'ui-lobby.png' });
  await t('A host olur', async () => {
    await waitText(A, '#statusText', 'gözlənilir');
    ok(await visible(A, '#phCode') && (await A.textContent('#phCodeText')) === ROOM, 'A host, placeholder-da otaq kodu');
  });
  const B = await mk('Stark', { noCam: true });
  await t('təsdiq', async () => {
    await A.waitForSelector('#admit:not(.hidden)', { timeout: 25000 });
    ok((await A.textContent('#admitName')) === 'Stark', 'A-da "Stark qoşulmaq istəyir" pəncərəsi');
    await waitText(B, '#statusText', 'təsdiqi gözlənilir');
    ok(await B.evaluate(() => !S.camCall && !S.admitted), 'Təsdiqə qədər B heç bir media zəngi açmır');
    await A.click('#admitYes');
    await waitText(A, '#statusText', 'Stark ilə bağlıdır'); await waitText(B, '#statusText', 'Haci ilə bağlıdır');
    ok(await B.evaluate(() => /^[a-f0-9]{32}$/.test(localStorage.getItem(`wp-token:${S.room}`))), 'B token aldı və saxladı');
  });
  await t('kamera', async () => {
    await B.waitForFunction(() => { const v = document.querySelector('#stageVideo'); return v.srcObject === S.remoteCam && v.videoWidth > 0; }, null, { timeout: 25000 });
    ok(!(await visible(B, '#stageAvatar')), 'B A-nın kamerasını görür (tam ekran)');
    await A.waitForFunction(() => { const v = document.querySelector('#voiceAudio'); return v.srcObject && v.srcObject.getAudioTracks().length > 0; }, null, { timeout: 25000 });
    ok(await visible(A, '#stageAvatar'), 'A-da B üçün avatar (B kamerasız qoşulub)');
    ok(await B.evaluate(() => S.localStream.getVideoTracks().length === 1 && !realTrack('video')), 'B-nin kamerası həqiqətən sönülü (qara track)');
  });
  // 2. Keyfiyyət göstəricisi
  await t('keyfiyyət', async () => {
    await A.waitForFunction(() => /\d+ ms/.test(document.querySelector('#qualityLabel').textContent), null, { timeout: 15000 });
    const cls = await A.getAttribute('#qualityBars', 'class');
    ok(/q-(good|ok|poor)/.test(cls), `Keyfiyyət göstəricisi: ${await A.textContent('#qualityLabel')} (${cls})`);
    await A.click('#qualityBtn');
    ok((await A.textContent('#qualityList')).includes('Bağlantı'), 'Keyfiyyət detalları açılır');
    await A.click('#stage', { position: { x: 300, y: 300 } });
    ok(!(await visible(A, '#qualityPop')), 'Kənara klik popover-i bağlayır');
  });
  // 3. Çat + oxunmamış
  await t('çat', async () => {
    await A.click('#chatBtn');
    await A.fill('#chatInput', 'Salam <b>test</b>'); await A.press('#chatInput', 'Enter');
    await waitText(B, '#messages', 'Salam <b>test</b>');
    ok(await B.evaluate(() => !document.querySelector('#messages b')), 'Çat A→B, HTML injection yoxdur');
    ok((await B.textContent('#unread')) === '1' && await visible(B, '#unread'), 'B-də oxunmamış nişanı = 1');
    ok((await B.textContent('#toasts')).includes('Salam'), 'B-də toast bildirişi');
    await B.click('#chatBtn');
    ok(!(await visible(B, '#unread')), 'Çatı açanda nişan sıfırlanır');
    await B.fill('#chatInput', 'Hazıram 🍿'); await B.press('#chatInput', 'Enter');
    await waitText(A, '#messages', 'Hazıram 🍿'); ok(true, 'Çat B→A');
    await A.click('#chatClose'); await B.click('#chatClose');
  });
  // 4. Qısayollar + reaksiyalar
  await t('qısayollar', async () => {
    await A.click('#stage', { position: { x: 300, y: 300 } });
    await A.keyboard.press('KeyM');
    ok((await A.getAttribute('#micBtn', 'aria-pressed')) === 'false', 'M → mikrofon söndü');
    await B.waitForFunction(() => !document.querySelector('#remoteMicOff').classList.contains('hidden'), null, { timeout: 5000 });
    ok(true, 'B-də A üçün "mikrofon sönük" nişanı');
    await A.keyboard.press('KeyM');
    ok((await A.getAttribute('#micBtn', 'aria-pressed')) === 'true', 'M → mikrofon yandı');
    await A.keyboard.press('Shift+Slash');
    ok(await visible(A, '#help'), '? → qısayollar pəncərəsi');
    await A.keyboard.press('Escape');
    ok(!(await visible(A, '#help')), 'Esc bağlayır');
    await A.keyboard.press('KeyC');
    ok(await A.evaluate(() => document.querySelector('#room').classList.contains('chat-open')), 'C → çat açılır');
    await A.keyboard.press('Escape'); await A.keyboard.press('KeyC');
    await A.keyboard.press('Digit2');
    await B.waitForFunction(() => [...document.querySelectorAll('#reactLayer .float')].some((f) => f.textContent.includes('❤️') && f.textContent.includes('Haci')), null, { timeout: 5000 });
    ok(true, '2 → ❤️ reaksiyası B-nin ekranında uçur');
    await B.click('#reactBtn'); await B.click('#reactTray button:nth-child(7)');
    await A.waitForFunction(() => [...document.querySelectorAll('#reactLayer .float')].some((f) => f.textContent.includes('🍿')), null, { timeout: 5000 });
    ok(true, 'B tray-dən 🍿 göndərir → A görür');
    const n = await A.evaluate(() => { for (let i = 0; i < 20; i++) sendReaction(0); return reactTimes.length; });
    ok(n <= 6, `Reaksiya spam limiti işləyir (${n} ≤ 6)`);
  });
  // 5. Kamera söndür/yandır
  await t('kamera söndür', async () => {
    await A.click('#camBtn');
    await B.waitForFunction(() => !document.querySelector('#stageAvatar').classList.contains('hidden'), null, { timeout: 10000 });
    ok(await A.evaluate(() => !realTrack('video')), 'A kameranı söndürür → track dayanır, B-də avatar');
    await A.click('#camBtn');
    await B.waitForFunction(() => document.querySelector('#stageAvatar').classList.contains('hidden') && document.querySelector('#stageVideo').videoWidth > 0, null, { timeout: 10000 });
    ok(true, 'A kameranı yandırır → B-də video (replaceTrack)');
  });
  // 6. Ekran paylaşımı
  await t('A paylaşır', async () => {
    await A.click('#shareBtn'); await stageOk(B);
    const info = await B.evaluate(() => { const v = document.querySelector('#stageVideo'); return { w: v.videoWidth, muted: document.querySelector('#filmAudio').srcObject !== S.remoteScreen, diff: v.srcObject !== S.remoteCam }; });
    ok(!info.muted && info.diff, `B A-nın ekranını görür ${info.w}px, səsli, kameradan ayrı`);
    ok(await A.evaluate(() => !document.querySelector('#filmAudio').srcObject), 'A öz paylaşımının səsini təkrar eşitmir');
    const sdp = await B.evaluate(() => ({ l: S.screenIn.peerConnection.localDescription.sdp, r: S.screenIn.peerConnection.remoteDescription.sdp }));
    ok(/stereo=1/.test(sdp.l) && /stereo=1/.test(sdp.r) && /maxaveragebitrate=256000/.test(sdp.r), 'Opus stereo + 256 kbps hər iki SDP-də');
    const br = await A.evaluate(async () => { const pc = S.screenOut.peerConnection; await new Promise(r => setTimeout(r, 1500)); return pc.getSenders().filter(s => s.track && s.track.kind === 'video').map(s => s.getParameters().encodings[0].maxBitrate); });
    ok(br[0] === await A.evaluate(() => Q.ctl.rung.kbps * 1000) && br[0] >= 1e6, 'Ekran bitrate pilləyə uyğundur: ' + br);
    await B.mouse.move(600, 300); await B.waitForTimeout(3600);
    ok(await B.evaluate(() => document.body.classList.contains('idle')), 'Film zamanı idarəetmə 3 san sonra gizlənir');
    await B.mouse.move(640, 650);
    ok(await B.evaluate(() => !document.body.classList.contains('idle')), 'Siçan tərpənəndə geri gəlir');
    await B.screenshot({ path: `${SP}/ui-viewer.png` });
  });
  await t('takeover', async () => {
    await B.click('#shareBtn');
    await A.waitForFunction(() => { const v = document.querySelector('#stageVideo'); return v.srcObject && v.srcObject === S.remoteScreen && v.videoWidth > 0; }, null, { timeout: 25000 });
    ok(await A.evaluate(() => !S.screenStream), 'B paylaşmağa başlayır → A-nınkı dayanır, A B-ni görür');
    await B.waitForFunction(() => !S.screenIn && !S.remoteScreen && document.querySelector('#stageVideo').srcObject === S.screenStream, null, { timeout: 4000 });
    ok(true, 'B-də A-nın son kadrı donub qalmır — öz paylaşımını görür');
  });
  await t('qonaq paylaşarkən qopma', async () => {
    const who = await B.evaluate(() => S.role);
    await B.evaluate(() => S.conn.close());
    await A.waitForFunction(() => !S.remoteScreen, null, { timeout: 15000 });
    await A.waitForFunction(() => S.admitted && S.remoteScreen && document.querySelector('#stageVideo').srcObject === S.remoteScreen && document.querySelector('#stageVideo').videoWidth > 0, null, { timeout: 40000 });
    ok(who === 'guest', `Qonağın (${who}) paylaşımı yenidən qoşulandan sonra davam edir`);
  });
  await t('qopma vaxtı ikisi də paylaşır', async () => {
    // Host (A) film paylaşırkən bağlantı kəsilir, qonaq da paylaşmağa başlayır: qayıdanda host-unku davam etməlidir
    await B.click('#shareBtn'); await A.waitForFunction(() => !S.remoteScreen, null, { timeout: 15000 });
    await A.click('#shareBtn'); await B.waitForFunction(() => S.remoteScreen, null, { timeout: 25000 });
    await A.waitForTimeout(2200);
    await B.evaluate(() => { S.conn.close(); });
    await B.waitForFunction(() => !S.admitted, null, { timeout: 5000 });
    await B.click('#shareBtn'); await B.waitForFunction(() => !!S.screenStream, null, { timeout: 5000 });
    await B.evaluate(() => { S.shareStartedAt -= 5000; });
    await B.waitForFunction(() => S.admitted && S.remoteScreen && !S.screenStream, null, { timeout: 40000 });
    await B.waitForTimeout(2500);
    ok(await A.evaluate(() => !!S.screenStream && !!S.screenOut) && await B.evaluate(() => !!S.remoteScreen && !S.screenStream), 'Yenidən qoşulanda host-un paylaşımı davam edir, ikisi birdən dayanmır');
    await A.click('#shareBtn'); await B.waitForFunction(() => !S.remoteScreen, null, { timeout: 15000 });
    await B.click('#shareBtn'); await A.waitForFunction(() => S.remoteScreen, null, { timeout: 25000 });
  });
  await t('stop', async () => {
    await B.click('#shareBtn'); await stageEmpty(A);
    ok(await A.evaluate(() => !!document.querySelector('#voiceAudio').srcObject && !S.remoteScreen), 'B dayandırır → A-da film yox, zəng qalır');
  });
  // 7. Üçüncü şəxs
  await t('dolu otaq', async () => {
    const C = await mk('Ucuncu');
    await waitText(C, '#statusText', 'Otaq doludur');
    ok(await A.evaluate(() => document.querySelector('#admit').classList.contains('hidden')), 'Üçüncü şəxs "otaq doludur" alır, A-ya sorğu getmir');
    await C.waitForTimeout(1500);
    ok(await A.evaluate(() => S.conn && S.conn.open && S.peerName === 'Stark'), 'A-B bağlantısı pozulmadı');
    await C.context().close();
  });
  // 8. Host çıxır → qonaq host olur → token ilə avtomatik qəbul
  await t('host çıxır', async () => {
    await A.click('#shareBtn'); await stageOk(B);
    await A.click('#leaveBtn');
    await waitText(B, '#messages', 'Haci otaqdan çıxdı');
    await stageEmpty(B);
    ok(true, 'A çıxır → B-də bildiriş, səhnə təmizlənir');
    await waitText(B, '#statusText', 'gözlənilir', 30000);
    ok(await B.evaluate(() => S.role === 'host'), 'B avtomatik host olur');
    await A.waitForSelector('#nameInput');
    await A.waitForFunction(() => S.hasMicDevice, null, { timeout: 10000 });
    await A.click('#joinBtn');
    await waitText(A, '#statusText', 'Stark ilə bağlıdır', 30000);
    await waitText(B, '#statusText', 'Haci ilə bağlıdır', 30000);
    ok(await A.evaluate(() => S.role === 'guest'), 'A geri qayıdır, qonaq kimi');
    ok(await B.evaluate(() => document.querySelector('#admit').classList.contains('hidden')), 'Token tanındı — təkrar təsdiq lazım olmadı');
    await A.waitForFunction(() => { const v = document.querySelector('#voiceAudio'); return v.srcObject && v.srcObject.getTracks().length === 2; }, null, { timeout: 25000 });
    ok(true, 'Kamera/səs zəngi bərpa olunur');
  });
  // 9. Qonaq çıxır → yad biri gəlir → rədd
  await t('rədd', async () => {
    await A.click('#leaveBtn');
    await waitText(B, '#statusText', 'gözlənilir');
    ok(await B.evaluate(() => S.role === 'host' && !S.conn), 'Qonaq çıxır → host gözləyir');
    const D = await mk('Yad');
    await B.waitForSelector('#admit:not(.hidden)', { timeout: 25000 });
    await B.click('#admitNo');
    await waitText(D, '#statusText', 'rədd edildi');
    ok(await D.evaluate(() => S.leaving && !S.peer && !S.camCall), 'Rədd edilən şəxs dayanır, media zəngi yoxdur');
    await waitText(B, '#statusText', 'gözlənilir');
    ok(await B.evaluate(() => !S.conn && !S.camCall), 'Host yenə gözləyir');
  });
  await b.close();
  console.log(fails ? `\n${fails} FAIL` : '\nALL PASS');
  process.exit(fails ? 1 : 0);
})();
