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
