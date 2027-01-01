// Birgə izləmə: iki tərəf birlikdə (simulyasiya) — kim nə edirsə etsin, heç kim həmişəlik gözləmir və heç kimin
// səhifəsi özündən xəbərsiz dəyişmir
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const mk = require('./sync-sim');
const Y1 = 'https://www.youtube.com/watch?v=aaaaaaaaaaa', Y2 = 'https://www.youtube.com/watch?v=bbbbbbbbbbb';
const Y3 = 'https://www.youtube.com/watch?v=ccccccccccc';
const F = 'https://film.example/a', G = 'https://second.example/b', IP = 'http://93.184.216.34/a';
const films = () => ({ [Y1]: { d: 600 }, [Y2]: { d: 700 }, [Y3]: { d: 800 }, [F]: { d: 5000 }, [F + '?ep=1']: { d: 5000 }, [F + '?ep=2']: { d: 4000 }, [F + '?ep=3']: { d: 5040 }, [G]: { d: 4000 }, [IP]: { d: 5000 } });
async function start(url = Y1, f = films()) {
  const s = mk(f);
  s.connect();
  await s.run(2000);
  s.A.x(`startWatch('${url}')`);
  await s.run(3000);
  if (url !== Y1) s.B.x('el.watchYes.onclick()');
  await s.run(9000);
  await together(s, 'başlanğıc');
  return s;
}
const t = (x) => x.view?.video?.currentTime;
const asked = (x) => !x.els.watchAsk?.classList.contains('hidden') && !!x.x('Y.ask');
async function together(s, why) {
  assert.ok(await s.A.moving(), `${why}: sahibdə film getmir — ${s.A.st()}`);
  assert.ok(await s.B.moving(), `${why}: qonaqda film getmir — ${s.B.st()}`);
  assert.ok(Math.abs(t(s.A) - t(s.B)) < 0.03, `${why}: fərq ${t(s.A) - t(s.B)}`);
}

