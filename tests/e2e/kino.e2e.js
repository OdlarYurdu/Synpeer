// Electron E2E — Kino brauzeri (gizli pəncərə, tab capture, səs, siçan/klaviatura ötürmə, arxa fonda dayanmama)
const fs = require('fs'), os = require('os'), path = require('path');
const { _electron: electron, chromium } = require('playwright');
const { OUT: SP, ROOT, APP_URL, FILM_URL, PROXY, electronNetArgs, human } = require('../env'); // eslint-disable-line no-unused-vars
const ROOM = 'kinotest-' + Math.random().toString(36).slice(2, 8);
const FILM = FILM_URL + '/';
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const BASE = ['qoşulma', 'seçici', 'izləyici'];
const t = async (name, fn) => { if (process.env.ONLY && !BASE.includes(name) && !process.env.ONLY.split(',').includes(name)) return; try { await fn(); } catch (e) { ok(false, name + ': ' + e.message.split('\n')[0]); } };
(async () => {
  const app = await electron.launch({
    executablePath: require(ROOT + '/node_modules/electron'),
    args: ['--no-sandbox', '--use-fake-device-for-media-stream', ...electronNetArgs('localhost;127.0.0.1;kino.example.com;www.youtube.com;accounts.google.com'),
      // YouTube və Google ünvanları lokal test saytına yönəlir — real saytlara heç nə getmir
      '--host-resolver-rules=MAP kino.example.com 127.0.0.1, MAP www.youtube.com 127.0.0.1, MAP accounts.google.com 127.0.0.1',
      ...(process.env.WP_TEST_SPKI ? [`--ignore-certificate-errors-spki-list=${process.env.WP_TEST_SPKI}`] : []), ROOT],
    cwd: ROOT,
  });
  const filmLog = () => app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().startsWith('http'));
    return w ? w.webContents.executeJavaScript('JSON.stringify({...window.__log, hidden: document.hidden, vs: document.visibilityState, scrollY, q: document.getElementById("q").value, active: document.activeElement && document.activeElement.id, qrect: JSON.stringify(document.getElementById("q").getBoundingClientRect())})').then(JSON.parse) : null;
  });
  const filmEval = (code) => app.evaluate(({ BrowserWindow }, code) => {
    const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().startsWith('http'));
    return w ? w.webContents.executeJavaScript(code) : null;
  }, code);
  const win = human(await app.firstWindow());
  win.on('console', (m) => { if (m.type() === 'error') console.log('ELECTRON CONSOLE', m.text()); });
  win.on('pageerror', (e) => { console.log('ELECTRON PAGEERROR', e.message); fails++; });
  await win.setViewportSize?.({ width: 1280, height: 800 }).catch(() => {});
  await win.waitForSelector('#joinBtn');
  await win.waitForFunction(() => typeof S !== 'undefined' && S.hasMicDevice, null, { timeout: 10000 });

  const b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'], proxy: PROXY });
  const V = human(await (await b.newContext({ viewport: { width: 1280, height: 720 } })).newPage());
  V.on('pageerror', (e) => { console.log('VIEWER PAGEERROR', e.message); fails++; });

  await t('qoşulma', async () => {
    await win.fill('#nameInput', 'Hacı'); await win.fill('#roomInput', ROOM); await win.click('#joinBtn');
    await win.waitForFunction(() => document.querySelector('#statusText').textContent.includes('gözlənilir'), null, { timeout: 25000 });
    await V.goto(`${APP_URL}/index.html?room=${ROOM}`); await V.waitForFunction(() => S.hasMicDevice);
    await V.fill('#nameInput', 'Stark'); await V.click('#joinBtn');
    await win.waitForSelector('#admit:not(.hidden)', { timeout: 30000 }); await win.click('#admitYes');
    await win.waitForFunction(() => S.admitted && S.remoteCam, null, { timeout: 30000 });
    ok(true, 'Electron ↔ brauzer qoşuldu');
  });

  // Tam ekranda "Ekranı paylaş": seçici həqiqətən görünməlidir (siçan ona çatır), təsdiq/kömək/diaqnostika da
  await t('tam ekran', async () => {
    await win.click('#fsBtn');
    await win.waitForFunction(() => !!document.fullscreenElement, null, { timeout: 10000 });
    await win.waitForTimeout(500);
    const onTop = (id) => win.evaluate((id) => { const r = document.querySelector(`#${id} .modal-card`).getBoundingClientRect(); const e = document.elementFromPoint(r.left + r.width / 2, r.top + 12); return !!e && !!e.closest('#' + id); }, id);
    await win.click('#shareBtn');
    await win.waitForSelector('#picker:not(.hidden)');
    ok(await onTop('picker'), 'Tam ekranda "Ekranı paylaş" → seçici görünür və kliklənir');
    await win.click('#pickerClose');
    for (const id of ['admit', 'help', 'diagPanel', 'diagConsent']) {
      await win.evaluate((id) => document.getElementById(id).classList.remove('hidden'), id);
      ok(await onTop(id), `Tam ekranda #${id} görünür`);
      await win.evaluate((id) => document.getElementById(id).classList.add('hidden'), id);
    }
    await win.click('#fsBtn');
    await win.waitForFunction(() => !document.fullscreenElement, null, { timeout: 10000 });
    ok(true, 'Tam ekrandan çıxır');
  });
  await t('sürət testi', async () => {
    await win.evaluate(() => openDiag());
    await win.click('#diagTest');
    await win.waitForFunction(() => T1.last && !document.querySelector('#diagTest').disabled, null, { timeout: 60000 });
    const r = await win.evaluate(() => T1.last.runs);
    for (const x of r) console.log('INFO sürət testi', JSON.stringify(x));
    ok(r.length === 3 && r.every((x) => !x.error && x.fps > 0 && x.encMs > 0 && x.enc), 'Sürət testi: 3 ölçmə, kodlayıcı və vaxtı ilə');
    ok((await win.textContent('#diagBody')).includes('1080p 30 fps'), 'Nəticə paneldə görünür');
    await win.click('#diagClose');
  });

  await t('seçici', async () => {
    await win.click('#shareBtn');
    await win.waitForSelector('#picker:not(.hidden)');
    ok(await win.evaluate(() => !document.querySelector('#filmPanel').classList.contains('hidden') && document.querySelector('#filmTab').classList.contains('active')), 'Seçici "Kino brauzeri" tabı ilə açılır (default)');
    await win.screenshot({ path: `${SP}/v12-picker-kino.png` });
    await win.fill('#filmUrl', FILM);
    await win.click('#filmForm button[type=submit]');
    await win.waitForFunction(() => S.filmShare && S.screenStream && document.querySelector('#stageVideo').videoWidth > 0, null, { timeout: 20000 });
    ok(await win.evaluate(() => document.querySelector('#picker').classList.contains('hidden')), 'Kino açıldı, seçici bağlandı');
    const st = await win.evaluate(() => S.film);
    ok(st.open && !st.visible && st.title === 'Test Film', 'Kino pəncərəsi gizli işləyir, sayt yükləndi');
    ok(await win.evaluate(() => !document.querySelector('#filmBar').classList.contains('hidden') && document.querySelector('#fbUrl').value.startsWith('http://127.0.0.1:8766')), 'Səhnədə ünvan paneli');
  });

  await t('izləyici', async () => {
    await V.waitForFunction(() => { const v = document.querySelector('#stageVideo'); return v.srcObject === S.remoteScreen && v.videoWidth > 0; }, null, { timeout: 25000 });
    const dim = await V.evaluate(() => { const v = document.querySelector('#stageVideo'); return `${v.videoWidth}x${v.videoHeight}`; });
    ok(true, 'Partnyor filmi görür: ' + dim);
    const sdpOk = await win.evaluate(() => /x-google-start-bitrate=2500/.test(S.screenOut.peerConnection.localDescription.sdp) && /x-google-start-bitrate=2500/.test(S.screenOut.peerConnection.remoteDescription.sdp));
    console.log('INFO capture', JSON.stringify(await win.evaluate(() => { const t = S.screenStream.getVideoTracks()[0].getSettings(); return { w: t.width, h: t.height, fps: t.frameRate }; })));
    ok(sdpOk, 'Ekran zəngi SDP-də başlanğıc bitrate 2.5 Mbps (hər iki tərəf)');
    let st, out;
    for (const sec of [3, 8, 15]) {
      if (sec === 15 && out && out.h >= 720) break; // yüklü CI maşını üçün bir əlavə şans
      await V.waitForTimeout(sec === 3 ? 3000 : sec === 8 ? 5000 : 7000);
      st = await V.evaluate(async () => { const v = document.querySelector('#stageVideo'); return v.videoWidth + 'x' + v.videoHeight; });
      out = await win.evaluate(async () => { const r = await S.screenOut.peerConnection.getStats(); let o, c; r.forEach((x) => { if (x.type === 'outbound-rtp' && x.kind === 'video') o = x; if (x.type === 'candidate-pair' && x.nominated) c = x; }); return o && { w: o.frameWidth, h: o.frameHeight, fps: o.framesPerSecond, lim: o.qualityLimitationReason, durs: o.qualityLimitationDurations, enc: o.encoderImplementation, codec: r.get(o.codecId)?.mimeType, dp: S.screenOut.peerConnection.getSenders().find((x) => x.track?.kind === 'video')?.getParameters().degradationPreference, bwe: c && Math.round((c.availableOutgoingBitrate || 0) / 1000) }; });
      console.log(`INFO ${sec} san sonra:`, st, JSON.stringify(out));
    }
    ok(await win.evaluate(() => Q.pc === S.screenOut.peerConnection && S.screenOut.peerConnection.getSenders().find((x) => x.track?.kind === 'video').getParameters().encodings[0].maxBitrate === Q.rate.kbps * 1000 && Q.rate.kbps >= Q.ctl.rung.kbps), 'Keyfiyyət tənzimləyicisi işləyir: ' + JSON.stringify(await win.evaluate(() => DM.last.media.quality)));
    await win.waitForFunction(() => Q.rx && Date.now() - Q.rxAt < 5000, null, { timeout: 8000 });
    ok(true, 'Partnyor aldığı/açdığı fps-i bildirir: ' + JSON.stringify(await win.evaluate(() => Q.rx)));
    ok(out && out.h >= 720, `Film keyfiyyəti tez qalxır: ${st} (≤15 san)`);
    const peak = await V.evaluate(async () => {
      const ac = new AudioContext(); const an = ac.createAnalyser();
      ac.createMediaStreamSource(new MediaStream(S.remoteScreen.getAudioTracks())).connect(an);
      let m = 0; const buf = new Uint8Array(512);
      for (let i = 0; i < 20; i++) { await new Promise((r) => setTimeout(r, 100)); an.getByteTimeDomainData(buf); for (const x of buf) m = Math.max(m, Math.abs(x - 128)); }
      return m;
    });
    ok(peak > 2, `Partnyor filmin səsini alır (pik ${peak}) — sistem səsi yox, yalnız sayt`);
  });

  // Səs: hərə yalnız özündə dəyişir. Kartdan çıxan səs burada ölçülmür — gücləndiricidən keçən siqnal ölçülür
  await t('film səsi', async () => {
    const level = (page) => page.evaluate(async () => {
      const an = AC.createAnalyser(), buf = new Float32Array(2048);
      Vol.nodes[Vol.loud ? 3 : 1].connect(an);
      let m = 0;
      for (let i = 0; i < 8; i++) { await new Promise((r) => setTimeout(r, 60)); an.getFloatTimeDomainData(buf); for (const x of buf) m = Math.max(m, Math.abs(x)); }
      return { m, el: el.filmAudio.volume };
    });
    ok(await win.evaluate(() => el.filmAudio.srcObject === S.screenStream && !document.querySelector('#mbVolBox').classList.contains('hidden')), 'Paylaşan film səsini tətbiqdən eşidir, slayderi var');
    const one = await level(win);
    await win.evaluate(() => { el.mbVol.value = '0.5'; el.mbVol.dispatchEvent(new Event('input')); });
    const half = await level(win);
    await win.evaluate(() => setFilmVol(2));
    const two = await level(win);
    ok(one.m > 0.1 && Math.abs(half.m / one.m - 0.5) < 0.05 && Math.abs(two.m / one.m - 2) < 0.15 && one.el === 0, `Paylaşan: 50% / 100% / 200% = ${[half, one, two].map((x) => x.m.toFixed(2)).join(' / ')}`);
    await win.evaluate(() => setFilmVol(1));
    ok(await V.evaluate(() => el.filmAudio.volume === 1 && !el.filmAudio.muted && !Vol.stream), 'Partnyorun səsi dəyişmir');
    await V.evaluate(() => setFilmVol(2));
    const v2 = await level(V);
    ok(v2.m > one.m * 1.6 && v2.el === 0, `İzləyən 200%: ${v2.m.toFixed(2)}`);
    await V.evaluate(() => setFilmVol(0.95));
    await V.keyboard.press('ArrowUp');
    ok(await V.evaluate(() => el.filmAudio.volume === 1 && !Vol.stream && document.querySelector('#osd').textContent === '🔊 100%'), 'İzləyən: ↑ səsi artırır, ≤100% adi yolla çalınır');
    await V.evaluate(() => toggleFilmMute());
    ok(await V.evaluate(() => el.filmAudio.volume === 0 && document.querySelector('#mbMute use').getAttribute('href') === '#i-volume-x'), 'Səssiz düyməsi');
    await V.keyboard.press('ArrowUp');
    ok(await V.evaluate(() => el.filmAudio.volume === 1), '↑ səsi əvvəlki səviyyəyə qaytarır');
  });
  await t('reklam', async () => {
    await win.waitForFunction(() => S.film.adblock && S.film.adblock.ready, null, { timeout: 60000 });
    // IP ünvanında kosmetik filtrlər tətbiq olunmur (real saytlar domendir) — test domeni
    await win.evaluate(() => window.desktop.film.open('http://kino.example.com:8766/'));
    await win.waitForFunction(() => S.film.url.startsWith('http://kino.example.com') && !S.film.loading, null, { timeout: 15000 });
    await win.waitForFunction(() => S.film.adblock.blocked > 0, null, { timeout: 15000 }).catch(() => {});
    let st = await win.evaluate(() => S.film.adblock);
    ok(st.enabled && st.ready && st.blocked > 0, `Reklam bloklayıcı işləyir: ${st.blocked} sorğu bloklandı (googlesyndication)`);
    await win.waitForTimeout(800);
    let ad = await filmEval("getComputedStyle(document.getElementById('ad_banner')).display");
    if (ad !== 'none' && 0) console.log('DEBUG adblock', JSON.stringify(await app.evaluate(({ session }) => session.fromPartition('persist:film').getPreloadScripts().map((p) => [p.type, p.filePath]))), JSON.stringify(await win.evaluate(() => ({ ab: S.film.adblock, cnt: document.querySelector('#fbShieldCount').className, txt: document.querySelector('#fbShieldCount').textContent, sh: document.querySelector('#fbShield').className, bar: document.querySelector('#filmBar').className, idle: document.body.className }))));
    ok(ad === 'none', `Səhifədəki reklam bloku gizlənir (#ad_banner display=${ad})`);
    ok(await win.evaluate(() => !document.querySelector('#fbShieldCount').classList.contains('hidden') && !document.querySelector('#fbShield').classList.contains('off')), 'Paneldə 🛡️ və bloklanan sayı görünür');
    await win.mouse.move(300, 300); await win.mouse.move(310, 305);
    await win.click('#fbShield');
    await win.waitForFunction(() => S.film.adblock.enabled === false && !S.film.loading, null, { timeout: 10000 });
    await win.waitForTimeout(1200);
    ad = await filmEval("getComputedStyle(document.getElementById('ad_banner')).display");
    st = await win.evaluate(() => S.film.adblock);
    ok(ad !== 'none' && st.blocked === 0, `Söndürüləndə reklam görünür, heç nə bloklanmır (display=${ad}, blocked=${st.blocked})`);
    await win.mouse.move(300, 300); await win.mouse.move(310, 305);
    await win.click('#fbShield');
    await win.waitForFunction(() => S.film.adblock.enabled === true && S.film.adblock.blocked > 0, null, { timeout: 15000 });
    ok(true, 'Yenidən açıldı');
    const cached = await app.evaluate(({ app }) => process.getBuiltinModule('fs').existsSync(app.getPath('userData') + '/adblock-engine-v2.bin'));
    ok(cached, 'Filtrlər diskdə yadda saxlanılır (növbəti açılış dərhal)');
    await win.evaluate((u) => window.desktop.film.open(u), FILM);
    await win.waitForFunction(() => S.film.url.startsWith('http://127.0.0.1:8766') && !S.film.loading, null, { timeout: 15000 });
    await win.waitForTimeout(800);
  });

  await t('siçan', async () => {
    const r = await win.evaluate(() => { const v = document.querySelector('#stageVideo'); const b = v.getBoundingClientRect(); const k = Math.min(b.width / v.videoWidth, b.height / v.videoHeight); const w = v.videoWidth * k, h = v.videoHeight * k; return { x: b.left + (b.width - w) / 2, y: b.top + (b.height - h) / 2, w, h }; });
    await win.mouse.click(r.x + r.w * 0.5, r.y + r.h * 0.75);
    await win.waitForTimeout(500);
    let log = await filmLog();
    const c = log.clicks.at(-1);
    ok(c && Math.abs(c[0] - 800) < 12 && Math.abs(c[1] - 675) < 12, `Səhnəyə klik filmə çatır: (${c && c.join(',')}) ≈ (800,675)`);
    ok(await win.evaluate(() => S.filmKeys && !document.querySelector('#filmHint').classList.contains('hidden')), 'Klaviatura filmə keçdi (işarə görünür)');
    const lay = await win.evaluate(() => { const v = document.querySelector('#stageVideo').getBoundingClientRect(); const fb = document.querySelector('#filmBar').getBoundingClientRect(); const d = document.querySelector('.dock').getBoundingClientRect(); return { top: v.top, bottom: v.bottom, fbB: fb.bottom, dT: d.top, fb: [fb.top, fb.width, fb.height].map(Math.round), kids: [...document.querySelector('#filmBar').children].map((c) => c.id + ':' + Math.round(c.getBoundingClientRect().top) + '/' + Math.round(c.getBoundingClientRect().height)).join(' ') }; });
    ok(lay.top >= lay.fbB && lay.bottom <= lay.dT, `Film panellərin altında qalmır (video ${Math.round(lay.top)}–${Math.round(lay.bottom)}, panel ≤${Math.round(lay.fbB)}, dock ≥${Math.round(lay.dT)})`); if (lay.fbB > lay.top) console.log('DEBUG fb', JSON.stringify(lay));
    await win.keyboard.press('Space'); await win.keyboard.press('ArrowRight');
    await win.waitForTimeout(400);
    log = await filmLog();
    ok(log.keys.includes(' ') && log.keys.includes('ArrowRight'), 'Space və → filmə gedir: ' + JSON.stringify(log.keys.slice(-2)));
    ok(await win.evaluate(() => !S.pinCam && document.querySelector('#cams').className === 'cams'), 'Qısayollar filmə getdi, tətbiqdə heç nə dəyişmədi');
    // Axtarış qutusuna yazmaq
    await win.mouse.click(r.x + r.w * 0.03, r.y + r.h * 0.025);
    await win.keyboard.type('film ad');
    // Azərbaycan hərfi (AZ klaviaturada ayrıca düymədir; Playwright US düzümündə onu keydown kimi göndərə bilmir)
    await win.evaluate(() => { for (const t of ['keydown', 'keyup']) document.dispatchEvent(new KeyboardEvent(t, { key: 'ı', code: 'KeyI', bubbles: true })); });
    await win.waitForTimeout(400);
    log = await filmLog();
    ok(log.q === 'film adı', `Saytın axtarış qutusuna yazmaq olur: "${log.q}"`);
    if (log.q !== 'film adı') console.log('DEBUG', JSON.stringify({ clicks: log.clicks.slice(-2), keys: log.keys.slice(-9), active: log.active, qrect: log.qrect, r }));
    await win.mouse.move(r.x + r.w * 0.5, r.y + r.h * 0.5);
    await win.mouse.wheel(0, 300);
    await win.waitForTimeout(500);
    log = await filmLog();
    ok(log.scrollY > 100, `Siçan təkəri səhifəni sürüşdürür (scrollY=${log.scrollY})`);
    // Siçan seyrəldilir: ~100 hərəkətdən sayta saniyədə ən çox ~20-si gedir, amma sonuncu yer və klikdən əvvəlki yer dəqiq çatır
    await filmEval('window.__mv = []; document.addEventListener("mousemove", (e) => window.__mv.push(["m", e.clientX])); document.addEventListener("mousedown", (e) => window.__mv.push(["d", e.clientX])); 1');
    const t0 = Date.now();
    for (let i = 0; i <= 100; i++) { await win.mouse.move(r.x + r.w * (0.3 + 0.004 * i), r.y + r.h * 0.5); if (i % 4 === 0) await win.waitForTimeout(16); }
    const sec = (Date.now() - t0) / 1000;
    await win.waitForTimeout(300);
    const mv = await filmEval('window.__mv');
    ok(mv.length >= 3 && mv.length <= sec * 20 + 3, `Siçan hərəkəti seyrəldilir: ${sec.toFixed(1)} s-də 101 hərəkətdən ${mv.length}-i sayta getdi`);
    ok(Math.abs(mv.at(-1)[1] - 1600 * 0.7) < 6, `Sonuncu yer çatır: ${mv.at(-1)[1]} ≈ 1120`);
    await win.mouse.move(r.x + r.w * 0.55, r.y + r.h * 0.5); await win.mouse.move(r.x + r.w * 0.6, r.y + r.h * 0.5); await win.mouse.down(); await win.mouse.up();
    await win.waitForTimeout(300);
    const dn = await filmEval('window.__mv');
    const di = dn.findIndex((x) => x[0] === 'd');
    ok(di > 0 && dn[di - 1][0] === 'm' && Math.abs(dn[di][1] - 960) < 6 && Math.abs(dn[di - 1][1] - 960) < 6, 'Klikdən əvvəl siçan həmin yerə çatır: ' + JSON.stringify(dn.slice(di - 1, di + 1)));
    // Kino-dakı sayta kamera, mikrofon və ekran icazəsi yoxdur (ölçü tutucusunun icazəsi yalnız tətbiqindir)
    const den = await filmEval('Promise.all([{ video: true }, { audio: true }, { video: { mandatory: { chromeMediaSource: "desktop" } } }].map((c) => navigator.mediaDevices.getUserMedia(c).then((s) => { s.getTracks().forEach((t) => t.stop()); return "ok"; }, (e) => e.name)))');
    ok(den.length === 3 && den.every((x) => x !== 'ok'), 'Sayt kamera/mikrofon/ekran ala bilmir: ' + den.join(', '));
    await win.click('#chatBtn');
    ok(await win.evaluate(() => !S.filmKeys), 'Kənara klik → klaviatura tətbiqə qayıdır');
    await win.click('#chatClose');
  });

  await t('arxa fon', async () => {
    // Kino pəncərəsini göstər, sonra əsas pəncərəyə qayıt, sonra gizlət — film heç vaxt "gizli" görməməlidir
    await win.click('#fbShow');
    await win.waitForFunction(() => S.film.visible, null, { timeout: 5000 });
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().startsWith('file:')).focus());
    await win.waitForTimeout(500);
    await win.click('#fbShow');
    await win.waitForFunction(() => !S.film.visible, null, { timeout: 5000 });
    await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().startsWith('file:')); w.minimize(); });
    await win.waitForTimeout(1500);
    const log = await filmLog();
    ok(log.vis === 0 && log.blur === 0 && !log.hiddenSeen && log.vs === 'visible', `Pəncərə göstərilib/gizlədilib/minimize — sayt heç bir "arxa fon" siqnalı almadı (vis=${log.vis}, blur=${log.blur})`);
    const f1 = log.frames; await win.waitForTimeout(1000); const f2 = (await filmLog()).frames;
    ok(f2 - f1 > 20, `Tətbiq minimize olanda da film oynayır (${f2 - f1} kadr/san)`);
    const t1 = await V.evaluate(() => document.querySelector('#stageVideo').currentTime);
    await V.waitForTimeout(1500);
    const t2 = await V.evaluate(() => document.querySelector('#stageVideo').currentTime);
    ok(t2 - t1 > 1, `Partnyorda görüntü axır (${(t2 - t1).toFixed(1)} san)`);
    await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().startsWith('file:')); w.restore(); w.focus(); });
  });

  await t('yer dəyiş', async () => {
    await win.waitForTimeout(500);
    await win.click('#remoteTile');
    await win.waitForFunction(() => document.querySelector('#stageVideo').srcObject === S.remoteCam, null, { timeout: 5000 });
    ok(await win.evaluate(() => document.querySelector('#filmBar').classList.contains('hidden')), 'Kamera böyüdüləndə ünvan paneli gizlənir, film kiçik pəncərədə');
    await win.click('#remoteTile');
    await win.waitForFunction(() => document.querySelector('#stageVideo').srcObject === S.screenStream, null, { timeout: 5000 });
    await win.mouse.move(400, 400);
    await win.waitForTimeout(300);
    await win.screenshot({ path: `${SP}/v12-kino-sharer.png` });
    await V.mouse.move(400, 400); await V.waitForTimeout(300);
    await V.screenshot({ path: `${SP}/v12-kino-viewer.png` });
    ok(true, 'Geri yer dəyişmə işləyir');
  });

  await t('ekran şəkli', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'synpeer-pic-')); // istifadəçinin öz Şəkillər qovluğuna toxunulmur
    await app.evaluate(({ app: a, clipboard }, d) => { a.setPath('pictures', d); clipboard.clear(); }, dir);
    const list = () => (fs.existsSync(path.join(dir, 'Synpeer')) ? fs.readdirSync(path.join(dir, 'Synpeer')) : []);
    const shoot = async (sel) => {
      const old = list();
      await win.click(sel);
      for (let i = 0; i < 80 && list().length === old.length; i++) await win.waitForTimeout(100);
      await win.waitForSelector('.toast.shot'); await win.waitForTimeout(300);
      const f = list().find((x) => !old.includes(x));
      return app.evaluate(async ({ nativeImage, clipboard }, file) => { const i = nativeImage.createFromPath(file), [it] = await clipboard.read(), c = nativeImage.createFromBuffer(Buffer.from(await (await it.getType('image/png')).arrayBuffer())); return { ...i.getSize(), clip: c.getSize(), same: c.toBitmap().equals(i.toBitmap()) }; }, path.join(dir, 'Synpeer', f));
    };
    await win.mouse.move(600, 300); await win.mouse.move(620, 320);
    const v = await win.evaluate(() => ({ w: el.stageVideo.videoWidth, h: el.stageVideo.videoHeight, sw: el.stageVideo.clientWidth }));
    const r = await shoot('#shotBtn');
    ok(r.width === v.w && r.height === v.h, `Kino-nun şəkli tam ölçüdə fayla yazılır: ${r.width}x${r.height} (ekranda eni ${v.sw})`);
    ok(r.clip.width === r.width && r.clip.height === r.height && r.same, 'Eyni şəkil buferdədir (Ctrl+V)');
    ok(/saxlandı və kopyalandıŞəkillər\\Synpeer · \d+×\d+/.test(await win.textContent('.toast.shot')) && await win.evaluate(() => document.querySelector('.toast.shot img').naturalWidth > 50), 'Bildirişdə yer və kiçik şəkil görünür');
    await win.screenshot({ path: `${SP}/v220-shot.png` });
    await win.hover('#remoteTile');
    const c = await win.evaluate(() => [el.remoteCam.videoWidth, el.remoteCam.videoHeight]);
    const k = await shoot('#tileShot');
    ok(k.width === c[0] && k.height === c[1], `Kiçik pəncərədən partnyorun kamerası: ${k.width}x${k.height}`);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  await t('təhlükəsizlik', async () => {
    await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().startsWith('http')); return w.webContents.executeJavaScript("window.open('https://example.com/'); location.href = 'file:///etc/hosts'; 1"); });
    await win.waitForTimeout(800);
    ok((await app.windows()).length === 2 && (await win.evaluate(() => S.film.url)).startsWith('http://127.0.0.1:8766'), 'Kino-da popup və file:// keçidi bloklanır');
    const gum = await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().startsWith('http')); return w.webContents.executeJavaScript("navigator.mediaDevices.getUserMedia({audio:true}).then(()=>'allowed',e=>e.name)"); });
    ok(gum === 'NotAllowedError', 'Sayt kamera/mikrofon ala bilmir');
    const ipc = await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().startsWith('http')); return w.webContents.executeJavaScript('typeof window.desktop + "/" + typeof require + "/" + typeof process'); });
    ok(ipc === 'undefined/undefined/undefined', 'Saytda tətbiq API-si və Node yoxdur');
  });

  await t('pleyer', async () => {
    // Film iframe-dədir (başqa domen) + kənarda kiçik "reklam" videosu — böyük olan seçilməlidir
    await win.evaluate(() => window.desktop.film.open('http://kino.example.com:8766/player/'));
    await win.waitForFunction(() => M.st && M.st.d > 100, null, { timeout: 15000 });
    ok(true, 'Paylaşanda pleyer paneli: iframe-dəki əsas video tapıldı (' + Math.round(await win.evaluate(() => M.st.d)) + ' san)');
    await V.waitForFunction(() => M.st && M.st.d > 100 && !document.querySelector('#mediaBar').classList.contains('hidden'), null, { timeout: 10000 });
    ok(true, 'Stark-da da pleyer paneli görünür');
    ok(await V.evaluate(() => M.st.paused) === true, 'Film dayanmış vəziyyətdədir');
    // Stark Space basır → Hacı-da film oynayır
    await V.mouse.move(640, 300); await V.keyboard.press('Space');
    await win.waitForFunction(() => M.st && !M.st.paused, null, { timeout: 5000 });
    ok(true, 'Stark Space basdı → film oynayır (paylaşan tərəfdə)');
    const osdTxt = await win.evaluate(() => document.querySelector('#osd').textContent);
    ok(/▶.*Stark/.test(osdTxt), `Hacı-da kimin basdığı görünür: "${osdTxt}"`);
    await win.waitForTimeout(1500);
    const t1 = await win.evaluate(() => M.st.t);
    await V.keyboard.press('ArrowRight'); await V.waitForTimeout(150); await V.keyboard.press('ArrowRight');
    await win.waitForFunction((t) => M.st.t > t + 15, t1, { timeout: 5000 });
    ok(true, `Stark → iki dəfə irəli: ${t1.toFixed(1)} → ${(await win.evaluate(() => M.st.t)).toFixed(1)} san`);
    // Zaman xəttində 50%-ə klik (Stark)
    const box = await V.locator('#mbSeek').boundingBox();
    await V.mouse.click(box.x + box.width * 0.5, box.y + box.height / 2);
    await win.waitForFunction(() => Math.abs(M.st.t - M.st.d / 2) < 8, null, { timeout: 5000 });
    ok(true, 'Stark zaman xəttinin ortasına klik etdi → film ortaya keçdi');
    const vt = await filmEval("(() => { const f = document.querySelector('iframe'); return 1; })()");
    // Hacı dayandırır
    await win.mouse.move(600, 300); await win.mouse.move(610, 310);
    await win.click('#mbPlay');
    await win.waitForFunction(() => M.st.paused, null, { timeout: 5000 });
    await V.waitForFunction(() => M.st.paused, null, { timeout: 5000 });
    ok(true, 'Hacı dayandırdı → Stark-da da dayanmış görünür');
    // Geri sayım Stark-dan
    await V.mouse.move(640, 300);
    await V.click('#mbCount');
    await win.waitForFunction(() => !document.querySelector('#countdown').classList.contains('hidden'), null, { timeout: 3000 });
    ok(true, 'Stark 3-2-1 basdı → Hacı-da da geri sayım');
    await win.waitForTimeout(800);
    await win.screenshot({ path: `${SP}/v14-countdown.png` });
    await win.waitForFunction(() => M.st && !M.st.paused, null, { timeout: 8000 });
    await V.waitForFunction(() => document.querySelector('#countdown').classList.contains('hidden') && !M.st.paused, null, { timeout: 5000 });
    ok(true, 'Geri sayım bitdi → film özü başladı (hər iki tərəfdə)');
    await win.waitForTimeout(1200);
    await win.mouse.move(500, 400); await win.waitForTimeout(200);
    await win.screenshot({ path: `${SP}/v14-player-sharer.png` });
    await V.mouse.move(500, 400); await V.waitForTimeout(200);
    await V.screenshot({ path: `${SP}/v14-player-viewer.png` });
  });

  await t('əlfəcin', async () => {
    await win.mouse.move(600, 300); await win.mouse.move(605, 305);
    const url = await win.evaluate(() => S.film.url);
    const pre = await win.evaluate(() => JSON.stringify({ url: S.film.url, bm: localStorage.getItem('wp-bm'), idle: document.body.classList.contains('idle'), fb: el.filmBar.className, pe: getComputedStyle(el.filmBar).pointerEvents, op: getComputedStyle(el.filmBar).opacity }));
    await win.evaluate(() => { localStorage.setItem('wp-bm', '[]'); renderFilmBar(); window.__starClicks = 0; el.fbStar.addEventListener('click', () => window.__starClicks++); });
    await win.click('#fbStar');
    const isOn = await win.evaluate(() => el.fbStar.classList.contains('on'));
    if (!isOn) console.log('DEBUG star-fail', pre, await win.evaluate(() => JSON.stringify({ clicks: window.__starClicks, bm: localStorage.getItem('wp-bm'), url: S.film.url, msgs: [...document.querySelectorAll('#messages li')].slice(-3).map((l) => l.textContent) })));
    ok(isOn, 'Ulduz → səhifə əlfəcinlərə əlavə olundu');
    const bm = await win.evaluate(() => JSON.parse(localStorage.getItem('wp-bm') || '[]'));
    ok(bm.length === 1 && bm[0].u === url, `Əlfəcin yadda saxlanır (${bm[0]?.t || bm[0]?.u})`);
    const hist = await win.evaluate(() => JSON.parse(localStorage.getItem('wp-hist') || '[]'));
    ok(hist.length >= 1, `Tarixçə: ${hist.map((h) => h.t || h.u).join(' | ')}`);
    ok(await win.evaluate(() => document.querySelectorAll('#bmList .bm:not(.suggest)').length === 1 && !el.histWrap.classList.contains('hidden')), 'Seçicidə əlfəcin kartı və tarixçə görünür');
  });

  await t('youtube bərpa', async () => {
    // YouTube kimi: bir müddət oynayır, sonra "Something went wrong" — Kino özü yeniləyib eyni yerdən davam etməlidir
    await win.evaluate(() => window.desktop.film.open('http://kino.example.com:8766/yterr/'));
    await win.waitForFunction(() => [...document.querySelectorAll('#messages li')].some((l) => l.textContent.includes('ilişdi')), null, { timeout: 25000 });
    ok(true, 'Xəta ekranı aşkarlandı → "Video ilişdi — səhifə avtomatik yenilənir"');
    await win.waitForFunction(() => [...document.querySelectorAll('#messages li')].some((l) => l.textContent.includes('bərpa olundu')), null, { timeout: 25000 });
    const st = await filmEval("({ loads: sessionStorage.loads, broke: Number(sessionStorage.broke), t: document.getElementById('v').currentTime, paused: document.getElementById('v').paused, err: !!document.querySelector('.ytp-error') })");
    ok(st.loads === '2' && !st.err, `Səhifə bir dəfə yeniləndi (yükləmə: ${st.loads}), xəta yoxdur`);
    ok(st.t >= st.broke - 1.5 && !st.paused, `Video ilişdiyi yerdən davam edir (${st.broke.toFixed(1)} → ${st.t.toFixed(1)} san, oynayır)`);
    await V.waitForFunction(() => [...document.querySelectorAll('#messages li')].some((l) => l.textContent.includes('ilişdi')), null, { timeout: 5000 });
    ok(true, 'Partnyor da bildiriş aldı');
  });

  await t('yenilə və davam et', async () => {
    // ?slow: səhifə 1.5 san gec gəlir — yeniləmə zamanı köhnə səhifə hələ ekrandadır. Bərpa ona yox, yeni səhifəyə tətbiq olunmalıdır.
    await win.evaluate(() => window.desktop.film.open('http://kino.example.com:8766/player/?slow=1500'));
    await win.waitForFunction(() => (S.film.url || '').includes('/player/') && !S.film.loading, null, { timeout: 15000 });
    await win.waitForTimeout(1500);
    await win.waitForFunction(() => M.st && M.st.d > 100, null, { timeout: 15000 });
    for (let i = 0; i < 5 && !(await win.evaluate(() => M.st && !M.st.paused && M.st.t > 40)); i++) {
      await win.evaluate(() => window.desktop.film.media('seekTo', 42));
      await win.evaluate(() => window.desktop.film.media('play'));
      await win.waitForTimeout(1500);
    }
    await win.waitForFunction(() => M.st && !M.st.paused && M.st.t > 40, null, { timeout: 5000 });
    await win.waitForTimeout(1200);
    const before = await win.evaluate(() => M.st.t);
    const vBefore = await V.evaluate(() => [...document.querySelectorAll('#messages li')].filter((l) => l.textContent.includes('ilişdi')).length);
    await win.mouse.move(600, 300); await win.mouse.move(606, 306);
    await win.click('#fbReload');
    await win.waitForFunction(() => [...document.querySelectorAll('#messages li')].some((l) => l.textContent.includes('Səhifə yenilənir')), null, { timeout: 5000 });
    ok(true, '"Yenilə" → "Səhifə yenilənir — film davam edəcək"');
    await win.waitForFunction(() => [...document.querySelectorAll('#messages li')].some((l) => l.textContent.includes('Film davam edir')), null, { timeout: 25000 });
    await win.waitForFunction((b) => M.st && M.st.t >= b - 1.5 && !M.st.paused, before, { timeout: 5000 }).catch(() => {});
    const after = await win.evaluate(() => ({ t: M.st.t, paused: M.st.paused }));
    ok(after.t >= before - 1.5 && after.t < before + 15 && !after.paused, `Yenilənəndən sonra eyni saniyədən davam edir (${before.toFixed(1)} → ${after.t.toFixed(1)} san, oynayır)`);
    const vMsgs = await V.evaluate(() => [...document.querySelectorAll('#messages li')].filter((l) => l.textContent.includes('ilişdi')).length);
    ok(vMsgs === vBefore, `Partnyora əl ilə yeniləmə üçün "ilişdi" xəbəri getmir (${vMsgs})`);
  });

  await t('youtube təbii', async () => {
    // YouTube-da səhifənin brauzer funksiyalarına toxunulmur, amma pəncərə həqiqətən "görünür" sayılır
    await win.evaluate(() => window.desktop.film.open('https://www.youtube.com:8767/player/'));
    await win.waitForFunction(() => (S.film.url || '').includes('youtube.com') && !S.film.loading, null, { timeout: 15000 });
    await win.waitForTimeout(800);
    const r = await filmEval(`(() => {
      const nat = (o, p) => { try { const d = Object.getOwnPropertyDescriptor(o, p); return !!d && String(d.get || d.value).includes('[native code]'); } catch (e) { return e.message; } };
      return { hidden: nat(Document.prototype, 'hidden'), vs: nat(Document.prototype, 'visibilityState'), focus: nat(Document.prototype, 'hasFocus'),
        dpr: nat(window, 'devicePixelRatio'), state: document.visibilityState, h: document.hidden };
    })()`);
    ok([r.hidden, r.vs, r.focus, r.dpr].every((x) => x === true), `YouTube-da (reklam bloklayıcı açıq) brauzer funksiyaları təbii qalır, toString işləyir ${JSON.stringify(r)}`);
    await win.waitForFunction(async () => (await window.desktop.film.state()).adblock.ready, null, { timeout: 30000, polling: 500 });
    const sl = (await win.evaluate(() => window.desktop.diag.get())).lines.filter((l) => /adblock skriptlet: www\.youtube\.com/.test(l));
    ok(sl.length === 1, `uBO skriptletləri YouTube səhifəsinə bir dəfə düşür (${sl.map((l) => l.split(' ').pop()).join(',') || 'yoxdur'})`);
    const ads = await filmEval("(() => { window.ytInitialPlayerResponse = { playerAds: [1], adPlacements: [1], videoDetails: { videoId: 'x' } }; const r = window.ytInitialPlayerResponse; return { ads: r.playerAds === undefined && r.adPlacements === undefined, vd: !!r.videoDetails, ts: String(window.fetch).includes('[native code]') }; })()");
    ok(ads.ads && ads.vd && ads.ts, `Skriptletlər işləyir: reklam sahələri silinir, video məlumatı qalır, dəyişdirilmiş fetch də təbii görünür ${JSON.stringify(ads)}`);
    ok(r.state === 'visible' && r.h === false, `Kino pəncərəsi gizli olsa da YouTube özünü görünən sayır (${r.state})`);
    const other = await win.evaluate(() => S.film.visible);
    ok(other === false, 'Pəncərə istifadəçiyə göstərilmir (ekranın kənarında)');
  });

  await t('donma bərpası', async () => {
    // Bərpadan sonra video eyni yerdə donur (xəta ekranı yoxdur) — 30 san yox, ~6 san ərzində yenidən yenilənməlidir
    const count = (w) => win.evaluate((w) => [...document.querySelectorAll('#messages li')].filter((l) => l.textContent.includes(w)).length, w);
    const n0 = await count('ilişdi'), b0 = await count('bərpa olundu');
    await win.evaluate(() => window.desktop.film.open('https://www.youtube.com:8767/yterr/?freeze=1'));
    await win.waitForFunction((n) => [...document.querySelectorAll('#messages li')].filter((l) => l.textContent.includes('ilişdi')).length >= n + 1, n0, { timeout: 25000 });
    // İkinci yükləmə: bərpa əmri verilib, video donub — donma anından ölçülür
    for (let i = 0; i < 100 && !(await filmEval('sessionStorage.frozeAt').catch(() => null)); i++) await win.waitForTimeout(200);
    const t0 = Date.now();
    await win.waitForFunction((n) => [...document.querySelectorAll('#messages li')].filter((l) => l.textContent.includes('ilişdi')).length >= n + 2, n0, { timeout: 20000 });
    const sec = (Date.now() - t0) / 1000;
    ok(await count('bərpa olundu') === b0, 'Donmuş video üçün "bərpa olundu" yazılmır');
    ok(sec < 12, `Bərpadan sonra donma ${sec.toFixed(1)} san ərzində tutuldu (əvvəl 30 san)`);
    await win.waitForFunction((b) => [...document.querySelectorAll('#messages li')].filter((l) => l.textContent.includes('bərpa olundu')).length >= b + 1, b0, { timeout: 25000 });
    await win.waitForTimeout(2500);
    const st = await filmEval("({ loads: sessionStorage.loads, at: Number(sessionStorage.frozeAt), t: document.getElementById('v').currentTime, paused: document.getElementById('v').paused })");
    ok(st.loads === '3' && !st.paused && st.t > st.at + 1, `Üçüncü yükləmədə video donduğu yerdən irəli gedir (${st.at.toFixed(1)} → ${st.t.toFixed(1)} san, yükləmə ${st.loads})`);
    const d = (await win.evaluate(() => window.desktop.diag.get())).lines.join('\n');
    ok(/pleyer xətası: Something went wrong/.test(d) && /bərpadan sonra \d+ san irəliləmir/.test(d), 'Jurnalda xətanın səbəbi yazılır');
  });

  await t('google giriş', async () => {
    await win.evaluate(() => window.desktop.film.open('https://accounts.google.com:8767/player/'));
    await win.waitForFunction(() => (S.film.url || '').includes('accounts.google.com') && !S.film.loading, null, { timeout: 15000 });
    const g = await filmEval('({ ua: navigator.userAgent, uad: typeof navigator.userAgentData, host: location.hostname })');
    ok(g.host === 'accounts.google.com' && /Firefox\/\d+\.0$/.test(g.ua) && !/Chrome|Electron/.test(g.ua) && g.uad === 'undefined', `Google giriş səhifəsində Firefox kimi: ${g.ua}`);
    const hdr = await filmEval("fetch('/__headers').then((r) => r.json())");
    const ch = Object.keys(hdr).filter((k) => k.startsWith('sec-ch-ua'));
    ok(/Firefox\//.test(hdr['user-agent']) && ch.length === 0, `Giriş sorğuları Firefox başlığı ilə, Chromium client-hints olmadan (${ch.join(',') || 'yoxdur'})`);
    await win.evaluate(() => window.desktop.film.open('https://www.youtube.com:8767/player/'));
    await win.waitForFunction(() => (S.film.url || '').includes('www.youtube.com') && !S.film.loading, null, { timeout: 15000 });
    const c = await filmEval('({ ua: navigator.userAgent, uad: typeof navigator.userAgentData, host: location.hostname })');
    ok(/Chrome\//.test(c.ua) && /Electron\//.test(c.ua) && !/Firefox|Synpeer/i.test(c.ua) && c.uad === 'object' && c.host === 'www.youtube.com', `YouTube-da "Electron" sözü qalır, Synpeer adı yoxdur: …${c.ua.slice(-60)}`);
    const uaHdr = () => filmEval("fetch('/__headers').then((r) => r.json()).then((h) => h['user-agent'])");
    ok((await uaHdr()) === c.ua, 'YouTube sorğularının başlığı səhifənin gördüyü adla eynidir');
    // Sənədin özünü yükləyən sorğu da eyni adı daşımalıdır
    const nav = async (url, host) => {
      await win.evaluate((u) => window.desktop.film.open(u), url);
      await win.waitForFunction((h) => { try { return new URL(S.film.url).hostname === h && !S.film.loading; } catch { return false; } }, host, { timeout: 15000 });
      await win.waitForTimeout(500);
    };
    await nav('https://www.youtube.com:8767/__headers', 'www.youtube.com');
    const doc = await filmEval("({ ua: navigator.userAgent, h: JSON.parse(document.body.innerText)['user-agent'] })");
    ok(doc.h === doc.ua && doc.ua === c.ua, `YouTube səhifəsinin ilk sorğusu da eyni adla gedir (${doc.h.slice(-40)})`);
    await nav('http://kino.example.com:8766/__headers', 'kino.example.com');
    const oth = await filmEval("({ ua: navigator.userAgent, h: JSON.parse(document.body.innerText)['user-agent'] })");
    ok(/Chrome\//.test(oth.ua) && !/Firefox|Electron|Synpeer/i.test(oth.ua + oth.h), `YouTube-dan sonra digər saytlar yenə adi Chrome görür (${oth.h.slice(-40)})`);
    await nav('https://www.youtube.com:8767/__redir?to=' + encodeURIComponent('https://accounts.google.com:8767/player/'), 'accounts.google.com');
    const rd = await filmEval('navigator.userAgent');
    ok(/Firefox\//.test(rd) && !/Electron/.test(rd), `YouTube Google girişinə yönləndirəndə də Firefox kimi: ${rd.slice(-40)}`);
    await nav('https://accounts.google.com:8767/__redir?to=' + encodeURIComponent('https://www.youtube.com:8767/__headers'), 'www.youtube.com');
    const bk = await filmEval("({ ua: navigator.userAgent, h: JSON.parse(document.body.innerText)['user-agent'] })");
    ok(bk.ua === c.ua && bk.h === c.ua, `Girişdən YouTube-a qayıdanda yenə YouTube adı: ${bk.ua.slice(-40)}`);
    // Sonsuz dövr: youtube → accounts → youtube → … kəsilməlidir, Kino yaşamalıdır
    await win.evaluate((u) => window.desktop.film.open(u), 'https://www.youtube.com:8767/__redir?loop=1');
    await win.waitForFunction(() => window.desktop.diag.get().then((d) => d.lines.some((l) => l.includes('yönləndirmə dövrü kəsildi'))), null, { timeout: 15000, polling: 500 });
    ok(true, 'Sonsuz yönləndirmə dövrü kəsilir');
    // Yönləndirmənin tam ortasında açılan yeni ünvan itmir (növbəti testə də bu pleyer lazımdır)
    await app.evaluate(({ BrowserWindow }, [redir, player]) => {
      const wc = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().startsWith('http')).webContents;
      wc.once('will-redirect', () => { wc.loadURL(player).catch(() => {}); });
      wc.loadURL(redir).catch(() => {});
    }, ['https://www.youtube.com:8767/__redir?to=' + encodeURIComponent('https://accounts.google.com:8767/__headers'), 'https://www.youtube.com:8767/player/']);
    await win.waitForTimeout(1500);
    const at = await filmEval('location.href');
    ok(at === 'https://www.youtube.com:8767/player/', `Yönləndirmə gedərkən açılan ünvan qalır: ${at}`);
  });

  await t('diaqnostika', async () => {
    await V.evaluate(() => { el.chatInput.value = 'Salam gizli-mesaj-123'; el.chatForm.requestSubmit(); });
    await win.waitForFunction(() => document.querySelector('#messages').textContent.includes('gizli-mesaj-123'), null, { timeout: 5000 });
    await win.mouse.move(600, 300); await win.mouse.move(611, 311);
    await win.click('#settingsBtn');
    ok(/^Synpeer v\d+\.\d+\.\d+$/.test(await win.textContent('#appVersion')), `Versiya: "${await win.textContent('#appVersion')}"`);
    ok(await win.evaluate(() => el.updateCheckBtn.classList.contains('hidden')), 'Paketlənməmiş tətbiqdə "Yeniləməni yoxla" gizlidir');
    await win.click('#diagBtn');
    await win.waitForSelector('#diagPanel:not(.hidden)', { timeout: 5000 });
    for (const tab of ['hw', 'media', 'net', 'yt', 'app', 'peer']) {
      await win.click(`#diagTabs [data-tab="${tab}"]`);
      await win.waitForFunction(() => el.diagBody.querySelectorAll('dt').length > 0, null, { timeout: 5000 });
    }
    await win.click('#diagTabs [data-tab="yt"]');
    await win.waitForFunction(() => /\d+x\d+/.test(el.diagBody.textContent), null, { timeout: 8000 }).catch(async (e) => {
      const pg = await filmEval('({ u: location.href, v: [...document.querySelectorAll("video,iframe")].map((x) => x.tagName + " " + (x.src || "")) })').catch((x) => x.message);
      console.log('DEBUG panel:', (await win.textContent('#diagBody')).slice(0, 400), '| səhifə:', JSON.stringify(pg));
      await win.click('#diagClose'); // sonrakı testlər panelin altında qalmasın
      throw e;
    });
    ok(true, 'Paneldə 6 bölmə var; YouTube bölməsi Kino pleyerinin ölçüsünü göstərir');
    await win.click('#diagCopy');
    await win.waitForFunction(() => el.diagStatus.textContent.includes('Kopyalandı'), null, { timeout: 20000 });
    const rep = await app.evaluate(({ clipboard }) => clipboard.readText());
    ok(['[1] Sistem', '[2] GPU', '[3–5] Media', '[6] WebRTC', '[7] Şəbəkə', '[8] YouTube', '[11] Electron', '[12] Otaq', 'Zaman xətti', 'Saniyəlik göstəricilər'].every((x) => rep.includes(x)), 'Tam hesabatda bütün bölmələr var');
    ok(/Video\s+\d+x\d+/.test(rep) && /Kadrlar: cəmi \/ atılan/.test(rep), 'Hesabatda Kino pleyerinin statistikası var (ölçü, kadrlar)');
    ok(/N\/A \(/.test(rep), 'Ölçülə bilməyənlər N/A (səbəb) kimi yazılır');
    ok(/proses: (main|kino|gpu)/.test(rep), 'Electron prosesləri (CPU/RAM) hesabatdadır');
    require('fs').writeFileSync(`${SP}/diag-sample.txt`, rep);
    ok(/Versiya \d.*Electron \d.*Chrome \d/.test(rep) && /Kino: [a-z0-9.-]+:\d+, ölçü/.test(rep), 'Hesabatda versiya, Electron/Chrome və Kino saytı var');
    ok(/ M .*Synpeer/.test(rep) && / R status:/.test(rep) && / K /.test(rep), 'Jurnalda tətbiq (M), pəncərə (R) və Kino (K) sətirləri var');
    ok(!rep.includes(ROOM) && !rep.includes('/player/') && !rep.includes('gizli-mesaj'), 'Otaq kodu, tam URL və çat mətni hesabatda yoxdur');
    console.log('INFO diag', rep.split('\n').length, 'sətir');
    await win.click('#diagClose');
  });

  await t('yeniləmə bildirişi', async () => {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().startsWith('file:')).webContents.send('update-state', { phase: 'downloading', version: '9.9.9', percent: 37, current: '1.6.0' }));
    await win.waitForFunction(() => el.updateCheckBtn.textContent.includes('37%'), null, { timeout: 3000 });
    ok(await win.evaluate(() => el.updateBar.classList.contains('hidden')), 'Yüklənərkən: düymədə faiz, zolaq hələ gizli');
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().startsWith('file:')).webContents.send('update-state', { phase: 'ready', version: '9.9.9', current: '1.6.0' }));
    await win.waitForFunction(() => !el.updateBar.classList.contains('hidden'), null, { timeout: 3000 });
    ok((await win.textContent('#updateText')).includes('v9.9.9'), `Zolaq: "${await win.textContent('#updateText')}"`);
    ok(await win.evaluate(() => [...document.querySelectorAll('#messages li')].some((l) => l.textContent.includes('Yeni versiya v9.9.9'))), 'Çatda bir dəfəlik bildiriş');
    await win.waitForTimeout(300);
    await win.screenshot({ path: `${SP}/v16-update-bar.png` });
    await win.click('#updateLater');
    ok(await win.evaluate(() => el.updateBar.classList.contains('hidden')), '"×" → zolaq gizlənir');
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().startsWith('file:')).webContents.send('update-state', { phase: 'ready', version: '9.9.9', current: '1.6.0' }));
    await win.waitForTimeout(300);
    ok(await win.evaluate(() => el.updateBar.classList.contains('hidden') && [...document.querySelectorAll('#messages li')].filter((l) => l.textContent.includes('Yeni versiya')).length === 1), 'Eyni versiya üçün təkrar göstərilmir');
  });

  // 60 FPS icazəsi açıqdır: 30 FPS-lik filmdə tutma 30-da qalır, 60 FPS-lik videoda 60-a keçir, icazə ləğv olunanda qayıdır
  await t('kadr sürəti', async () => {
    const fps = () => win.evaluate(() => S.screenStream.getVideoTracks()[0].getSettings().frameRate);
    const until = (n) => win.waitForFunction((n) => Q.filmFps === n && !Q.fpsBusy, n, { timeout: 30000 });
    const live = () => win.evaluate(() => S.screenStream.id);
    await win.evaluate(() => { store.set('wp-fps', '60'); return window.desktop.film.open('http://127.0.0.1:8766/cases/?m=film'); });
    await win.waitForFunction(() => S.film.url.endsWith('/cases/?m=film') && !S.film.loading, null, { timeout: 15000 });
    const native = await (await win.waitForFunction(() => Q.native, null, { timeout: 40000 })).jsonValue();
    ok(await fps() === 30, '60 FPS açıqdır, video 30 FPS → tutma 30-da qalır');
    ok(native >= 28 && native <= 32, `Keyfiyyət idarəçisi videonun öz sürətini pleyerdən bilir: ${native}`);
    const id = await live();
    await win.evaluate(() => window.desktop.film.open('http://127.0.0.1:8766/fps60/'));
    const before = await win.evaluate(() => { window.__ctl = Q.ctl; return Q.ctl.rung.h; });
    await until(60);
    ok(await fps() === 60 && await live() === id, 'Video 60 FPS → tutma paylaşım dayanmadan 60-a keçir');
    ok(await win.evaluate(() => Q.ctl !== window.__ctl && DM.capture.targetFps === 60) && await win.evaluate(() => Q.ctl.rung.h) >= before * 0.99, 'Göndərmə pillələri və diaqnostika da yeni sürəti bilir');
    await win.evaluate(() => store.set('wp-fps', '30'));
    await until(30);
    ok(await fps() === 30, 'İcazə söndürüldü → 30-a qayıdır');
  });

  await t('videokart təklifi', async () => {
    const suggest = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().startsWith('file:')).webContents.send('gpu-suggest', { name: 'Test GPU 5060' }));
    const hidden = () => win.evaluate(() => el.gpuBar.classList.contains('hidden'));
    await win.evaluate(() => store.set('wp-gpu-later', '0'));
    await suggest();
    await win.waitForFunction(() => !el.gpuBar.classList.contains('hidden'), null, { timeout: 5000 });
    ok((await win.textContent('#gpuText')).includes('Test GPU 5060'), 'Donma təklifi kartın adı ilə görünür');
    await win.screenshot({ path: `${SP}/v213-gpu-bar.png` });
    await win.click('#gpuLater');
    ok(await hidden(), '"×" → təklif gizlənir');
    await suggest(); await win.waitForTimeout(300);
    ok(await hidden(), 'Rədd ediləndən sonra təkrar soruşulmur');
  });

  await t('bağla', async () => {
    await win.mouse.move(600, 300); await win.mouse.move(610, 310);
    await win.click('#fbClose');
    await win.waitForFunction(() => !S.screenStream && !S.filmShare && !S.film.open, null, { timeout: 8000 });
    ok((await app.windows()).length === 1, 'Kino bağlandı (pəncərə silindi), paylaşım dayandı');
    await V.waitForFunction(() => !S.remoteScreen, null, { timeout: 10000 });
    ok(true, 'Partnyorda film dayandı, kamera yenə tam ekran');
    await win.mouse.move(600, 300); await win.mouse.move(612, 312);
    await win.click('#shareBtn');
    await win.waitForSelector('#picker:not(.hidden)');
    await win.waitForTimeout(400);
    await win.screenshot({ path: `${SP}/v14-picker-library.png` });
    const n = await win.evaluate(() => document.querySelectorAll('#bmList .bm').length);
    ok(n >= 2, `Kino tabında əlfəcinlər + təkliflər: ${n} kart`);
    await win.keyboard.press('Escape');
  });

  await b.close(); await app.close();
  console.log(fails ? `\n${fails} FAIL` : '\nALL PASS'); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
