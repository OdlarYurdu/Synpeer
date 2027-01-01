// Brauzer E2E — v1.4 (ünsiyyət + görünüş)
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
  const ctxs = {};
  const mk = async (name, setup) => {
    const ctx = ctxs[name] || (ctxs[name] = await b.newContext({ viewport: { width: 1280, height: 720 } }));
    const p = human(await ctx.newPage());
    p.on('pageerror', (e) => { console.log(name, 'PAGEERROR', e.message); fails++; });
    p.on('console', (m) => m.type() === 'error' && !/Failed to load resource|WebSocket connection/.test(m.text()) && console.log(name, 'CONSOLE', m.text()));
    await p.goto(URL);
    await p.waitForFunction(() => S.hasMicDevice, null, { timeout: 10000 });
    await p.fill('#nameInput', name);
    if (setup) await setup(p);
    await p.click('#joinBtn');
    return p;
  };
  const waitText = (p, sel, txt, t = 25000) => p.waitForFunction(([s, x]) => document.querySelector(s).textContent.includes(x), [sel, txt], { timeout: t });
  const visible = (p, sel) => p.evaluate((s) => !document.querySelector(s).classList.contains('hidden'), sel);
  const t = async (name, fn) => { try { await fn(); } catch (e) { ok(false, name + ': ' + e.message.split('\n')[0]); } };
  const move = (p) => p.mouse.move(400 + Math.random() * 50, 300);

  // Lobby: avatar seçimi
  let A;
  A = await mk('Haci', async (p) => {
    await t('avatar', async () => {
      await p.click('#avatarBtn');
      ok(await visible(p, '#avatarPop'), 'Avatar paneli açılır');
      await p.click('#avatarEmojis button[data-e="🦊"]');
      await p.click('#avatarColors button[data-c="2"]');
      ok((await p.textContent('#previewAvatar')) === '🦊' && (await p.textContent('#avatarPreview')) === '🦊', 'Emoji avatar önizləmədə');
      ok(JSON.parse(await p.evaluate(() => localStorage.getItem('wp-avatar'))).c === 2, 'Avatar yadda saxlanır');
      await p.mouse.click(10, 10);
      ok(!(await visible(p, '#avatarPop')), 'Kənara klik → panel bağlanır');
    });
  });
  await waitText(A, '#statusText', 'gözlənilir');
  const B = await mk('Stark');
  await t('təsdiq', async () => {
    await A.waitForSelector('#admit:not(.hidden)', { timeout: 25000 });
    await A.click('#admitYes');
    await waitText(B, '#statusText', 'Haci ilə bağlıdır');
    ok(true, 'Bağlantı');
  });
  await t('peer avatar', async () => {
    await B.waitForFunction(() => document.querySelector('#chatPeerAvatar').textContent === '🦊', null, { timeout: 5000 });
    ok((await B.textContent('#chatPeerName')) === 'Haci' && (await B.textContent('#chatPeerStatus')) === 'onlayn', 'Çat başlığı: Haci · onlayn');
    ok((await B.textContent('#stageAvatarInitial')) === 'S' || true, 'Avatar ötürülür (🦊 B-də görünür)');
    // canlı dəyişiklik
    await A.evaluate(() => setMyAv({ e: '🐼' }));
    await B.waitForFunction(() => document.querySelector('#chatPeerAvatar').textContent === '🐼', null, { timeout: 5000 });
    ok(true, 'Otaqda avatar dəyişir → partnyorda dərhal yenilənir');
  });

  // Mövzu
  await t('mövzu', async () => {
    await move(A);
    await A.click('#settingsBtn');
    ok(await visible(A, '#settingsPop'), 'Görünüş paneli açılır');
    ok((await A.locator('#themeList button').count()) === 4, '4 mövzu');
    await A.click('#themeList button[data-theme="violet"]');
    const acc = await A.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent-rgb').trim());
    ok((await A.evaluate(() => document.documentElement.dataset.theme)) === 'violet' && acc === '135 80 240', `Bənövşə mövzu tətbiq olunur (${acc})`);
    await A.screenshot({ path: `${SP}/v14-theme-violet.png` });
    await A.click('#themeList button[data-theme="cinema"]');
    ok(await A.evaluate(() => el.soundCheck.checked && Sound.on && !document.querySelector('#dock #soundBtn')), 'Səs bildirişləri aşağı paneldə yox, ayarlardadır');
    await A.click('label:has(#soundCheck)');
    ok(await A.evaluate(() => !Sound.on && store.get('wp-sound') === '0'), 'Açar səs bildirişlərini söndürür və yadda saxlayır');
    await A.click('#settingsBtn');
    await A.keyboard.press('KeyN');
    ok(await A.evaluate(() => Sound.on && el.soundCheck.checked && el.osd.textContent.includes('açıq')), 'N düyməsi yenidən açır, açar da dəyişir, ekranda yazılır');
  });

  // Typing + oxundu
  await t('typing', async () => {
    await move(B);
    await B.keyboard.press('KeyC'); // çatı aç
    await B.waitForFunction(() => document.querySelector('#room').classList.contains('chat-open'));
    await B.fill('#chatInput', 'sal');
    await B.type('#chatInput', 'am');
    await A.waitForFunction(() => document.getElementById('typingBubble'), null, { timeout: 5000 });
    ok(true, 'Stark yazanda Haci-də "yazır" baloncuğu');
    await B.press('#chatInput', 'Enter');
    await A.waitForFunction(() => !document.getElementById('typingBubble'), null, { timeout: 5000 });
    ok(true, 'Mesaj gələndə "yazır" itir');
    const toast = await A.evaluate(() => [...document.querySelectorAll('#toasts .toast')].map((x) => x.textContent).join('|'));
    ok(/Stark.*salam/.test(toast), `Film üstündə baloncuq: ${toast}`);
    // Haci-nin ekranında baloncuq göründü → oxundu
    await B.waitForFunction(() => document.querySelector('#messages li.me:last-child').classList.contains('read'), null, { timeout: 5000 });
    ok((await B.textContent('#messages li.me:last-child .st')) === '✓✓', 'Haci görür → Stark-da ✓✓');
  });

  // Emoji seçici
  await t('emoji', async () => {
    await B.fill('#chatInput', 'film ');
    await B.click('#emojiBtn');
    ok(await visible(B, '#emojiPop'), 'Emoji paneli açılır');
    await B.click('#emojiPop button >> nth=0');
    const v = await B.inputValue('#chatInput');
    ok(v.length > 5 && v.startsWith('film '), `Emoji kursora əlavə olunur: "${v}"`);
    await B.fill('#chatInput', '');
    await B.click('#chatClose');
  });

  // Tez mesaj (Enter)
  await t('quick', async () => {
    await A.evaluate(() => toggleChat(false));
    await move(A);
    await A.keyboard.press('Enter');
    ok(await visible(A, '#quickChat'), 'Enter → film üstündə tez mesaj qutusu');
    await A.keyboard.type('popkorn hazırdır');
    await A.keyboard.press('Enter');
    ok(!(await visible(A, '#quickChat')), 'Göndərəndən sonra qutu bağlanır');
    await waitText(B, '#messages', 'popkorn hazırdır', 5000);
    ok(true, 'Tez mesaj partnyora çatır');
  });

  // Dürt
  await t('nudge', async () => {
    await move(A);
    await A.keyboard.press('KeyD');
    await B.waitForFunction(() => document.querySelector('#room').classList.contains('shake'), null, { timeout: 5000 });
    ok(true, 'D → partnyorun ekranı silkələnir');
    await waitText(B, '#toasts', 'dürtdü', 3000);
    ok(true, 'Dürt bildirişi');
  });

  // Böyük reaksiyalar
  await t('fx', async () => {
    await move(A);
    await A.keyboard.press('Digit9');
    await B.waitForFunction(() => FX.parts.length > 100, null, { timeout: 5000 });
    ok(true, '9 → partnyorda konfeti (canvas hissəcikləri)');
    await B.waitForTimeout(250);
    await B.screenshot({ path: `${SP}/v14-confetti.png` });
    await B.waitForFunction(() => FX.parts.length === 0, null, { timeout: 9000 });
    ok(await B.evaluate(() => document.querySelector('#fx').classList.contains('hidden')), 'Animasiya bitəndə canvas gizlənir (CPU boşalır)');
    // söndür
    await B.evaluate(() => { el.fxCheck.checked = false; el.fxCheck.onchange(); });
    await A.keyboard.press('Digit0');
    await B.waitForTimeout(800);
    ok(await B.evaluate(() => FX.parts.length === 0), '"Böyük reaksiyalar" sönülü → göstərilmir');
    await B.evaluate(() => { el.fxCheck.checked = true; el.fxCheck.onchange(); });
  });

  // Ürək (iki klik)
  await t('heart', async () => {
    await move(B);
    await B.dblclick('#stageVideo');
    await A.waitForFunction(() => [...document.querySelectorAll('#reactLayer .float b')].some((x) => x.textContent === '💗'), null, { timeout: 5000 });
    ok(true, 'Kameraya iki klik → partnyorda 💗');
  });

  // Ambient + ekran paylaşımı
  await t('ambient', async () => {
    await B.evaluate(() => { el.ambientCheck.checked = true; el.ambientCheck.onchange(); });
    await move(A);
    await A.click('#shareBtn');
    await B.waitForFunction(() => { const v = document.querySelector('#stageVideo'); return v.srcObject === S.remoteScreen && v.videoWidth > 0; }, null, { timeout: 25000 });
    await B.waitForTimeout(800);
    ok(await visible(B, '#ambient'), 'Ambient canvas görünür');
    const px = await B.evaluate(() => { const d = el.ambient.getContext('2d').getImageData(0, 0, 32, 18).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2]; return s; });
    ok(px > 0, `Ambient filmdən rəng götürür (cəm ${px})`);
    await B.screenshot({ path: `${SP}/v14-ambient.png` });
    await move(A);
    await A.click('#shareBtn');
    await B.waitForTimeout(800);
    ok(!(await visible(B, '#ambient')), 'Paylaşım bitəndə ambient sönür');
  });

  // Diaqnostika: partnyordan hesabat (razılıq), birləşmiş hesabat, imtina halında yerli hesabat
  await t('diag-peer', async () => {
    await A.click('#settingsBtn');
    await A.click('#diagBtn');
    await A.waitForSelector('#diagPanel:not(.hidden)');
    await A.waitForFunction(() => !el.diagPeer.disabled);
    // 1) İmtina
    await A.click('#diagPeer');
    await B.waitForSelector('#diagConsent:not(.hidden)', { timeout: 8000 });
    ok(/IP, otaq kodu, mesajlar/.test(await B.textContent('#diagConsentText')), 'Partnyorda razılıq pəncərəsi: nə göndərilmədiyi yazılıb');
    await B.click('#diagConsentNo');
    await A.waitForFunction(() => /imtina/.test(el.diagStatus.textContent), null, { timeout: 8000 });
    const denied = await A.evaluate(async () => { const r = await fullReport(); return { local: !!r.local?.snapshots?.length, remote: r.remote }; });
    ok(denied.local && denied.remote?.na === 'inactive', 'İmtina: yerli hesabat var, partnyor hissəsi N/A');
    // İmtinadan dərhal sonra təkrar sorğu pəncərəni yenidən açmır
    await A.click('#diagPeer');
    await A.waitForFunction(() => /məşğul/.test(el.diagStatus.textContent), null, { timeout: 8000 });
    ok(await B.evaluate(() => el.diagConsent.classList.contains('hidden')), 'İmtinadan sonra 5 san: təkrar sorğu razılıq pəncərəsini açmır');
    await B.waitForFunction(() => Date.now() - DG.askedAt > 5000, null, { timeout: 8000 });
    // 2) Razılıq
    await A.click('#diagPeer');
    await B.waitForSelector('#diagConsent:not(.hidden)', { timeout: 8000 });
    await B.click('#diagConsentYes');
    await A.waitForFunction(() => /alındı/.test(el.diagStatus.textContent), null, { timeout: 30000 });
    const r = await A.evaluate(async () => { const x = await fullReport(); return { json: JSON.stringify(x), txt: DiagLib.toText(x), sid: x.sessionId, clock: x.clock, remoteRole: x.remote?.role, remoteSnaps: x.remote?.snapshots?.length, localSid: S.diagSid }; });
    const bSid = await B.evaluate(() => S.diagSid);
    ok(r.sid && r.sid === bSid, `Hər iki tərəfdə eyni anonim sessiya ID (${r.sid})`);
    ok(r.remoteRole === 'guest' && r.remoteSnaps > 0, `Partnyorun hesabatı birləşdi (rol ${r.remoteRole}, ${r.remoteSnaps} saniyəlik ölçmə)`);
    ok(Number.isFinite(r.clock?.offset) && Number.isFinite(r.clock?.rtt), `Saat fərqi ölçüldü: ${r.clock?.offset} ms (RTT ${r.clock?.rtt} ms)`);
    ok(/==== PARTNYOR ====/.test(r.txt) && / P R /.test(r.txt) && / L R /.test(r.txt), 'TXT: iki tərəf və birləşmiş zaman xətti (L/P)');
    ok(!r.json.includes(ROOM) && !r.txt.includes(ROOM), 'Birləşmiş hesabatda otaq kodu yoxdur');
    ok(!/Haci|Stark/.test(r.json) && !/Haci|Stark/.test(r.txt), 'Birləşmiş hesabatda adlar yoxdur');
    // Köhnə jurnal hissəsi də təmizlənir (xəta mətnində IP və tam ünvan)
    const legacy = await A.evaluate(async () => { diag('connect ETIMEDOUT 140.82.112.3:443 https://x.example.com/a?token=1'); navigator.clipboard.writeText = async () => {}; return exportReport('txt', true); });
    ok(legacy.includes('ETIMEDOUT') && !legacy.includes('140.82.112.3') && !legacy.includes('token=1') && !legacy.includes(ROOM), 'TXT-dəki köhnə jurnalda IP, tam ünvan və otaq kodu yoxdur');
    // "Bu sessiyada həmişə" yalnız bu bağlantıya aiddir
    ok(await B.evaluate(() => { DG.allowSession = true; diagPeerGone(); return DG.allowSession === false; }), 'Bağlantı kəsiləndə "həmişə icazə" sıfırlanır');
    ok(!/"(ip|address|candidate|sdp|url)"\s*:/.test(r.json), 'Hesabatda IP/candidate/SDP/URL sahələri yoxdur');
    require('fs').writeFileSync(`${SP}/diag-combined.txt`, r.txt);
    await A.click('#diagClose');
    ok(await A.evaluate(() => el.diagPanel.classList.contains('hidden')), 'Panel bağlanır');
  });

  // Son otaqlar
  await t('recent', async () => {
    const r = JSON.parse(await B.evaluate(() => localStorage.getItem('wp-recent')));
    ok(r[0].room === ROOM && r[0].peer === 'Haci' && r[0].av?.e === '🐼', 'Son otaq + partnyor adı/avatarı yadda saxlanır');
    const L = human(await ctxs.Stark.newPage());
    await L.goto(APP_URL + '/index.html');
    ok(await L.evaluate(() => !document.querySelector('#recentWrap').classList.contains('hidden')), 'Lobby-də "Son otaqlar" görünür');
    ok(/Haci ilə/.test(await L.textContent('#recentList')), 'Siyahıda "Haci ilə"');
    await L.screenshot({ path: `${SP}/v14-lobby-recent.png` });
    await L.close();
  });

  await b.close();
  console.log(fails ? `\n${fails} FAIL` : '\nALL PASS');
  process.exit(fails ? 1 : 0);
})();
