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
  const pages = [];
  const mk = async (name, opts = {}) => {
    const ctx = await b.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: opts.dsf || 1 });
    const p = human(await ctx.newPage());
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
    await A.mouse.move(500, 300); await A.waitForTimeout(4200); ok(await A.evaluate(() => !document.body.classList.contains('idle')), 'Otaqda tək olanda düymələr gizlənmir');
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
  // Görüşmə (paylaşım yoxdur): siçan harada dayansa da düymələr çəkilir, tərpənəndə qayıdır
  const idle = (p) => p.evaluate(() => document.body.classList.contains('idle'));
  const hides = async (p, ms) => { const t0 = Date.now(); await p.waitForFunction(() => document.body.classList.contains('idle'), null, { timeout: ms }); return Date.now() - t0; };
  const over = async (p, sel, dx = 0) => { const r = await p.locator(sel).boundingBox(); await p.mouse.move(r.x + r.width / 2 + dx, r.y + r.height / 2); };
  await t('görüşmədə gizlənmə', async () => {
    await A.mouse.move(500, 300); await A.mouse.move(520, 320);
    await hides(A, 3600); ok(true, 'Görüşmədə (paylaşım yox) siçan ekranda dayananda düymələr gizlənir');
    await A.waitForTimeout(700);
    ok(await idle(A) && await A.evaluate(() => getComputedStyle(el.dock).opacity === '0' && getComputedStyle(el.theater).cursor === 'none' && getComputedStyle(el.localTile).cursor === 'none'), 'Panel və kursor görünmür, öz-özünə geri qayıtmır');
    await A.mouse.move(521, 321); ok(await idle(A), 'Siçanın 1 piksel titrəməsi düymələri gətirmir');
    await A.mouse.move(560, 360); ok(!(await idle(A)), 'Siçan tərpənəndə düymələr qayıdır');
    for (const [sel, ms, n] of [['#micBtn', 5200, 'düymənin'], ['#roomChip', 5200, 'yuxarı panelin'], ['#localTile', 3600, 'kameranın']]) {
      await over(A, sel); ok(!(await idle(A)), `Siçan ${n} üstünə gəldi: düymələr görünür`);
      await hides(A, ms); await A.waitForTimeout(600); ok(await idle(A), `Siçan ${n} üstündə dayansa da gizlənir və geri sıçramır`);
    }
    await A.mouse.move(500, 300); await A.click('#reactBtn'); await over(A, '#reactTray .tray-row:first-child button:nth-child(3)');
    await A.waitForTimeout(4600); ok(!(await idle(A)) && await visible(A, '#reactTray'), 'Siçan açıq reaksiya panelinin üstündədirsə, panel bağlanmır');
    await A.keyboard.press('Escape');
    await over(A, '#camBtn'); await A.mouse.down(); await A.waitForTimeout(4600); ok(!(await idle(A)), 'Düymə basılı saxlanılırsa gizlənmir'); await A.mouse.move(500, 300); await A.mouse.up();
    await A.click('#chatBtn'); await A.waitForFunction(() => document.activeElement === el.chatInput);
    await A.mouse.move(400, 300); await hides(A, 3600); await A.keyboard.type('danışa-danışa yazıram'); ok(await idle(A), 'Çatda yazanda düymələr geri gəlmir');
    await A.fill('#chatInput', ''); await A.mouse.move(450, 350); await A.click('#chatClose');
    await A.mouse.move(500, 300); await hides(A, 3600); await A.evaluate(() => showModal(el.help)); ok(!(await idle(A)), 'Pəncərə açılanda düymələr görünür');
    await A.waitForTimeout(3000); ok(!(await idle(A)), 'Pəncərə açıq olduqca gizlənmir');
    await A.evaluate(() => hideModal(el.help)); await hides(A, 3600); ok(true, 'Pəncərə bağlanandan sonra siçansız da gizlənir');
    const tile = await A.locator('#localTile').boundingBox(); await A.mouse.move(tile.x + 60, tile.y + 30); await A.mouse.down();
    for (let i = 0; i < 18; i++) { await A.mouse.move(tile.x + 40 - i * 12, tile.y + 40 + i * 6); await A.waitForTimeout(200); }
    ok(!(await idle(A)) && await A.evaluate(() => getComputedStyle(el.localTile).cursor === 'grabbing'), 'Kamera uzun müddət daşınanda düymələr və kursor itmir');
    await A.mouse.up(); await hides(A, 3600); ok(true, 'Kamera buraxılandan sonra gizlənir');
    await A.evaluate(() => { Cams.pos.local = null; camsSave('local'); });
    await A.mouse.move(500, 300); await A.evaluate(() => document.documentElement.dispatchEvent(new MouseEvent('mouseleave')));
    ok(await hides(A, 1500) < 1400, 'Siçan pəncərədən çıxanda dərhal gizlənir');
    await A.click('#chatBtn'); await A.click('#emojiBtn'); await A.mouse.move(400, 300); await A.focus('#chatInput'); await hides(A, 5200);
    ok(await visible(A, '#emojiPop'), 'Gizlənmə çatın emoji panelini bağlamır'); await A.click('#chatClose'); ok(!(await visible(A, '#emojiPop')), 'Çat bağlananda emoji paneli də bağlanır');
    await A.mouse.move(500, 300); await hides(A, 3600); await A.evaluate(() => setStatus('Sınaq: bağlantı zəifdir', 'warn')); ok(!(await idle(A)), 'Bağlantı problemi olanda panel özü görünür');
    await A.evaluate(() => setStatus(`${S.peerName} ilə bağlıdır`, 'ok'));
  });
  await t('ekran şəkli', async () => {
    const shoot = async (p, act) => { const [d] = await Promise.all([p.waitForEvent('download', { timeout: 8000 }), act()]); const b = require('fs').readFileSync(await d.path()); return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), sig: b.toString('latin1', 1, 4), name: d.suggestedFilename() }; };
    const cam = () => B.evaluate(() => [el.stageVideo.videoWidth, el.stageVideo.videoHeight, innerWidth, innerHeight]);
    const c = await cam(); await B.mouse.move(500, 300); const r = await shoot(B, () => B.click('#shotBtn'));
    ok(r.sig === 'PNG' && r.w === c[0] && r.h === c[1], `Düymə partnyorun kamerasını tam ölçüdə çəkir: ${r.w}x${r.h} (pəncərə ${c[2]}x${c[3]})`);
    ok((await B.textContent('.toast.shot')).includes('Şəkil saxlandı'), 'Bildiriş: şəkil saxlandı');
    await B.mouse.move(540, 340); const k = await shoot(B, () => B.keyboard.press('KeyE')); ok(k.w === c[0], 'E düyməsi də çəkir');
    await A.click('#camBtn'); await B.waitForFunction(() => !S.remoteVideoOn, null, { timeout: 8000 });
    let n = 0; const cnt = () => n++; B.on('download', cnt); await B.keyboard.press('KeyE'); await B.waitForTimeout(700);
    ok(n === 0 && (await B.textContent('.toast.shot')).includes('Kamera söndürülüb'), 'Kamera sönükdürsə boş şəkil saxlanmır, səbəb yazılır'); B.off('download', cnt);
    await A.mouse.move(520, 330); await A.click('#camBtn'); await B.waitForFunction(() => S.remoteVideoOn && el.stageVideo.videoWidth > 320, null, { timeout: 15000 });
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
    ok(await B.evaluate(() => document.body.classList.contains('idle')), 'Film zamanı idarəetmə özü gizlənir');
    await B.mouse.move(640, 650);
    ok(await B.evaluate(() => !document.body.classList.contains('idle')), 'Siçan tərpənəndə geri gəlir');
    await B.screenshot({ path: `${SP}/ui-viewer.png` });
    for (const sel of ['#chatBtn', '#remoteTile']) { await over(B, sel); await hides(B, 5200); await B.waitForTimeout(600); ok(await idle(B), `Film gedəndə siçan ${sel} üstündə dayansa da düymələr gizlənir`); }
    await B.mouse.move(600, 300);
    const size = (d) => d.path().then((f) => { const b = require('fs').readFileSync(f); return `${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`; });
    const dim = (id) => B.evaluate((i) => `${el[i].videoWidth}x${el[i].videoHeight}`, id);
    const [d1] = await Promise.all([B.waitForEvent('download'), B.click('#shotBtn')]); ok(await size(d1) === await dim('stageVideo'), 'Film gedəndə düymə filmi çəkir: ' + await dim('stageVideo'));
    await B.hover('#remoteTile'); const [d2] = await Promise.all([B.waitForEvent('download'), B.click('#tileShot')]);
    ok(await size(d2) === await dim('remoteCam') && !(await B.evaluate(() => S.pinCam)), 'Kiçik pəncərədəki düymə kameranı çəkir, yerlər dəyişmir: ' + await dim('remoteCam'));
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
