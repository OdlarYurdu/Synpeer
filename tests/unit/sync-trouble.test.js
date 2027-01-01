// Birgə izləmə: nəsə alınmayanda (partnyor başqa səhifədədir, pleyer açılmır, film fərqlidir, reklam gedir) — film səbəbsiz
// donmur, səhv yerə düşmür və partnyordan gələn mesaj heç nəyi poza bilmir
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const mk = require('./sync-sim');
const Y1 = 'https://www.youtube.com/watch?v=aaaaaaaaaaa', Y2 = 'https://www.youtube.com/watch?v=bbbbbbbbbbb';
const F = 'https://film.example/a', G = 'https://second.example/b', NONE = 'https://nofilm.example/x', CLIP = 'https://clip.example/c';
const films = () => ({ [Y1]: { d: 3600 }, [Y2]: { d: 900 }, [F]: { d: 5000 }, [F + '?ep=2']: { d: 4000 }, [F + '?ep=same']: { d: 5000 }, [G]: { d: 4000 }, [CLIP]: { d: 40 } });
const t = (x) => x.view?.video?.currentTime;
const asked = (x) => !x.els.watchAsk?.classList.contains('hidden') && !!x.x('Y.ask');
const yes = (x) => { if (asked(x)) x.x('el.watchYes.onclick()'); };
const sys = (x) => x.log.filter((l) => l[0] === 'sys').map((l) => l[2]).join('\n');
async function begin(url, f = films(), own = null) { // own: { A, B } — tərəflərdə fərqli nüsxələr
  const s = mk(f);
  if (own) for (const k of ['A', 'B']) s[k].films = { ...f, ...own[k] };
  s.connect(); await s.run(2000);
  s.A.x(`startWatch('${url}')`); await s.run(3000);
  yes(s.B); await s.run(9000);
  return s;
}
async function together(s, why) {
  assert.ok(await s.A.moving(), `${why}: sahibdə film getmir — ${s.A.st()} / ${s.B.st()}`);
  assert.ok(await s.B.moving(), `${why}: qonaqda film getmir — ${s.B.st()} / ${s.A.st()}`);
  assert.ok(Math.abs(t(s.A) - t(s.B)) < 0.03, `${why}: fərq ${t(s.A) - t(s.B)}`);
}
const start = async (url, f, own) => { const s = await begin(url, f, own); await together(s, 'başlanğıc'); return s; };
const other = (s, x) => (x === s.A ? s.B : s.A);