test('sahib filmi bağlayıb başqasını açır → birlikdə davam', async () => {
  const s = await start();
  s.A.x('syncClose()');
  await s.run(3000);
  assert.ok(s.B.view.video.paused, 'sahib çıxdı → qonaqda dayanır');
  s.A.x(`startWatch('${Y2}')`);
  await s.run(12000);
  await together(s, 'ikinci film');
});
test('qonaq çıxıb: əlaqə qırılıb-qayıdanda və ya film yenidən açılanda sahib onu gözləyib donmur', async () => {
  let s = await start();
  s.B.x('syncClose()');
  await s.run(2000);
  s.drop();
  await s.run(2000);
  s.connect();
  await s.run(5000);
  assert.ok(await s.A.moving(), s.A.st());
  assert.strictEqual(s.B.view, null, 'qonaq geri çağırılmır');
  s = await start();
  s.B.x('syncClose()'); await s.run(1000);
  s.A.x('syncClose()'); await s.run(1000);
  s.A.x(`startWatch('${Y1}')`);
  await s.run(15000);
  assert.ok(await s.A.moving(), s.A.st());
  assert.strictEqual(s.B.view, null);
});
test('qonaq çıxıb başqa sayta baxır: sahibin əmrləri onun səhifəsini dəyişmir, yeni video isə soruşulur', async () => {
  const s = await start();
  s.B.x('syncClose()'); await s.run(1000);
  s.B.x(`startWatch('https://other.example/cat')`); await s.run(5000);
  s.A.x("syncCmd('pause')"); await s.run(3000);
  assert.strictEqual(s.B.view.url, 'https://other.example/cat');
  s.A.nav(Y2, true); await s.run(3000);
  assert.ok(asked(s.B) && s.B.view.url === 'https://other.example/cat', 'YouTube olsa da soruşulur');
  s.B.x('el.watchNo.onclick()'); await s.run(8000);
  assert.strictEqual(s.B.view.url, 'https://other.example/cat');
  assert.ok(await s.A.moving(), s.A.st());
});
test('IP ünvanı partnyorda açılmır: hər iki tərəfdə film tək davam edir', async () => {
  let s = mk(films());
  s.connect(); await s.run(2000);
  s.A.x(`startWatch('${IP}')`); await s.run(10000);
  assert.ok(await s.A.moving(), s.A.st());
  assert.strictEqual(s.B.view, null);
  s = mk(films());
  s.connect(); await s.run(2000);
  s.B.x(`startWatch('${IP}')`); await s.run(10000);
  assert.ok(await s.B.moving(), s.B.st());
  assert.strictEqual(s.A.view, null);
  assert.ok(s.B.log.some((x) => x[0] === 'sys' && /adi sayt/.test(x[2])), 'səbəb yazılır');
});
test('saytın öz zolağı ilə sarıma yavaş internetdə də itmir', async () => {
  for (const who of ['A', 'B']) for (const seekMs of [60, 600, 1500]) {
    const f = films(); f[Y1].seekMs = seekMs;
    const s = await start(Y1, f);
    s[who].view.active = true;
    s[who].view.video.currentTime = 300;
    await s.run(5000); s[who].view.active = false; await s.run(3000);
    assert.ok(t(s.A) > 300, `${who} ${seekMs} ms: ${t(s.A)}`);
    await together(s, `${who} ${seekMs}`);
  }
});
test('internet birdən ölür: sahib tək qabağa getmir, qayıdanda eyni yerdən davam', async () => {
  const s = await start();
  const at = t(s.A);
  s.A.dead = s.B.dead = true;
  await s.run(15000);
  s.drop();
  await s.run(20000);
  assert.ok(s.A.view.video.paused && s.B.view.video.paused);
  assert.ok(t(s.A) - at < 6, `sahib ${t(s.A) - at} san qabağa gedib`);
  s.A.dead = s.B.dead = false;
  s.connect(); await s.run(2000);
  s.B.x("syncCmd('play')"); await s.run(4000);
  await together(s, 'qayıdış');
});
test('ünvan zolağında Enter (eyni video) və səhifənin yenilənməsi filmi dondurmur', async () => {
  for (const who of ['A', 'B']) for (const url of [Y1, F]) {
    const s = await start(url);
    await s.run(20000);
    s[who].x(`Y.user = true; Y.match = false; syncView('${url}')`);
    await s.run(10000);
    await together(s, who + ' ' + url);
    assert.ok(t(s.A) > 20, 'əvvəldən başlamır');
  }
});
test('filmin sonundan o yana sarıma hər ikisini sonda dayandırır, ▶ əvvəldən başladır', async () => {
  const s = await start();
  s.A.x("syncCmd('seekTo', 595)"); await s.run(1500);
  s.B.x("syncCmd('seek', 10)"); await s.run(10000);
  assert.ok(s.A.view.video.paused && s.B.view.video.paused && t(s.A) > 598 && s.A.x('Y.T.hold') === null, s.A.st());
  s.B.x("syncCmd('toggle')"); await s.run(4000);
  await together(s, 'əvvəldən');
  assert.ok(t(s.A) < 20);
});
test('uzun treylerdən sonra əsl film: ikisi birlikdə davam edir; yalnız birində reklamdırsa, o biri gözləyir', async () => {
  let s = await start(F);
  for (const x of [s.A, s.B]) x.view.video.setD(6100);
  await s.run(20000);
  await together(s, 'film');
  assert.strictEqual(s.A.x('Y.T.hold'), null, 'xətt yeni filmə keçib');
  assert.strictEqual(s.A.x('Y.T.d'), 6100);
  s = await start(F);
  s.B.view.video.setD(20); // reklam çarxı
  await s.run(4000);
  assert.ok(s.A.view.video.paused, 'sahib gözləyir');
  s.B.view.video.setD(5000);
  await s.run(5000);
  await together(s, 'reklamdan sonra');
});
test('sayt ünvanını özü dəyişir: film əvvəldən başlamır; başqa seriyadırsa, hər ikisində açılır', async () => {
  const s = await start(F);
  await s.run(30000);
  s.A.navInPage(F + '?ep=1');
  await s.run(6000);
  await together(s, 'eyni film');
  assert.ok(t(s.A) > 30);
  s.A.view.url = F + '?ep=2'; s.A.view.video.setD(4000);
  s.A.navInPage(F + '?ep=2');
  await s.run(15000);
  assert.strictEqual(s.B.view.url, F + '?ep=2');
  await together(s, 'yeni seriya');
});
test('bir tərəfdə pleyer oynamırsa, o biri tək qabağa getmir', async () => {
  const s = await start();
  const v = s.B.view.video;
  v.pause(); v.play = () => Promise.reject(new Error('AbortError'));
  await s.run(20000);
  assert.ok(Math.abs(t(s.A) - t(s.B)) < 5, `${t(s.A)} / ${t(s.B)}`);
});
test('sahib qonağın təklifinə "Yox" deyir: öz filmi davam edir, qonaq seçdiyini tək izləyir', async () => {
  const s = await start(F);
  s.B.nav(G, true); await s.run(5000);
  assert.ok(asked(s.A));
  s.A.x('el.watchNo.onclick()'); await s.run(6000);
  assert.strictEqual(s.A.view.url, F);
  assert.ok(await s.A.moving(), s.A.st());
  assert.ok(await s.B.moving(), s.B.st());
  // Sonra yeni video seçəndə yenidən birgə
  s.A.nav(Y1, true); await s.run(4000);
  if (asked(s.B)) s.B.x('el.watchYes.onclick()');
  await s.run(8000);
  await together(s, 'yenidən birgə');
});
test('köhnə proqramlı partnyor: qonaq tək izləyə bilir', async () => {
  const s = mk(films());
  s.B.S.admitted = true; s.B.link = s.A;
  s.B.x(`startWatch('${Y1}')`); await s.run(8000);
  assert.ok(await s.B.moving(), s.B.st());
});
const opens = (s) => [...s.A.log, ...s.B.log].filter((x) => x[0] === 'open').length;
test('hər iki tərəf eyni anda fərqli video seçir: birində razılaşırlar', async () => {
  const s = await start();
  s.A.nav(Y2, true); s.B.nav(Y3, true);
  await s.run(20000);
  assert.strictEqual(s.A.view.url, s.B.view.url);
  await together(s, 'razılaşma');
  const n = opens(s);
  await s.run(20000);
  assert.strictEqual(opens(s), n, 'səhifələr dövr etmir');
});
test('sual açıq qalanda sahib fikrini dəyişir: köhnə sual bağlanır, cavabı birgə filmi pozmur', async () => {
  for (const btn of ['watchYes', 'watchNo']) {
    const s = await start();
    s.A.nav(G, true); await s.run(4000);
    assert.ok(asked(s.B), 'əvvəlcə soruşulur');
    s.A.nav(Y1, true); await s.run(5000);
    assert.ok(!asked(s.B), 'köhnə sual bağlanıb');
    s.B.x(`el.${btn}.onclick()`); await s.run(10000);
    await together(s, btn);
  }
  const s = await start();
  s.B.nav(G, true); await s.run(4000);
  assert.ok(asked(s.A));
  s.A.nav(Y2, true); await s.run(8000);
  assert.ok(!asked(s.A));
  s.A.x('el.watchNo.onclick()'); await s.run(4000);
  await together(s, 'sahibin öz seçimi');
});
test('tək izləyən qonağın filmi əlaqə qayıdanda dayanmır və soruşmadan əvəz olunmur', async () => {
  const s = await start(F);
  s.B.nav(G, true); await s.run(5000);
  s.A.x('el.watchNo.onclick()'); await s.run(6000);
  s.drop(); await s.run(3000);
  s.connect(); await s.run(6000);
  assert.strictEqual(s.B.view.url, G);
  assert.ok(await s.B.moving(), s.B.st());
  assert.ok(asked(s.B), 'sahibin filmi təklif olunur');
  s.B.x('el.watchYes.onclick()'); await s.run(10000);
  await together(s, 'razı olandan sonra');
});
test('ünvan səhifə yenilənmədən dəyişir, yeni film gec başlayır: yenə hər ikisində açılır', async () => {
  for (const who of ['A', 'B']) {
    const s = await start(F);
    await s.run(5000);
    s[who].view.url = F + '?ep=2'; s[who].view.video.setD(20);
    s[who].navInPage(F + '?ep=2'); await s.run(25000);
    s[who].view.video.setD(4000); await s.run(15000);
    assert.strictEqual(s.A.view.url, F + '?ep=2', who);
    assert.strictEqual(s.B.view.url, F + '?ep=2', who);
    await together(s, 'yeni film ' + who);
  }
});
test('eyni filmin bir az fərqli nüsxəsi və saytın öz ünvan dəyişikliyi səhifələri dövr etdirmir', async () => {
  const s = await start(F);
  s.B.view.video.setD(5004); await s.run(3000);
  const n = opens(s);
  s.B.navInPage(F + '?ep=1'); await s.run(3000);
  s.A.navInPage(F + '?ep=1'); await s.run(20000);
  assert.strictEqual(opens(s), n);
  await together(s, 'eyni film');
  assert.ok(t(s.A) > 25);
});
test('dəyişmiş ünvanda Enter: film əvvəldən başlamır', async () => {
  const s = await start(F);
  await s.run(20000);
  s.A.navInPage(F + '?ep=1'); await s.run(3000);
  s.A.x(`Y.user = true; Y.match = false; syncView('${F}?ep=1')`); await s.run(10000);
  await together(s, 'Enter');
  assert.ok(t(s.A) > 20, String(t(s.A)));
});
test('təklif cavab gözləyərkən verilən əmr onu itirmir: "Yox"dan sonra video tək oynayır', async () => {
  const s = await start();
  s.A.x("Y.user = true; Y.match = false; syncView('https://cat.example/x')"); await s.run(2000);
  s.B.nav(Y2, true); await s.run(2000);
  assert.ok(asked(s.A));
  s.B.x("syncCmd('pause')"); await s.run(1000);
  s.A.x('el.watchNo.onclick()'); await s.run(8000);
  assert.strictEqual(s.B.view.url, Y2);
  assert.ok(await s.B.moving(), s.B.st());
});
test('qonaq çıxdığı anda sahib yeni film açır, qonaq "Aç" deyir: yenidən birlikdə', async () => {
  const s = await start();
  s.A.nav(G, true); await s.run(20); // film tapılıb göndərilir
  while (!s.A.log.some((x) => x[2] === 'sy-line' && s.A.x('Y.T.url') === G)) await s.run(20);
  s.B.x('syncClose()'); await s.run(3000);
  assert.ok(asked(s.B));
  s.B.x('el.watchYes.onclick()'); await s.run(15000);
  await together(s, 'qayıdış');
});
test('sayt ünvanını dəyişəndən sonra dublyaj dəyişir (film 3 san uzun): yer itmir', async () => {
  const s = await start(F);
  await s.run(20000);
  s.A.navInPage(F + '?ep=1'); await s.run(40000);
  const n = opens(s);
  s.A.view.video.setD(5003); await s.run(20000);
  assert.strictEqual(opens(s), n);
  await together(s, 'dublyaj');
  assert.ok(t(s.A) > 70, String(t(s.A)));
});
test('mini-pleyer: köhnə film oynayarkən yeni səhifə açılır, yeni film xeyli sonra başlayır', async () => {
  const s = await start(F);
  s.A.view.url = F + '?ep=2';
  s.A.navInPage(F + '?ep=2'); await s.run(40000);
  s.A.view.video.setD(4000); await s.run(15000);
  assert.strictEqual(s.B.view.url, F + '?ep=2');
  await together(s, 'yeni film');
});
test('başqa seriyaya baxıb qayıdandan sonra həmin seriya yenidən açılır: hər ikisində dəyişir', async () => {
  const s = await start(F);
  const go = async (url, d, ms) => { s.A.view.url = url; if (d) s.A.view.video.setD(d); s.A.navInPage(url); await s.run(ms); };
  await s.run(5000);
  await go(F + '?ep=3', 0, 3000); // yalnız baxır, köhnə film oynayır
  await go(F, 0, 20000);
  await go(F + '?ep=3', 5040, 15000); // uzunluq fərqi 2 %-dən azdır
  assert.strictEqual(s.B.view.url, F + '?ep=3');
  await together(s, 'seriya');
});
test('əlaqə qayıdan anda seçilən video köhnə filmlə əvəz olunmur', async () => {
  const s = await start();
  s.drop(); await s.run(2000);
  s.A.x('syncClose()'); await s.run(1000);
  s.connect(); s.B.nav(Y2, true);
  await s.run(5000);
  if (asked(s.A)) s.A.x('el.watchYes.onclick()');
  await s.run(12000);
  assert.strictEqual(s.A.view?.url, Y2, s.A.st());
  await together(s, 'yeni video');
});

