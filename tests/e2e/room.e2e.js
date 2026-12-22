// Brauzer E2E — v1.2 (Meet layout, yer dəyişmə, kamera keyfiyyəti, qısayollar, şəbəkə bərpası)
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
  const mk = async (name, opts = {}) => {
    const ctx = await b.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: opts.dsf || 1 });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => { console.log(name, 'PAGEERROR', e.message); fails++; });
    p.on('console', (m) => m.type() === 'error' && !/Failed to load resource|WebSocket connection/.test(m.text()) && console.log(name, 'CONSOLE', m.text()));
    if (opts.before) await opts.before(p);
    await p.goto(URL);
    await p.waitForFunction(() => S.hasMicDevice, null, { timeout: 10000 });
    await p.fill('#nameInput', name);
    if (opts.noCam) { await p.click('#pvCam'); await p.waitForFunction(() => !S.camOn); }
    await p.click('#joinBtn');
    return p;
  };
  const waitText = (p, sel, txt, t = 25000) => p.waitForFunction(([s, x]) => document.querySelector(s).textContent.includes(x), [sel, txt], { timeout: t });
  const visible = (p, sel) => p.evaluate((s) => !document.querySelector(s).classList.contains('hidden'), sel);
  const stageIsScreen = (p) => p.waitForFunction(() => { const v = document.querySelector('#stageVideo'); return v.srcObject && v.srcObject === (S.remoteScreen || S.screenStream) && v.videoWidth > 0; }, null, { timeout: 25000 });
  const camParams = (p) => p.evaluate(() => { const s = S.camCall?.peerConnection?.getSenders().find((x) => x.track?.kind === 'video'); const e = s?.getParameters().encodings[0] || {}; return { br: e.maxBitrate, sc: e.scaleResolutionDownBy, fps: e.maxFramerate }; });
  const t = async (name, fn) => { try { await fn(); } catch (e) { ok(false, name + ': ' + e.message.split('\n')[0]); } };

  // 1. Qoşulma + təsdiq
  const A = await mk('Haci');
  await t('A host', async () => { await waitText(A, '#statusText', 'gözlənilir'); ok(true, 'A host olur'); });
  const B = await mk('Stark', { noCam: true });
  await t('təsdiq', async () => {
    await A.waitForSelector('#admit:not(.hidden)', { timeout: 25000 });
    await A.click('#admitYes');
    await waitText(A, '#statusText', 'Stark ilə bağlıdır'); await waitText(B, '#statusText', 'Haci ilə bağlıdır');
    ok(true, 'Təsdiq → bağlantı');
  });
  // 2. Meet layout: heç nə paylaşılmayanda partnyorun kamerası böyük ekranda
  await t('meet', async () => {
    await B.waitForFunction(() => { const v = document.querySelector('#stageVideo'); return v.srcObject === S.remoteCam && v.videoWidth > 0; }, null, { timeout: 25000 });
    ok(!(await visible(B, '#remoteTile')) && await visible(B, '#stageLabel') && (await B.textContent('#stageLabelText')) === 'Haci', 'B: Haci-nin kamerası tam ekranda, ad etiketi ilə (kiçik pəncərə gizli)');
    await A.waitForFunction(() => !document.querySelector('#stageAvatar').classList.contains('hidden'), null, { timeout: 15000 });
    ok((await A.textContent('#stageAvatarInitial')) === 'S' && !(await visible(A, '#placeholder')), 'A: B kamerasızdır → böyük avatar "S"');
    ok(await A.evaluate(() => { const a = document.querySelector('#voiceAudio'); return a.srcObject === S.remoteCam && a.srcObject.getAudioTracks().length > 0 && !a.muted; }), 'Partnyorun səsi ayrıca <audio>-da çalır');
    ok(await A.evaluate(() => document.querySelector('#stageVideo').muted && document.querySelector('#remoteCam').muted), 'Video elementləri səssizdir (səs təkrarlanmır)');
  });
  // 3. Kamera keyfiyyəti
  await t('kamera keyfiyyəti', async () => {
    const st = await A.evaluate(() => realTrack('video').getSettings());
    ok(st.width >= 1280 && st.height >= 720, `Kamera ${st.width}x${st.height}@${Math.round(st.frameRate)} tutulur`);
    await A.waitForFunction(() => S.camCall?.peerConnection?.connectionState === 'connected', null, { timeout: 15000 });
    await A.waitForTimeout(500);
    const p = await camParams(A);
    ok(p.br === 2000000 && p.sc === 1 && p.fps === 30, `Paylaşım yoxkən kamera: ${p.br / 1e6} Mbps, scale ${p.sc}, ${p.fps} fps`);
  });
  // 4. Qısayollar: səs slayderi fokusda olsa da + Numpad
  await t('qısayollar', async () => {
    await B.click('#volBtn'); await B.focus('#volume');
    ok(await B.evaluate(() => document.activeElement.id === 'volume'), 'B-də səs slayderi fokusdadır');
    await B.keyboard.press('Digit3');
    await A.waitForFunction(() => [...document.querySelectorAll('#reactLayer .float')].some((f) => f.textContent.includes('😮')), null, { timeout: 5000 });
    ok(true, 'Slayder fokusda → 3 → 😮 göndərilir (əvvəl işləmirdi)');
    await B.keyboard.press('Escape');
    await B.keyboard.press('Numpad5');
    await A.waitForFunction(() => [...document.querySelectorAll('#reactLayer .float')].some((f) => f.textContent.includes('👏')), null, { timeout: 5000 });
    ok(true, 'Numpad 5 → 👏');
  });
  // 5. Paylaşım: film böyük, kamera kiçik; kamera keyfiyyəti azalır
  await t('paylaşım', async () => {
    await A.click('#shareBtn'); await stageIsScreen(B);
    ok(await visible(B, '#remoteTile') && await B.evaluate(() => document.querySelector('#remoteCam').srcObject === S.remoteCam), 'B: film böyük ekranda, Haci-nin kamerası kiçik pəncərədə');
    ok(await B.evaluate(() => { const a = document.querySelector('#filmAudio'); return a.srcObject === S.remoteScreen && !a.muted; }), 'Film səsi ayrıca <audio>-da');
    ok(await A.evaluate(() => !document.querySelector('#filmAudio').srcObject), 'Paylaşan öz film səsini təkrar eşitmir');
    await A.waitForTimeout(400);
    const p = await camParams(A);
    ok(p.br === 350000 && p.sc === 2, `Film zamanı kamera azaldı: ${p.br / 1000} kbps, scale ${p.sc}`);
  });
  // 6. Yer dəyişmə (pin)
  await t('yer dəyiş', async () => {
    await B.click('#remoteTile');
    await B.waitForFunction(() => document.querySelector('#stageVideo').srcObject === S.remoteCam, null, { timeout: 5000 });
    ok(await B.evaluate(() => document.querySelector('#remoteTile').classList.contains('pinned') && document.querySelector('#remoteCam').srcObject === S.remoteScreen), 'Klik → kamera böyük, film kiçik pəncərədə');
    ok(await B.evaluate(() => document.querySelector('#filmAudio').srcObject === S.remoteScreen), 'Yer dəyişəndə film səsi kəsilmir');
    await A.waitForFunction(() => S.peerPinned, null, { timeout: 5000 });
    await A.waitForTimeout(400);
    const p = await camParams(A);
    ok(p.br === 2000000 && p.sc === 1, 'Partnyor kameranı böyüdəndə Haci yüksək keyfiyyət göndərir');
    await B.screenshot({ path: `${SP}/v12-pinned.png` });
    await B.mouse.move(300, 300); await B.keyboard.press('KeyP');
    await B.waitForFunction(() => document.querySelector('#stageVideo').srcObject === S.remoteScreen, null, { timeout: 5000 });
    await A.waitForFunction(() => !S.peerPinned, null, { timeout: 5000 });
    ok(true, 'P → film yenidən böyük ekranda');
  });
  // 7. Film rejimi (v1.5): kameralar yuxarı zolaqda, film qalan hissəni doldurur
  await t('yuxarı zolaq', async () => {
    const L = await B.evaluate(() => {
      const r = (s) => document.querySelector(s).getBoundingClientRect();
      const th = r('#theater'), v = r('#stageVideo'), rt = r('#remoteTile'), lt = r('#localTile'), dock = r('#dock');
      return { sm: document.querySelector('#room').classList.contains('screen-mode'), th, v, rt, lt, dock };
    });
    ok(L.sm, 'Paylaşımda room.screen-mode aktivdir');
    ok(L.rt.top < L.th.top + 20 && L.rt.bottom <= L.v.top + 2, `Partnyor kamerası yuxarı zolaqda (tile ${Math.round(L.rt.top)}–${Math.round(L.rt.bottom)}, film ${Math.round(L.v.top)}-dən)`);
    ok(Math.abs(L.lt.top - L.rt.top) < 4, 'İki kamera yan-yana (bir sırada)');
    ok(L.v.width >= L.th.width - 2 && L.v.bottom <= L.dock.top + 4, `Film tam enlidir (${Math.round(L.v.width)}/${Math.round(L.th.width)}) və düymələrin üstündə bitir`);
    await B.screenshot({ path: `${SP}/v15-strip-viewer.png` });
  });
  await t('mikrofon ayrılır', async () => {
    const old = await A.evaluate(() => { const x = realTrack('audio'); x.stop(); x.dispatchEvent(new Event('ended')); return x.id; });
    await B.waitForFunction(() => !S.remoteMicOn, null, { timeout: 5000 });
    ok(await A.evaluate(() => !S.hasMicDevice), 'Mikrofon çıxarıldı → düymə və partnyor bunu görür');
    await A.waitForFunction((id) => S.hasMicDevice && realTrack('audio') && realTrack('audio').id !== id && realTrack('audio').readyState === 'live', old, { timeout: 8000 });
    await B.waitForFunction(() => S.remoteMicOn, null, { timeout: 5000 });
    ok(await A.evaluate(() => S.camCall.peerConnection.getSenders().find((s) => s.track?.kind === 'audio').track === realTrack('audio')), 'Başqa mikrofona özü keçir, zəngdə yeni track gedir');
  });
  await t('dayandır', async () => {
    await A.click('#shareBtn');
    await B.waitForFunction(() => document.querySelector('#stageVideo').srcObject === S.remoteCam, null, { timeout: 15000 });
    ok(true, 'Paylaşım dayanır → B-də yenə Haci-nin kamerası tam ekran');
    await A.waitForTimeout(400);
    ok((await camParams(A)).br === 2000000, 'Kamera keyfiyyəti geri qalxır');
  });
  // 8. Host çıxır → qonaq host olur → token
  await t('host çıxır', async () => {
    await A.click('#leaveBtn');
    await waitText(B, '#messages', 'Haci otaqdan çıxdı');
    await waitText(B, '#statusText', 'gözlənilir', 30000);
    ok(await B.evaluate(() => S.role === 'host' && !document.querySelector('#placeholder').classList.contains('hidden')), 'B host olur, placeholder görünür');
    await A.waitForFunction(() => S.hasMicDevice, null, { timeout: 10000 });
    await A.click('#joinBtn');
    await waitText(A, '#statusText', 'Stark ilə bağlıdır', 30000);
    await A.waitForFunction(() => { const a = document.querySelector('#voiceAudio'); return a.srcObject && a.srcObject.getTracks().length === 2; }, null, { timeout: 25000 });
    ok(true, 'A geri qayıdır (token), səs/kamera bərpa olunur');
  });
  // 9. PeerJS serveri asılı qalır → ehtiyat kanal (Nostr) ilə yenə də qoşulur
  await t('kamera açılmamış giriş', async () => {
    const p = await (await b.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
    await p.addInitScript(() => { const o = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices); navigator.mediaDevices.getUserMedia = async (c) => { await new Promise((r) => setTimeout(r, 2500)); return o(c); }; });
    await p.goto(`${APP_URL}/index.html?room=${ROOM}-gec`);
    await p.fill('#nameInput', 'Gec'); await p.click('#joinBtn');
    await p.waitForFunction(() => S.inRoom);
    ok(await p.evaluate(() => !S.hasMicDevice && !document.querySelector('#messages').textContent.includes('Mikrofon tapılmadı')), 'Kamera açılmamış otağa girir, yalançı "mikrofon tapılmadı" yoxdur');
    await p.waitForFunction(() => S.hasMicDevice && realTrack('audio')?.enabled && realTrack('video')?.readyState === 'live', null, { timeout: 8000 });
    ok(await p.evaluate(() => S.localStream.getTracks().length === 2), 'Kamera və mikrofon sonradan yerinə qoyulur');
    await p.context().close();
  });
  await t('server asılı → ehtiyat', async () => {
    const E = await mk('Eldar', { before: (p) => p.routeWebSocket(/peerjs/, () => {}) });
    const t0 = Date.now();
    await waitText(E, '#statusText', 'doludur', 25000);
    ok(Date.now() - t0 < 20000, `PeerJS serveri cavab vermir, amma ehtiyat kanalla ${((Date.now() - t0) / 1000).toFixed(1)} san-də qoşuldu → otaq dolu`);
    ok(await E.evaluate(() => { const s = WPSignal.status(); return !s.server && s.relays > 0; }), 'Status: server ✗, relay-lər ✓');
    await E.context().close();
  });
  // 10. Hər şey asılı qalır (5 GHz problemi) → 10 san sonra özü yenidən cəhd edir
  await t('server watchdog', async () => {
    let hang = true;
    const E = await mk('Eldar', { before: (p) => p.routeWebSocket(/./, (ws) => { if (!hang) ws.connectToServer(); }) });
    const t0 = Date.now();
    await waitText(E, '#statusText', 'Server cavab vermir', 16000);
    ok(Date.now() - t0 < 14000, `Asılı WebSocket ${Math.round((Date.now() - t0) / 1000)} san-də aşkarlandı`);
    await E.waitForFunction(() => / san$/.test(document.querySelector('#statusText').textContent) || S.retryAt === 0, null, { timeout: 5000 });
    ok(true, 'Statusda geri sayım: "' + (await E.textContent('#statusText')) + '"');
    hang = false;
    await E.evaluate(() => window.dispatchEvent(new Event('online')));
    const t1 = Date.now();
    await waitText(E, '#statusText', 'doludur', 20000);
    ok(Date.now() - t1 < 15000, `Şəbəkə dəyişəndə dərhal yenidən qoşuldu (${((Date.now() - t1) / 1000).toFixed(1)} san) → otaq dolu`);
    await E.context().close();
  });
  // 11. Brauzerin "şəbəkə dəyişdi" siqnalı (YouTube oynayanda sürət təxmini dəyişir) sağlam bağlantını qırmamalıdır
  await t('şəbəkə siqnalı sağlam bağlantını qırmır', async () => {
    const ctx = await b.newContext({ viewport: { width: 1100, height: 700 } });
    const H = await ctx.newPage();
    await H.goto(URL.replace(ROOM, ROOM + '-solo'));
    await H.waitForFunction(() => S.hasMicDevice, null, { timeout: 10000 });
    await H.fill('#nameInput', 'Solo');
    await H.click('#joinBtn');
    await waitText(H, '#statusText', 'gözlənilir', 25000);
    const changed = await H.evaluate(async () => {
      const before = S.peer;
      for (let i = 0; i < 3; i++) { navigator.connection?.dispatchEvent(new Event('change')); await new Promise((r) => setTimeout(r, 300)); }
      await new Promise((r) => setTimeout(r, 1500));
      return { same: S.peer === before, open: S.peer?.open, status: document.querySelector('#statusText').textContent, hasConn: !!navigator.connection };
    });
    ok(!changed.hasConn || (changed.same && changed.open && changed.status.includes('gözlənilir')), `"change" hadisəsindən sonra bağlantı yerində qalır (${JSON.stringify(changed)})`);
    await ctx.close();
  });
  await b.close();
  console.log(fails ? `\n${fails} FAIL` : '\nALL PASS');
  process.exit(fails ? 1 : 0);
})();