// ---------- Gözləmə ----------
for (const who of ['A', 'B']) for (const how of ['link', 'ünvan sahəsi']) test(`biri filmsiz səhifəyə keçir (${who}, ${how}): o biri səbəbi görür, tək davam edə bilir, qayıdanda yenidən birlikdə`, async () => {
  const s = await start(F), gone = s[who], stay = other(s, s[who]);
  const go = (url) => (how === 'link' ? gone.nav(url, true) : gone.x(`syncGo('${url}')`));
  go(NONE); await s.run(6000);
  assert.ok(stay.view.video.paused, 'film onu gözləyir');
  assert.match(stay.x('syncText()'), /başqa səhifədədir/);
  assert.match(sys(stay), /başqa səhifəyə keçdi/);
  assert.ok(stay.skipShown(), 'düymə görünür');
  stay.x('syncSkip()'); await s.run(3000);
  assert.ok(await stay.moving(), stay.st());
  assert.ok(!stay.skipShown());
  await s.run(20000);
  assert.ok(await stay.moving(), 'yenidən donmur: ' + stay.st());
  go(F); await s.run(12000);
  await together(s, 'qayıdış');
  assert.ok(t(stay) > 25, 'qayıdan tərəf filmi geri çəkmir');
  assert.strictEqual(s.A.x('Y.skip'), '');
});
test('partnyorda pleyer açılmır: səbəb yazılır, "Onsuz davam et" işləyir; pleyer açılanda özü qoşulur', async () => {
  const s = mk(films());
  s.connect(); await s.run(2000);
  s.B.films = { ...films(), [F]: undefined };
  s.A.x(`startWatch('${F}')`); await s.run(3000);
  yes(s.B); await s.run(4000);
  assert.ok(!s.A.skipShown(), 'ilk saniyələrdə adi gözləmədir');
  await s.run(17000);
  assert.match(s.A.x('syncText()'), /pleyer açılmayıb/);
  assert.match(s.B.x('syncText()'), /pleyer tapılmadı/);
  assert.match(sys(s.A), /Film gözləyir/);
  assert.ok(s.A.skipShown() && !s.B.skipShown(), 'yalnız hazır olan tərəfdə');
  s.B.x('syncSkip()'); await s.run(3000);
  assert.ok(s.A.view.video.paused && s.A.x('Y.skip') === '', 'hazır olmayan tərəf başqasını buraxa bilmir');
  s.A.x('syncSkip()'); await s.run(15000);
  assert.ok(await s.A.moving(), s.A.st());
  s.B.films = films(); s.B.nav(F); await s.run(10000);
  await together(s, 'pleyer açıldı');
  assert.ok(t(s.A) > 15);
});
test('qonaq gözləyir, sahibdə pleyer yoxdur: qonaq da onsuz davam edə bilir', async () => {
  const s = await start(F);
  s.A.films = {}; s.A.nav(F); await s.run(20000);
  assert.ok(s.B.view.video.paused && s.B.skipShown(), s.B.st());
  s.B.x('syncSkip()'); await s.run(4000);
  assert.ok(await s.B.moving(), s.B.st());
});
test('bufer bitəndə ikisi də gözləyir, yalnız kifayət qədər dolanda davam edir', async () => {
  const s = await start(F), v = s.B.view.video;
  v.setBuf(v.currentTime); v.setRs(2); await s.run(3000);
  assert.ok(s.A.view.video.paused, 'gözləyir');
  v.setBuf(v.currentTime + 0.5); v.setRs(3); await s.run(4000);
  assert.ok(s.A.view.video.paused, 'yarım saniyəlik buferlə başlamır');
  v.setBuf(v.currentTime - 1); await s.run(4000);
  assert.ok(s.A.view.video.paused, 'yüklənmiş hissə bu yerdən əvvəldir');
  v.setBuf(5000); v.setRs(4); await s.run(4000);
  await together(s, 'dolub');
});
test('gözləmədə düymə istəyi göstərir: ⏸ qalır, vaxt isə getmir', async () => {
  const s = await start(Y1);
  s.B.view.ad = true; await s.run(3000);
  assert.deepStrictEqual([s.A.media.paused, s.A.media.held], [false, true]);
  s.B.view.ad = false; await s.run(4000);
  assert.deepStrictEqual([s.A.media.paused, s.A.media.held], [false, false]);
  s.A.x("syncCmd('pause')"); await s.run(1000);
  assert.deepStrictEqual([s.A.media.paused, s.A.media.held], [true, true]);
});

test('növbəti filmi uzun seçəndən sonra: yeni film yüklənərkən nə xəbərdarlıq, nə də "Onsuz davam et" çıxır', async () => {
  const f = films(); f[Y2] = { d: 900, loadMs: 6000 };
  const s = await start(F, films(), { B: f });
  s.A.nav(NONE, true); await s.run(40000);
  const n = [s.A, s.B].map((x) => x.log.length);
  s.A.nav(Y2, true);
  for (let i = 0; i < 12; i++) { await s.run(500); assert.ok(!s.A.skipShown() && !s.B.skipShown(), `${i / 2} san`); }
  [s.A, s.B].forEach((x, i) => assert.ok(!x.log.slice(n[i]).some((l) => /Film gözləyir/.test(l[2])), x.name));
  await s.run(6000);
  await together(s, 'növbəti film');
});
test('partnyoru onsuz davam etdirəndə başqa səhifədə olan tərəf bunu görür', async () => {
  const s = await start(F);
  s.B.nav(NONE, true); await s.run(6000);
  s.A.x('syncSkip()'); await s.run(3000);
  assert.strictEqual(s.B.x('syncText()'), 'Başqa səhifədəsən');
  assert.match(s.A.x('syncText()'), /hələ qoşulmayıb/);
});
test('sahibin versiyası köhnədir (2.1.4): qonağa işləməyən düymə göstərilmir', async () => {
  const s = await start(F);
  s.B.x("onSyncMsg({ type: 'sy-hi', v: 1 })"); await s.run(1000);
  s.A.nav(NONE, true); await s.run(20000);
  assert.ok(s.B.view.video.paused && !s.B.skipShown());
});

