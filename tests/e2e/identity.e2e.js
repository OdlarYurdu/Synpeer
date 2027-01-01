// Brauzer E2E — partnyorun kimliyi (açar çılpaq göndərilmir, yad zəng qəbul olunmur, köhnə Synpeer-lə uyğunluq), eyni anda
// ekran paylaşma, dolu otaq və pəncərələrdə klaviatura
'use strict';
const { chromium } = require('playwright');
const { APP_URL, PROXY, harness, human } = require('../env');
const { ok, t, fail, done } = harness();
const ROOM = 'kimlik-' + Math.random().toString(36).slice(2, 8);

(async () => {
  const b = await chromium.launch({
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--auto-select-desktop-capture-source=Entire screen', '--autoplay-policy=no-user-gesture-required'],
    proxy: PROXY,
  });
  const open = async (name, ctx) => {
    ctx ||= await b.newContext({ viewport: { width: 1280, height: 720 } });
    const p = human(await ctx.newPage());
    p.on('pageerror', (e) => { console.log(name, 'PAGEERROR', e.message); fail(); });
    await p.goto(`${APP_URL}/index.html?room=${ROOM}`);
    await p.waitForFunction(() => S.hasMicDevice, null, { timeout: 10000 });
    await p.fill('#nameInput', name);
    // Göndərilən mesajlar yazılır
    await p.evaluate(() => { window.__sent = []; const f = window.send; window.send = (m) => { window.__sent.push(JSON.parse(JSON.stringify(m))); return f(m); }; });
    return p;
  };
  const mk = async (name) => { const p = await open(name); await p.click('#joinBtn'); return p; };
  const linked = (...ps) => Promise.all(ps.map((p) => p.waitForFunction(() => S.admitted && S.conn?.open && S.camCall?.peerConnection?.connectionState === 'connected', null, { timeout: 40000 })));
  const sent = (p, type) => p.evaluate((x) => window.__sent.filter((m) => m.type === x), type);
  const hidden = (p, sel) => p.evaluate((s) => document.querySelector(s).classList.contains('hidden'), sel);

  let A, B;
  await t('giriş ekranı', async () => {
    A = await open('Hacı');
    await A.click('#avatarBtn');
    await A.keyboard.press('Escape');
    ok(await hidden(A, '#avatarPop'), 'Giriş ekranında Esc avatar panelini bağlayır');
    await A.keyboard.press('F11');
    await A.waitForFunction(() => !!document.fullscreenElement, null, { timeout: 3000 });
    await A.keyboard.press('F11');
    await A.waitForFunction(() => !document.fullscreenElement, null, { timeout: 3000 });
    ok(true, 'Giriş ekranında F11 tam ekran edir');
    await A.evaluate(() => { localStorage.setItem('wp-recent', JSON.stringify([{ room: 'kohne-otaq', peer: { x: 1 } }])); renderRecent(); });
    await A.focus('#recentList .ri-del, #recentList button');
    await A.keyboard.press('Enter');
    await A.waitForTimeout(200);
    ok(await A.evaluate(() => !S.inRoom && getRecent().length === 0), 'Son otağın × düyməsində Enter silir, otağa girmir; zədəli qeyd xəta vermir');
    await A.click('#joinBtn');
    await A.waitForFunction(() => S.role === 'host', null, { timeout: 25000 });
  });

  await t('təsdiq pəncərəsi', async () => {
    await A.click('#chatBtn'); await A.focus('#chatInput');
    B = await mk('Stark');
    const typing = setInterval(() => A.keyboard.press('Enter').catch(() => {}), 60);
    await A.waitForSelector('#admit:not(.hidden)', { timeout: 25000 });
    await A.waitForTimeout(400);
    clearInterval(typing);
    await A.keyboard.press('Space');
    ok(!(await hidden(A, '#admit')) && await A.evaluate(() => !S.admitted), 'Çatda yazarkən basılan Enter/Space yad adamı buraxmır');
    ok(await A.evaluate(() => el.room.inert && !el.admit.inert), 'Pəncərə açıqkən arxadakı düymələr klaviaturaya bağlıdır');
    await A.click('#admitYes');
    await linked(A, B);
    ok(await A.evaluate(() => !el.room.inert), 'Cavabdan sonra otaq açılır');
  });

  await t('açar', async () => {
    const s = await Promise.all([A, B].map((p) => p.evaluate(() => ({ token: getToken(), safe: tokenSafe(), fp: S.peerFp, mine: TrustLib.print(S.conn.peerConnection.localDescription.sdp) }))));
    ok(s[0].token && s[0].token === s[1].token && s[0].safe && s[1].safe, 'Açar hər iki tərəfdə eynidir və "yalnız sübut" rejimindədir');
    ok(s[0].fp === s[1].mine && s[1].fp === s[0].mine && /^sha-256 /.test(s[0].fp), 'Tərəflər bir-birinin barmaq izini bilir');
    await B.evaluate(() => { window.__sent.length = 0; S.conn.close(); });
    await B.waitForFunction(() => !S.admitted, null, { timeout: 5000 });
    await linked(A, B);
    const [h] = await sent(B, 'hello');
    ok(h && !h.token && /^[0-9a-f]{64}$/.test(h.proof), 'Yenidən qoşulanda açarın özü yox, sübut göndərilir');
    ok(await hidden(A, '#admit'), 'və təsdiq təkrar soruşulmur');
    ok(await B.evaluate(() => !/əvvəlki partnyorun kompüterindən/.test(el.messages.textContent)), 'Otaq sahibi də tanınır (xəbərdarlıq yoxdur)');
  });

  await t('yad zəng', async () => {
    const before = await A.evaluate(() => { window.__cam = S.camCall; window.__in = 0; return !!S.camCall; });
    // Otaq kodunu bilən adam partnyorun adından zəng yazır (ehtiyat kanalda bu mümkündür)
    const send = (kind, how) => A.evaluate(async ([kind, how]) => {
      const pc = new RTCPeerConnection();
      const c = document.createElement('canvas'); c.getContext('2d');
      pc.addTrack(c.captureStream(5).getVideoTracks()[0]);
      await pc.setLocalDescription(await pc.createOffer());
      let sdp = pc.localDescription.sdp;
      if (how === 'iki iz') sdp += `a=fingerprint:${S.peerFp}\r\n`; // əsl izi də əlavə edir
      S.peer._handleMessage({ type: 'OFFER', src: S.conn.peer, payload: { sdp: { type: 'offer', sdp }, type: 'media', connectionId: `mc_${Math.random().toString(36).slice(2)}`, metadata: { kind } } });
      await new Promise((r) => setTimeout(r, 600));
      pc.close();
      return { cam: S.camCall === window.__cam, screen: !!S.screenIn, stage: !!S.remoteScreen };
    }, [kind, how]);
    for (const [kind, how] of [['cam', 'adi'], ['screen', 'adi'], ['cam', 'iki iz']]) {
      const r = await send(kind, how);
      ok(before && r.cam && !r.screen && !r.stage, `Partnyorun adından gələn yad ${kind} zəngi (${how}) qəbul olunmur ${JSON.stringify(r)}`);
    }
    ok(await A.evaluate(() => S.camCall.peerConnection.connectionState === 'connected'), 'Əsl zəng davam edir');
  });

  await t('eyni anda paylaşma', async () => {
    for (let i = 0; i < 2; i++) {
      await Promise.all([A.click('#shareBtn'), B.click('#shareBtn')]);
      await B.waitForFunction(() => S.remoteScreen && !S.screenStream && el.stageVideo.videoWidth > 0, null, { timeout: 25000 });
      await A.waitForTimeout(1500);
      ok(await A.evaluate(() => !!S.screenStream && !S.remoteScreen) && await B.evaluate(() => !!S.remoteScreen && !S.screenStream), 'İkisi eyni anda paylaşır → otaq sahibininki qalır, qonaq onu görür');
      await A.click('#shareBtn');
      await B.waitForFunction(() => !S.remoteScreen, null, { timeout: 15000 });
      await A.waitForTimeout(500);
    }
  });

  await t('dolu otaq', async () => {
    const C = await mk('Üçüncü');
    await C.waitForFunction(() => el.phTitle.textContent === 'Otaq doludur', null, { timeout: 25000 });
    ok(true, 'Üçüncü adam səhnədə "Otaq doludur" görür');
    await C.context().close();
  });

  await t('oxunmamış mesaj', async () => {
    if (await A.evaluate(() => el.room.classList.contains('chat-open'))) await A.click('#chatClose');
    await B.click('#chatBtn'); await B.fill('#chatInput', 'salam'); await B.press('#chatInput', 'Enter');
    await A.waitForFunction(() => el.chatBtn.getAttribute('aria-label') === 'Çat, 1 oxunmamış mesaj', null, { timeout: 5000 });
    await A.click('#chatBtn');
    ok((await A.getAttribute('#chatBtn', 'aria-label')) === 'Çat', 'Çat düyməsinin adı oxunmamış mesajı deyir, açanda sıfırlanır');
  });

  // Köhnə Synpeer (2.1.6): "hello"-da fp və sübut yoxdur, açar çılpaqdır
  await t('köhnə proqram', async () => {
    const r = await A.evaluate(() => {
      const out = [], real = [window.admit, window.askAdmit], keep = { adm: S.admitted, seen: S.helloSeen, fp: S.peerFp, name: S.peerName };
      window.admit = () => out.push('admit'); window.askAdmit = () => out.push('ask');
      const hello = (m) => { S.admitted = S.helloSeen = false; onData({ type: 'hello', name: 'Stark', ...m }); };
      const tok = getToken();
      hello({ token: tok }); // açar "yalnız sübut" rejimindədir: çılpaq açar kiminsə əlinə keçmiş ola bilər
      setToken(tok, false);
      hello({ token: tok });
      hello({ token: 'f'.repeat(32) });
      const trusted = !S.peerFp;
      setToken(tok, true);
      [window.admit, window.askAdmit] = real;
      Object.assign(S, { admitted: keep.adm, helloSeen: keep.seen, peerFp: keep.fp, peerName: keep.name });
      return { out: out.join(), trusted };
    });
    ok(r.out === 'ask,admit,ask', `Köhnə proqram: ilk dəfə təsdiq, sonra öz açarı ilə tanınır; "sübut" rejimindəki açar çılpaq qəbul edilmir (${r.out})`);
    ok(r.trusted, 'Köhnə proqramın zəngləri barmaq izi tələb olunmadan işləyir');
  });

  await t('başqa otaq sahibi', async () => {
    await B.evaluate(() => { S.fullTries = 1; }); // əvvəl bir dəfə "otaq doludur" cavabı alıb
    await A.context().close();
    await B.waitForFunction(() => S.role === 'host' && !S.conn, null, { timeout: 60000 });
    ok(await B.evaluate(() => el.phTitle.textContent === 'Partnyor gözlənilir' && !el.phCode.classList.contains('hidden')), 'Otaq sahibi olan adam "Otaq doludur" yox, otaq kodunu görür');
    const store = await B.evaluate(() => JSON.stringify(localStorage));
    await B.context().close();
    const X = await mk('Hacı'); // eyni adla başqa kompüter (açarı bilmir)
    await X.waitForFunction(() => S.role === 'host', null, { timeout: 40000 });
    const ctx = await b.newContext({ viewport: { width: 1280, height: 720 } });
    await ctx.addInitScript((s) => { for (const [k, v] of Object.entries(JSON.parse(s))) localStorage.setItem(k, v); }, store);
    B = await open('Stark', ctx);
    await B.click('#joinBtn');
    await X.waitForSelector('#admit:not(.hidden)', { timeout: 25000 });
    const had = await B.evaluate(() => getToken());
    await X.click('#admitYes');
    await B.waitForFunction(() => /əvvəlki partnyorun kompüterindən qoşulmayıb/.test(el.messages.textContent), null, { timeout: 25000 });
    ok(true, 'Otağı başqa kompüter tutubsa, qonaq xəbərdar edilir');
    ok(await B.evaluate((h) => getToken() === h && tokenSafe(), had), 'Sübutsuz otaq sahibi yaddakı açarı dərhal əvəz etmir');
    // SDP-də iki fərqli barmaq izi: sübut hesablana bilmir — bu da xəbərdarlıqdır, susmaq deyil
    const r = await B.evaluate(async (h) => {
      el.messages.replaceChildren();
      const conn = S.conn, rd = conn.peerConnection.remoteDescription.sdp;
      const fake = { peerConnection: { localDescription: conn.peerConnection.localDescription, remoteDescription: { sdp: `${rd}a=fingerprint:sha-256 AA:BB\r\n` } } };
      S.conn = fake;
      await takeToken(fake, { type: 'welcome', token: 'f'.repeat(32), fp: false });
      S.conn = conn;
      const out = { warned: /əvvəlki partnyorun/.test(el.messages.textContent), kept: getToken() === h && tokenSafe() };
      acceptHost(fake, 'f'.repeat(32), false);
      out.gone = getToken() === h; // bağlantı dəyişib: köhnənin açarı yazılmır
      acceptHost(conn, 'e'.repeat(32), true);
      out.stay = getToken() === 'e'.repeat(32) && tokenSafe();
      return out;
    }, had);
    ok(r.warned && r.kept && r.gone && r.stay, `İki barmaq izi xəbərdarlıq verir; açar yalnız otaqda qalandan sonra dəyişir ${JSON.stringify(r)}`);
  });

  await b.close();
  done();
})().catch((e) => { console.error(e); process.exit(1); });
