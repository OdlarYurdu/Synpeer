// Brauzer E2E — v1.2 (Meet layout, yer dəyişmə, kamera keyfiyyəti, qısayollar, şəbəkə bərpası)
const { chromium } = require('playwright');
const { OUT: SP, ROOT, APP_URL, FILM_URL, PROXY, electronNetArgs, human } = require('../env'); // eslint-disable-line no-unused-vars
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
    const p = human(await ctx.newPage());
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
  // 7b. Kameralar filmin üstünə daşınır, ölçüsü dəyişir, yeri yadda qalır, düymə ilə qayıdır
  await t('sərbəst kameralar', async () => {
    const box = (s) => B.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, r: r.right, b: r.bottom }; }, s);
    const drag = async (x, y, x2, y2) => { await B.mouse.move(x, y); await B.mouse.down(); await B.mouse.move((x + x2) / 2, (y + y2) / 2, { steps: 4 }); await B.mouse.move(x2, y2, { steps: 4 }); await B.mouse.up(); await B.waitForTimeout(300); };
    const film0 = await box('#stageVideo');
    let c = await box('#remoteTile');
    await drag(c.x + 20, c.y + 40, 200, film0.y + 200);
    c = await box('#remoteTile');
    ok(c.w >= 238 && c.x < 220 && c.y > film0.y && await B.evaluate(() => !S.pinCam), `Partnyorun kamerası filmin üstündədir (${Math.round(c.x)},${Math.round(c.y)} · ${Math.round(c.w)}px), film ilə yer dəyişmir`);
    await B.click('#volBtn');
    const l = await box('#localTile');
    await drag(l.x + 20, l.y + 40, 5000, 5000);
    const c2 = await box('#remoteTile');
    ok(await B.evaluate(() => !anyPopOpen() && canIdle()) && Math.abs(c2.y - c.y) < 2 && Math.abs(c2.x - c.x) < 2, 'Daşıyanda açıq panel bağlanır, zolaq daralanda o biri kamera yerində qalır');
    const [m, dock, film] = [await box('#localTile'), await box('#dock'), await box('#stageVideo')];
    ok(m.b <= dock.y + 1 && m.r <= film.r && m.b > film.b - 20, 'Öz kameram küncə dirənir, düymələrin üstünə düşmür');
    ok(film.h > film0.h + 30, `Yuxarı zolaq boşaldı → film böyüdü (${Math.round(film0.h)} → ${Math.round(film.h)}px)`);
    c = await box('#remoteTile');
    const k = await B.evaluate(() => el.remoteTile.dataset.grip);
    await drag(k.includes('w') ? c.x + 5 : c.r - 5, k.includes('n') ? c.y + 5 : c.b - 5, k.includes('w') ? c.x - 95 : c.r + 95, k.includes('n') ? c.y + 5 : c.b - 5);
    const big = await box('#remoteTile');
    ok(big.w > c.w + 80 && Math.abs(big.w / big.h - 16 / 9) < 0.02 && await B.evaluate(() => !S.pinCam), `Künclə ölçü dəyişir (${Math.round(c.w)} → ${Math.round(big.w)}px)`);
    const m2 = await box('#localTile'); // sağ aşağı küncdədir: tutacaq sol yuxarıda
    await drag(m2.x + 5, m2.y + 5, m2.x - 75, m2.y + 5);
    const big2 = await box('#localTile');
    ok(big2.w > m2.w + 60 && Math.abs(big2.r - m2.r) < 2 && Math.abs(big2.b - m2.b) < 2, `Öz kameramın ölçüsü də dəyişir (${Math.round(m2.w)} → ${Math.round(big2.w)}px), qarşı künc yerindədir`);
    await B.screenshot({ path: `${SP}/v216-free-cams.png` });
    const saved = JSON.parse(await B.evaluate(() => localStorage.getItem('wp-cams')));
    ok(saved.remote && saved.local && await A.evaluate(() => !Cams.pos.remote && !Cams.pos.local), 'Yer yadda saxlanılır, partnyorun ekranına təsir etmir');
    // Film yoxdursa, partnyorun kamerası gizlidir (səhnədədir): öz kameranı daşımaq onun yaddaşdakı yerini pozmamalıdır
    await B.evaluate(() => el.remoteTile.classList.add('hidden'));
    const l3 = await box('#localTile');
    await drag(l3.x + 60, l3.y + 60, l3.x - 100, l3.y - 40);
    const l4 = await box('#localTile');
    await drag(l4.x + 60, l4.y + 60, 5000, 5000);
    await B.evaluate(() => el.remoteTile.classList.remove('hidden'));
    const pos = await B.evaluate(() => JSON.parse(localStorage.getItem('wp-cams')).remote);
    ok(l4.x < l3.x - 80 && ['x', 'y', 'w'].every((k) => Math.abs(pos[k] - saved.remote[k]) < 0.01), `Gizli kameranın yeri yaddaşda qalır (${JSON.stringify(pos)})`);
    await B.setViewportSize({ width: 900, height: 620 }); await B.waitForTimeout(400);
    const [s, f2] = [await box('#localTile'), await box('#stageVideo')];
    ok(s.r <= f2.r + 1 && s.b <= f2.b + 1 && s.r > f2.r - 20, 'Pəncərə kiçiləndə kamera küncdə qalır');
    await B.setViewportSize({ width: 1280, height: 720 }); await B.waitForTimeout(400);
    await B.click('#remoteTile'); await B.waitForTimeout(400);
    ok(await B.evaluate(() => S.pinCam), 'Daşınmış kameraya klik yenə film ilə yer dəyişir');
    await B.keyboard.press('KeyP'); await B.waitForTimeout(300);
    for (const id of ['remoteTile', 'localTile']) { await B.hover('#' + id); await B.click(`#${id} .tile-home`); }
    await B.waitForTimeout(300);
    const [r0, l0, f3] = [await box('#remoteTile'), await box('#localTile'), await box('#stageVideo')];
    ok(Math.abs(r0.y - l0.y) < 4 && r0.b <= f3.y + 2 && Math.abs(f3.h - film0.h) < 2 && await B.evaluate(() => !S.pinCam), 'Düymə kameraları əvvəlki yerinə qaytarır');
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
    const p = human(await (await b.newContext({ viewport: { width: 1280, height: 720 } })).newPage());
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
    const H = human(await ctx.newPage());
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