// ---------- Filmin uzunluğu, reklam, növbəti seriya ----------
test('eyni filmin başqa uzunluqlu nüsxəsi reklam sayılmır: birlikdə gedir, fərq yazılır', async () => {
  for (const who of ['A', 'B']) {
    const s = await begin(F, films(), { [who]: { [F]: { d: 5400 } } });
    await s.run(8000);
    await together(s, who);
    for (const x of [s.A, s.B]) assert.match(sys(x), /uzunluğu fərqlidir/);
    s[who].view.video.setD(30); await s.run(4000); // filmin ortasında reklam çarxı
    assert.ok(other(s, s[who]).view.video.paused, 'əsl reklam yenə gözlənilir');
    s[who].view.video.setD(5400); await s.run(6000);
    await together(s, who + ' reklamdan sonra');
  }
});
test('dublyaj film gedərkən dəyişir (8 % uzun nüsxə): bir az sonra yenə birlikdə, yer itmir', async () => {
  const s = await start(F);
  await s.run(20000);
  s.B.view.video.setD(5400); await s.run(28000);
  await together(s, 'dublyaj');
  assert.ok(t(s.A) > 25, String(t(s.A)));
});
test('birində pleyer filmin sonunda növbəti seriyaya keçib: o, seriyanın sonuna atılmır', async () => {
  const s = await start(F);
  s.A.x("syncCmd('seekTo', 4990)"); await s.run(14000);
  assert.ok(!s.A.x('Y.T.play'), 'film bitib');
  s.B.view.video.setD(4000); await s.run(40000);
  assert.ok(t(s.B) < 3000, String(t(s.B)));
});
for (const who of ['A', 'B']) {
  test(`sayt növbəti seriyanı tam yeni səhifədə özü açır (${who}): hər ikisində açılır`, async () => {
    const s = await start(F);
    s[who].nav(F + '?ep=2'); await s.run(15000);
    for (const x of [s.A, s.B]) assert.strictEqual(x.view.url, F + '?ep=2', x.st());
    await together(s, 'növbəti seriya');
  });
  test(`filmin sonunda eyni uzunluqlu növbəti seriya (${who}): əvvəldən, birlikdə`, async () => {
    const s = await start(F);
    s.A.x("syncCmd('seekTo', 4985)"); await s.run(8000);
    s[who].nav(F + '?ep=same'); await s.run(15000);
    for (const x of [s.A, s.B]) assert.strictEqual(x.view.url, F + '?ep=same', x.st());
    await together(s, 'növbəti seriya');
    assert.ok(t(s.A) < 60, String(t(s.A)));
  });
  test(`sayt filmin ortasında özü başqa ünvana keçir (server dəyişir, film həmindir) (${who}): yer itmir`, async () => {
    const s = await start(F);
    await s.run(40000);
    s[who].nav(F + '?ep=same'); await s.run(12000);
    await together(s, 'server');
    assert.ok(t(s.A) > 45, String(t(s.A)));
  });
}
test('sayt ünvanı özü (kliksiz, yeniləmədən) dəyişir: film davam edir, başqa seriya hər ikisində açılır', async () => {
  const s = await start(F);
  await s.run(20000);
  const n = s.A.log.length;
  s.A.navInPage(F + '?ep=same', false); await s.run(5000);
  await together(s, 'eyni film');
  assert.ok(t(s.A) > 20 && !s.A.log.slice(n).some((x) => x[0] === 'open'));
  s.A.view.url = F + '?ep=2'; s.A.view.video.setD(4000); s.A.navInPage(F + '?ep=2', false); await s.run(15000);
  assert.strictEqual(s.B.view.url, F + '?ep=2');
  await together(s, 'növbəti seriya');
});
test('qonaqdakı nüsxə 30 san qısadır: onun sonundan o yana sarıma heç kimi dondurmur', async () => {
  const s = await start(F, films(), { B: { [F]: { d: 4970 } } });
  for (const x of [s.A, s.B]) {
    x.x("syncCmd('seekTo', 4990)"); await s.run(1500);
    assert.ok(Math.abs(s.A.x('Y.T.pos') - 4969) < 2, s.A.st());
    await s.run(9000);
    assert.strictEqual(s.A.x('Y.T.hold'), null, s.A.st());
    x.x("syncCmd('seekTo', 100)"); await s.run(1000); x.x("syncCmd('play')"); await s.run(6000);
    await together(s, 'geri');
  }
});
test('sarına bilməyən yayım: video sonsuz sarınmır', async () => {
  const s = await start(F);
  let n = 0;
  Object.defineProperty(s.B.view.video, 'currentTime', { get: () => 50, set: () => { n++; } });
  s.A.x("syncCmd('seekTo', 3000)"); await s.run(60000);
  assert.ok(n <= 6, `${n} sarıma`);
});
test('YouTube reklamı (pleyerin öz işarəsi, uzunluq eyni): o biri tərəf gözləyir', async () => {
  const s = await start(Y1);
  s.B.view.ad = true; await s.run(3000);
  assert.ok(s.A.view.video.paused);
  assert.strictEqual(s.A.x('Y.T.hold'), 'ad');
  assert.match(s.A.x('syncText()'), /reklam/);
  s.B.view.ad = false; await s.run(5000);
  await together(s, 'reklamdan sonra');
});
test('YouTube reklamı gedərkən sarıma və ▶ reklamın uzunluğu ilə məhdudlaşmır', async () => {
  for (const who of ['A', 'B']) {
    const s = await start(Y1);
    await s.run(5000);
    s.A.view.ad = true; s.A.view.video.setD(15); await s.run(1500);
    s[who].x("syncCmd('seekTo', 1800)"); await s.run(1500);
    assert.strictEqual(Math.round(s.A.x('Y.T.pos')), 1800, who);
    s[who].x("syncCmd('pause')"); await s.run(600);
    s[who].x("syncCmd('play')"); await s.run(1500);
    assert.strictEqual(Math.round(s.A.x('Y.T.pos')), 1800, who + ' ▶ əvvələ atmır');
    assert.ok(s.A.media.d !== 15, 'zaman xəttində reklamın uzunluğu yoxdur');
    s.A.view.ad = false; s.A.view.video.setD(3600); await s.run(6000);
    await together(s, 'reklamdan sonra');
    assert.ok(t(s.A) > 1800);
  }
});
test('sahibin və qonağın əmri filmin sonundan o yana keçmir', async () => {
  const s = await start(F);
  for (const x of [s.A, s.B]) { x.x("syncCmd('seekTo', 999999)"); await s.run(400); assert.ok(Math.abs(s.A.x('Y.T.pos') - 4999) <= 1, s.A.st()); }
  s.A.x("syncCmd('seekTo', 10)"); await s.run(2000);
  s.A.x('onSyncMsg')({ type: 'sy-cmd', a: 'seek', pos: 1e5 });
  assert.strictEqual(s.A.x('Y.T.pos'), 4999);
});