// ---------- 2.1.7 ----------
test('pleyer oynamaqdan imtina edir: o biri tərəf eyni saniyələrə dövrə baxmır, səbəb və "Onsuz davam et" görünür', async () => {
  for (const [bad, good] of [['B', 'A'], ['A', 'B']]) {
    const s = await start();
    const v = s[bad].view.video, play = v.play;
    v.pause(); v.play = () => Promise.reject(new Error('NotAllowedError'));
    await s.run(25000);
    const from = t(s[good]);
    await s.run(10000);
    assert.ok(s[good].view.video.paused && Math.abs(t(s[good]) - from) < 0.05, `${good} dövrə baxır: ${from} → ${t(s[good])}`);
    assert.ok(s[good].skipShown(), `${good}: düymə görünmür — ${s[good].st()}`);
    assert.match(s[good].x('syncText()'), /oynamır/);
    s[good].x('syncSkip()'); await s.run(20000);
    assert.ok(t(s[good]) - from > 10, `${good} onsuz davam etmir: ${s[good].st()}`);
    // Pleyer işə düşəndə yenidən birlikdə
    v.play = play;
    s[bad].x("syncCmd('pause')"); await s.run(1000); s[bad].x("syncCmd('play')");
    await s.run(15000);
    await together(s, `${bad} qayıdıb`);
  }
});
test('film dayanmış pleyerdə ▶ basılanda davam edir', async () => {
  const s = await start();
  const v = s.B.view.video, play = v.play;
  v.pause(); v.play = () => Promise.reject(new Error('NotAllowedError'));
  await s.run(25000);
  v.play = play;
  s.B.x("syncCmd('play')"); await s.run(8000);
  await together(s, '▶');
});
test('filmin sonunda sayt başqa səhifəyə keçir, istifadəçi Geri basır: film əvvəldən başlamır və heç kim ayrılmır', async () => {
  for (const who of ['A', 'B']) {
    const s = await start(F);
    s.A.x("syncCmd('seekTo', 4900)"); await s.run(4000);
    await together(s, 'sona yaxın');
    s[who].nav('https://film.example/next', false); await s.run(900);
    s[who].nav(F, true); await s.run(15000);
    assert.ok(t(s.A) > 4900 && t(s.B) > 4900, `${who}: ${s.A.st()} ${s.B.st()}`);
    await together(s, `${who} Geri`);
  }
});
test('otaq sahibi təklifə cavab vermir: qonaq 10 saniyədən sonra seçdiyini tək izləyə bilir', async () => {
  const s = await start();
  s.B.nav(G, true); await s.run(5000);
  assert.ok(asked(s.A) && !s.B.skipShown());
  await s.run(9000);
  assert.ok(s.B.skipShown(), s.B.st());
  s.B.x('syncSkip()'); await s.run(4000);
  assert.ok(!asked(s.A), 'sual bağlanır');
  assert.ok(!s.B.muted && await s.B.moving(), s.B.st());
  assert.ok(await s.A.moving(), s.A.st());
});
test('eyni uzunluqlu növbəti seriya: hər ikisi yeni seriyaya keçir; dublyaj dəyişəndə yer itmir', async () => {
  const E1 = F, E2 = 'https://film.example/seriya-2', E0 = 'https://film.example/seriya-1', DUB = 'https://film.example/a?dil=tr';
  for (const who of ['A', 'B']) for (const [from, to, zero] of [[E0, E2, true], [E1, DUB, false]]) {
    const f = { ...films(), [E0]: { d: 1420 }, [E2]: { d: 1420.4 }, [DUB]: { d: 5000.3 } };
    const s = await start(from, f);
    await s.run(40000);
    const pos = t(s.A);
    s[who].view.url = to; s[who].navInPage(to); await s.run(300); s[who].view.video.load(f[to].d);
    await s.run(15000);
    if (asked(s.A)) s.A.x('el.watchYes.onclick()');
    if (asked(s.B)) s.B.x('el.watchYes.onclick()');
    await s.run(5000);
    assert.strictEqual(s.A.view.url, to, who); assert.strictEqual(s.B.view.url, to, who);
    await together(s, `${who} ${to}`);
    assert.ok(zero ? t(s.A) < 30 : t(s.A) > pos, `${to}: ${pos} → ${t(s.A)}`);
  }
});
test('sayt gec qoşulan qonağı başqa ünvana yönləndirir: film hamıda əvvəldən başlamır', async () => {
  const f = { ...films(), [F + '?dil=az']: { d: 5000 } };
  const s = await start(F, f);
  s.B.x('syncClose()'); s.B.x('syncReset()'); await s.run(1000);
  s.drop(); await s.run(1000);
  s.A.x("syncCmd('play')"); await s.run(60000);
  s.B.redirect = { [F]: F + '?dil=az' };
  s.connect(); await s.run(2000);
  if (asked(s.B)) s.B.x('el.watchYes.onclick()');
  await s.run(15000);
  assert.ok(t(s.A) > 60, `əvvəldən başladı: ${t(s.A)}`);
  await together(s, 'yönləndirmə');
});
test('kompüter yuxuya gedib-gəlir: film yuxunun vaxtı qədər irəli sıçramır', async () => {
  const s = mk(films());
  s.A.x(`startWatch('${Y1}')`); await s.run(20000);
  const was = t(s.A);
  s.A.slept += 180000; await s.run(3000);
  assert.ok(s.A.view.video.paused && Math.abs(t(s.A) - was) < 1.5, `${was} → ${t(s.A)}`);
  s.A.x("syncCmd('play')"); await s.run(3000);
  assert.ok(await s.A.moving() && t(s.A) < was + 10, s.A.st());
});
test('tək izləyən sahibdə növbəti seriya: çıxmış partnyor yenidən çağırılmır və film onu gözləmir', async () => {
  const s = await start(F);
  s.B.x('syncClose()'); await s.run(1000);
  s.A.x("syncCmd('play')"); await s.run(2000);
  s.A.x("syncCmd('seekTo', 4900)"); await s.run(3000);
  s.A.nav(G, false); await s.run(12000);
  assert.ok(!asked(s.B));
  assert.ok(await s.A.moving(), s.A.st());
});
test('qonaq → düyməsini iki dəfə tez basır: film 20 saniyə irəli gedir', async () => {
  const s = await start();
  await s.run(5000);
  const was = t(s.B);
  s.B.x("syncCmd('seek', 10)"); await s.run(50); s.B.x("syncCmd('seek', 10)");
  await s.run(4000);
  assert.ok(Math.abs(t(s.A) - was - 20) < 5, `${was} → ${t(s.A)}`);
  await together(s, '+20');
});
test('reklam filmin üstündə ayrıca videoda gedir: film altında oynadılmır, o biri tərəf gözləyir', async () => {
  const s = await start(F);
  const pg = s.B.view, box = { width: 100, height: 100, left: 0, top: 0, right: 100, bottom: 100 };
  pg.video.getBoundingClientRect = () => box;
  const ad = { isConnected: true, paused: false, ended: false, readyState: 4, duration: 20, videoWidth: 1280, getBoundingClientRect: () => box, addEventListener() {}, removeEventListener() {} };
  pg.videos = [pg.video, ad];
  await s.run(6000); // sayt filmi özü dayandırmayıb
  assert.ok(pg.video.paused, 'film reklamın altında oynayır');
  assert.ok(s.A.view.video.paused, 'sahib gözləmir');
  pg.videos = [pg.video]; await s.run(6000);
  await together(s, 'reklamdan sonra');
  for (const [why, x] of [['fonda təkrarlanan', { ...ad, loop: true }], ['görünməyən', { ...ad, checkVisibility: () => false }], ['görüntüsüz yoxlama', { ...ad, videoWidth: 0 }]]) {
    pg.videos = [pg.video, x]; await s.run(5000);
    await together(s, why + ' video reklam deyil');
  }
  pg.videos = [{ ...ad, getBoundingClientRect: () => ({ ...box, width: 90, right: 90 }) }, pg.video]; await s.run(5000);
  await together(s, 'filmin altındakı video reklam deyil');
});
test('partnyordan boş vəziyyət gəlir: göstərici pozulmur', async () => {
  const s = await start();
  s.B.x("onSyncMsg({ type: 'sy-info' })");
  assert.ok(s.B.x('Number.isFinite(Y.theirs.t)'));
});
test('tək izləyən sahib saytda linklə başqa film seçir: çıxmış partnyordan yenidən soruşulur', async () => {
  const s = await start(F);
  s.B.x('syncClose()'); await s.run(1000);
  s.A.x("syncCmd('play')"); await s.run(3000);
  s.A.view.url = F + '?ep=2'; s.A.navInPage(F + '?ep=2'); await s.run(300); s.A.view.video.load(4000);
  await s.run(6000);
  assert.ok(asked(s.B), s.A.st());
});
test('server və ya keyfiyyət dəyişəndə film əvvəldən başlamır', async () => {
  for (const [a, b] of [['?server=1', '?server=2'], ['?quality=720', '?quality=1080']]) for (const who of ['A', 'B']) {
    const f = { ...films(), [F + a]: { d: 5000 }, [F + b]: { d: 5000.2 } };
    const s = await start(F + a, f);
    await s.run(40000);
    s[who].view.url = F + b; s[who].navInPage(F + b); await s.run(300); s[who].view.video.load(5000.2);
    await s.run(20000);
    for (const x of [s.A, s.B]) if (asked(x)) x.x('el.watchYes.onclick()');
    await s.run(5000);
    assert.ok(t(s.A) > 45, `${who} ${b}: ${t(s.A)}`);
    await together(s, `${who} ${b}`);
  }
});
test('eyni yerdə iki ayrı qısa dayanma pleyerin işləmədiyi sayılmır', async () => {
  const s = await start();
  const v = s.B.view.video, play = v.play;
  const stall = async () => {
    s.A.x("syncCmd('seekTo', 100)"); await s.run(500);
    v.pause(); v.play = () => Promise.reject(new Error('AbortError'));
    await s.run(4500); v.play = play; await s.run(8000);
  };
  await stall(); await together(s, 'birinci');
  await s.run(60000);
  await stall(); await together(s, 'ikinci');
});