// ---------- Qoşulma və ayrılma ----------
test('qonaq YouTube-da "Geri" düyməsini basır (kino.js: Y.user): hər ikisi əvvəlki videoya qayıdır', async () => {
  const s = await start(Y1);
  s.B.nav(Y2, true); await s.run(10000);
  await together(s, 'ikinci video');
  s.B.x('Y.user = true'); s.B.nav(Y1); await s.run(10000);
  for (const x of [s.A, s.B]) assert.strictEqual(x.view.url, Y1, x.st());
  await together(s, 'geri');
});
for (const who of ['A', 'B']) test(`birgə baxarkən ünvan sahəsindən başqa film (${who}): hər ikisində açılır, köhnə sual qalmır`, async () => {
  const s = await start(F), me = s[who], she = other(s, me);
  me.x(`syncGo('${G}')`); await s.run(4000);
  assert.ok(asked(she));
  me.x(`syncGo('${Y2}')`); await s.run(12000);
  assert.ok(!asked(she));
  for (const x of [s.A, s.B]) assert.strictEqual(x.view.url, Y2, x.st());
  await together(s, 'yeni film');
  assert.ok(t(s.A) < 20, 'əvvəldən');
});
test('qonaq təklifindən əl çəkib ortaq filmə qayıdır: sahibdəki sual bağlanır, heç kim ayrılmır', async () => {
  let s = await start(F);
  s.B.nav(G, true); await s.run(4000);
  assert.ok(asked(s.A));
  s.B.nav(F, true); await s.run(4000);
  assert.ok(!asked(s.A), 'sual bağlanıb');
  await s.run(6000);
  await together(s, 'qayıdış');
  // "Yox" cavabı qayıdışla yolda qarşılaşır
  s = await start(F);
  s.B.nav(G, true); await s.run(4000);
  s.B.nav(F, true); await s.run(120);
  s.A.x('el.watchNo.onclick()'); await s.run(12000);
  await together(s, 'yolda qarşılaşma');
  // Təklifdən sonra filmsiz səhifəyə keçir
  s = await start(F);
  s.B.nav(G, true); await s.run(4000);
  s.B.nav(NONE, true); await s.run(2000);
  assert.ok(!asked(s.A));
});
test('köhnə təklifə gecikmiş "Yox" yeni təklifi ləğv etmir', async () => {
  const s = await start(F);
  s.B.nav(G, true); await s.run(4000);
  s.B.nav(Y2, true); await s.run(101); // səhifə açıldı, yeni təklif yoldadır
  s.A.x('el.watchNo.onclick()'); await s.run(2000);
  assert.ok(!/açmadı/.test(sys(s.B)) && !s.B.x('Y.peerOut'), 'qonaq tək qalmır');
  yes(s.A); await s.run(10000); // sahib indicə "Yox" deyib: yeni təklif ondan soruşulur
  for (const x of [s.A, s.B]) { assert.strictEqual(x.x('Y.peerOut'), false, x.st()); assert.strictEqual(x.view.url, Y2); }
  await together(s, 'yeni film');
});
test('"Yox" həddindən sonra YouTube və icazəli sayt yenə birlikdə açılır', async () => {
  const s = await start(F);
  s.B.x('Y.quietUntil = Date.now() + 300000');
  s.A.nav(Y1, true); await s.run(12000);
  assert.strictEqual(s.B.view.url, Y1);
  await together(s, 'YouTube');
});
test('"Yox" deyilmiş YouTube videosu dərhal təkrar göndəriləndə soruşulmadan açılmır (üçüncü "Yox"dan sonra da)', async () => {
  for (const before of [0, 2]) {
    const s = mk(films());
    s.connect(); await s.run(30000); // simulyasiyanın saatı 0-dan başlayır: "vaxt yoxdur" 20 saniyədən köhnə görünsün
    s.A.x(`Y.nos = Array(${before}).fill(Date.now()); el.picker.classList.remove('hidden')`); // film seçir: YouTube da soruşulur
    s.B.x(`startWatch('${Y1}')`); await s.run(3000);
    assert.ok(asked(s.A));
    s.A.x("el.watchNo.onclick(); el.picker.classList.add('hidden')"); await s.run(1000);
    s.B.x(`send({ type: 'sy-open', url: '${Y1}', d: 0, pos: 0 })`); await s.run(4000);
    assert.ok(!s.A.view && !asked(s.A), `${before + 1}-ci "Yox"`);
    await s.run(20000);
    s.B.x(`send({ type: 'sy-open', url: '${Y1}', d: 0, pos: 0 })`); await s.run(3000);
    assert.ok(s.A.view, 'sonra yenə birgə açılır');
  }
});
test('"Yox" deyilmiş film sonra yenidən təklif olunanda qonaqdan soruşulur', async () => {
  const s = await start(Y1);
  s.A.nav(G, true); await s.run(4000);
  s.B.x('el.watchNo.onclick()'); await s.run(3000);
  s.A.nav(Y2, true); await s.run(4000);
  yes(s.B); await s.run(9000);
  await together(s, 'Y2');
  s.A.nav(G, true); await s.run(4000);
  assert.ok(asked(s.B), s.B.st());
  yes(s.B); await s.run(9000);
  await together(s, 'G');
});
test('partnyor ekran paylaşdığı üçün bağlanan və sahib çıxandan sonra bağlanan film imtina sayılmır', async () => {
  const s = await start(Y1);
  s.A.x('syncClose()'); await s.run(500);
  s.B.x('syncClose(true, true)'); await s.run(3000); // calls.js: sahibin ekranı gəldi
  s.A.x(`startWatch('${Y1}')`); await s.run(12000);
  await together(s, 'paylaşımdan sonra');
  s.B.x('syncClose(true, true)'); await s.run(500); // ekran sahibin "çıxdım" mesajından əvvəl gəlir
  s.A.x('syncClose()'); await s.run(3000);
  s.A.x(`startWatch('${Y1}')`); await s.run(12000);
  await together(s, 'yenə paylaşımdan sonra');
  s.A.x('syncClose()'); await s.run(1000);
  s.B.x('syncClose()'); await s.run(1000); // donmuş görünüşü bağlayır
  s.A.x(`startWatch('${Y1}')`); await s.run(4000);
  assert.ok(asked(s.B), 'özü bağlayıb: soruşulur, səssiz kənarda qalmır');
});
test('görünüş açılarkən bağlanır: geri qayıtmır; iki açılışdan yalnız sonuncusu qalır', async () => {
  const s = mk(films());
  s.connect(); await s.run(1000);
  s.A.x(`startWatch('${Y1}')`); s.A.x('syncClose()'); await s.run(5000);
  assert.strictEqual(s.A.x('Y.on'), false);
  assert.strictEqual(s.A.view, null);
  let made = 0;
  s.A.x('document').createElement = () => { made++; return { setAttribute() {} }; };
  s.A.x(`startWatch('${Y1}')`); s.A.x(`startWatch('${Y2}')`); await s.run(1000);
  assert.ok(made <= 1, `${made} görünüş`);
});
test('itən "sy-line" yenidən göndərilir: qonaq köhnə xətdə qalmır', async () => {
  const s = await start(F);
  let lost = 0;
  s.A.lose = (m) => m.type === 'sy-line' && lost++ < 1;
  s.A.x("syncCmd('seekTo', 1000)"); await s.run(12000);
  assert.ok(lost >= 1);
  await together(s, 'bərpa');
  assert.ok(t(s.B) > 1000);
});
test('birgə izləmə açılmayıbsa, saat mesajları göndərilmir', async () => {
  const s = mk(films());
  let n = 0;
  s.B.lose = (m) => { if (m.type === 'sy-ping') n++; return false; };
  s.connect(); await s.run(30000);
  assert.strictEqual(n, 0);
  s.A.x(`startWatch('${Y1}')`); await s.run(12000);
  assert.ok(n > 10);
  await together(s, 'saat sonradan ölçülür');
});

// ---------- Pleyer və səs ----------
test('birgə izlənməyən qısa klip səssiz qalmır; film isə vaxt xəttindən əvvəl səslənmir', async () => {
  const s = mk(films());
  s.connect(); await s.run(2000);
  s.A.x(`startWatch('${CLIP}')`); await s.run(2000);
  assert.ok(s.A.muted, 'əvvəl səssiz');
  await s.run(5000);
  assert.ok(!s.A.muted, 'xətt olmayacaq — səs qayıdır');
  assert.match(s.A.x('syncText()'), /Qısa/);
  s.A.nav(F, true); await s.run(1000);
  assert.ok(s.A.muted);
  await s.run(3000);
  yes(s.B); await s.run(9000);
  assert.ok(!s.A.muted && !s.B.muted);
  // Cavab gözləyən təklif: video hələ səssizdir
  s.B.nav(G, true); await s.run(8000);
  assert.ok(asked(s.A) && s.B.muted);
});
test('pleyer videonu dəyişəndə (dublyaj) köhnə video görünmədən oynamağa davam etmir', async () => {
  const box = (n) => () => ({ width: n, height: n });
  let s = await start(F), pg = s.B.view;
  const old = pg.video;
  old.isConnected = false;
  pg.videos = [{ readyState: 0, duration: NaN, paused: true, isConnected: true, getBoundingClientRect: box(100), addEventListener() {}, removeEventListener() {}, buffered: { length: 0 } }];
  await s.run(2000);
  assert.ok(old.paused, 'yenisi yüklənərkən köhnəsi susur');
  // İkinci, böyük video birincinin yanında görünür
  s = await start(F); pg = s.B.view;
  const first = pg.video;
  const big = { readyState: 4, videoWidth: 1920, duration: 5000, currentTime: 0, seeking: false, playbackRate: 1, volume: 1, paused: true, isConnected: true, getBoundingClientRect: box(500), addEventListener() {}, removeEventListener() {}, buffered: { length: 0 },
    play: async () => { big.paused = false; }, pause: () => { big.paused = true; } };
  pg.videos = [first, big]; await s.run(2000);
  assert.ok(first.paused);
});
test('sayt videonu özü dayandırır (istifadəçi klikləməyib): partnyorda pauza olmur', async () => {
  const s = await start(F);
  s.B.view.video.pause(); await s.run(3000);
  assert.strictEqual(s.A.x('Y.T.play'), true);
  await together(s, 'davam');
  s.B.view.active = true; await s.run(1500); s.B.view.video.pause(); await s.run(1000);
  assert.strictEqual(s.A.x('Y.T.play'), false, 'istifadəçi özü basanda isə hər ikisində');
});

// ---------- Partnyordan gələn mesajlar ----------
test('icazə pəncərəsi: sayt dəyişən anda "Aç" işləmir', async () => {
  const s = mk(films());
  s.connect(); await s.run(2000);
  s.B.x(`send({ type: 'sy-open', url: '${F}', d: 0, pos: 0 })`); await s.run(3000);
  assert.ok(!s.A.els.watchYes.disabled);
  s.B.x("send({ type: 'sy-open', url: 'https://other.example/b', d: 0, pos: 0 })"); await s.run(200);
  assert.match(s.A.els.watchAskText.textContent, /other\.example/);
  assert.ok(s.A.els.watchYes.disabled);
  yes(s.A); await s.run(100);
  assert.ok(asked(s.A) && !s.A.x("Y.trusted.has('other.example')"), 'dərhal basılan klik keçmir');
  await s.run(1000);
  assert.ok(!s.A.els.watchYes.disabled);
  yes(s.A); await s.run(500);
  assert.strictEqual(s.A.x('Y.T.url'), 'https://other.example/b');
});
test('"Yox"dan sonra sual yağdırmaq olmur, bir müddətdən sonra isə yenə soruşulur', async () => {
  const s = mk(films());
  s.connect(); await s.run(2000);
  let shown = 0;
  for (let i = 0; i < 60; i++) {
    s.B.x(`send({ type: 'sy-open', url: 'https://s${i % 2 ? i : 0}.example/x', d: 0, pos: 0 })`); await s.run(1800);
    if (asked(s.A)) { shown++; s.A.x('el.watchNo.onclick()'); }
  }
  assert.ok(shown >= 1 && shown <= 4, `${shown} pəncərə`);
  await s.run(300000);
  s.B.x(`send({ type: 'sy-open', url: '${F}', d: 0, pos: 0 })`); await s.run(1000);
  assert.ok(asked(s.A));
});
test('verilmiş icazə təsdiqlə buraxılan yeni partnyora keçmir', () => {
  const s = mk(films());
  s.A.x("Y.trusted.add('film.example'); Y.quietUntil = 5; syncNewPeer()");
  assert.deepStrictEqual([s.A.x('Y.trusted.size'), s.A.x('Y.quietUntil')], [0, 0]);
});
test('səhv tip, başqa versiya və rolu olmayan tərəfin əmri qəbul olunmur', async () => {
  const s = await start(F);
  const v = s.B.x('Y.T.v');
  for (const T of [{ pos: '10' }, { pos: [10] }, { at: '5' }, { v: '9' }]) {
    s.B.x('onSyncMsg')({ type: 'sy-line', T: { v: 99, url: F, d: 5000, play: true, hold: null, pos: 10, at: 0, ...T } });
    assert.strictEqual(s.B.x('Y.T.v'), v, JSON.stringify(T));
  }
  s.B.x('onSyncMsg')({ type: 'sy-line', T: { v: 99, url: F, d: '100', play: true, hold: null, pos: 10, at: 0 } });
  assert.strictEqual(s.B.x('Y.T.d'), 0, 'mətn uzunluq 0 sayılır');
  s.A.x('onSyncMsg')({ type: 'sy-line', T: { ...s.A.x('Y.T'), v: 500, url: G } }); // sahib başqasının xəttini qəbul etmir
  await s.run(2000);
  assert.ok(s.A.x('Y.T.url') === F && !asked(s.A), 'sahibdə nə səhifə, nə sual açılır');
  s.A.x("Y.peerOk = false; onSyncMsg({ type: 'sy-hi', v: 2 })");
  assert.strictEqual(s.A.x('Y.peerOk'), false);
});
test('partnyor saniyədə 8-dən çox əmr verə, 10 saniyədə 6-dan çox səhifə açdıra bilmir', async () => {
  const s = await start(F);
  const v = s.A.x('Y.T.v');
  for (let i = 0; i < 40; i++) s.A.x('onSyncMsg')({ type: 'sy-cmd', a: 'seek', pos: 10 + i });
  assert.ok(s.A.x('Y.T.v') - v <= 8);
  const n = mk(films());
  n.connect(); await n.run(2000);
  n.A.x("Y.trusted.add('film.example')");
  for (let i = 0; i < 30; i++) n.A.x('onSyncMsg')({ type: 'sy-open', url: `${F}?n=${i}`, d: 0, pos: 0 });
  await n.run(100);
  assert.ok(n.A.log.filter((x) => x[0] === 'open').length <= 6);
});
test('ev şəbəkəsinin və kompüterin özünün ünvanı partnyorda açılmır', async () => {
  for (const u of ['http://localhost/x', 'http://router.lan/x', 'http://nas.local/x', 'http://router.fritz.box/x', 'http://pc.localdomain/x', 'http://192.168.1.1/x']) {
    const s = mk({ [u]: { d: 5000 } });
    s.connect(); await s.run(2000);
    s.A.x(`startWatch('${u}')`); await s.run(4000);
    assert.ok(!asked(s.B) && !s.B.view, u);
  }
});
