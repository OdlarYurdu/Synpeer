// Birgə izləmə: ortaq saat, vaxt xətti, gözləmə qərarları və düzəliş (təmiz funksiyalar)
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Module = require('module');
const L = require('../../src/lib/sync-lib.js');
// film-sync.js preload-dur: 'electron' burada saxtadır
const load = Module._load;
Module._load = function (r, ...a) { return r === 'electron' ? { ipcRenderer: { on() {}, send() {} } } : load.call(this, r, ...a); };
const { steer } = require('../../film-sync.js');
Module._load = load;

// Təkrarlanan təsadüfi ədədlər
const rng = (s) => () => { s = (s * 16807) % 2147483647; return s / 2147483647; };

test('ortaq saat: dəyişkən gecikmədə də saatların fərqi bir neçə ms dəqiqliklə tapılır', () => {
  const r = rng(7), c = L.clock();
  const real = 123456.7;
  let now = 1000;
  for (let i = 0; i < 20; i++) {
    const up = 40 + r() * 60, down = 40 + r() * 60; // hər istiqamət 40–100 ms
    c.add(now, now + up + real, now + up + down);
    now += 1000;
  }
  const g = c.get(now);
  assert.ok(Math.abs(g.offset - real) <= g.err, 'səhv elan olunan həddən böyük deyil');
  assert.ok(Math.abs(g.offset - real) < 15, `fərq ${g.offset - real}`);
});
test('ortaq saat: saat sıçrayanda (yuxudan oyanma) köhnə ölçmələr atılır', () => {
  const c = L.clock();
  for (let i = 0; i < 10; i++) c.add(i * 1000, i * 1000 + 10 + 500, i * 1000 + 20);
  assert.ok(Math.abs(c.get(10000).offset - 500) < 1);
  c.add(11000, 11000 + 40 + 90000, 11000 + 80); // saat 90 san qabağa getdi, bu dəfə cavab daha gecdir
  assert.ok(Math.abs(c.get(11100).offset - 90000) < 1);
  for (const bad of [[NaN, 1, 2], [5, 1, 4], [0, 1, 9999]]) assert.strictEqual(c.add(...bad), false);
});

test('vaxt xətti: başlanğıc gələcəkdədir, pauza və sarıma dəqiq yeri saxlayır', () => {
  let T = L.open(null, 'https://a.example/f', 0, { d: 100 });
  assert.deepStrictEqual([T.v, T.hold, T.play, L.running(T)], [1, 'load', true, false]);
  T = { ...T, v: 2, hold: null, at: 1300 };
  assert.strictEqual(L.posAt(T, 1000), 0); // hələ başlamayıb
  assert.strictEqual(L.posAt(T, 3300), 2);
  const p = L.command(T, { a: 'pause' }, 3300, 300);
  assert.deepStrictEqual([p.play, p.pos, L.posAt(p, 99999)], [false, 2, 2]);
  const q = L.command(p, { a: 'play' }, 5000, 300);
  assert.deepStrictEqual([q.at, L.posAt(q, 5300), L.posAt(q, 6300)], [5300, 2, 3]);
  const s = L.command(q, { a: 'seek', pos: 50 }, 6000, 300);
  assert.deepStrictEqual([s.hold, s.pos, L.running(s)], ['seek', 50, false]);
  assert.strictEqual(L.command(q, { a: 'play' }, 6000, 300), q); // onsuz da gedir
  assert.strictEqual(L.command(q, { a: 'evil' }, 6000, 300), q);
});

const side = (o) => ({ v: 1, t: 0, d: 100, rs: 4, ahead: 30, ad: false, at: 0, ...o });
test('gözləmə: film yalnız hər iki tərəf hazır olanda, ikisində eyni anda başlayır', () => {
  const ref = L.referee();
  const T = L.open(null, 'https://a.example/f', 0);
  let now = 0;
  const run = (a, b, ms) => { for (const end = now + ms; now < end; now += 100) { const x = ref.tick(T, [a && { ...a, at: now }, b && { ...b, at: now }], now, 300); if (x) return x; } return null; };
  assert.strictEqual(run(side(), null, 5000), null); // partnyor hələ yoxdur
  assert.strictEqual(run(side(), side({ rs: 1 }), 5000), null);
  assert.strictEqual(run(side(), side({ ahead: 0.5 }), 5000), null); // bufer azdır
  assert.strictEqual(run(side(), side({ t: 5 }), 5000), null); // başqa yerdədir
  assert.strictEqual(run(side(), side({ ad: true }), 5000), null);
  assert.strictEqual(run(side(), side({ v: 0 }), 5000), null); // köhnə əmrin cavabı
  const go = run(side(), side(), 5000);
  assert.ok(go && !go.hold && go.at === now + 300 && go.pos === 0);
});
test('filmin sonu: "yüklənir"də qalmır, hamıda dayanır; ▶ əvvəldən başladır', () => {
  const T = { v: 1, url: 'x', d: 100, play: true, hold: null, pos: 90, at: 0 };
  const s = { ...side({ t: 100, rs: 2, ahead: 0 }), at: 9950 };
  const e = L.referee().tick(T, [s, s], 9950, 300);
  assert.deepStrictEqual([e.play, e.hold, Math.round(e.pos)], [false, null, 100]);
  // Uzunluğu elan olunmayıbsa (YouTube), pleyerin özündən götürülür
  assert.strictEqual(L.referee().tick({ ...T, d: 0 }, [s, s], 9950, 300).play, false);
  const again = L.command(e, { a: 'play' }, 20000, 300);
  assert.deepStrictEqual([again.pos, again.hold, again.play], [0, 'seek', true]);
});
test('gözləmə: biri ilişəndə ikisi də onun gördüyü yerdə dayanır; qısa titrəmə saymır', () => {
  const T = { v: 1, url: 'x', d: 100, play: true, hold: null, pos: 10, at: 0 };
  const ref = L.referee();
  const at = (now, o) => ref.tick(T, [side({ t: 10 + now / 1000, at: now }), side({ t: 10 + now / 1000, at: now, ...o })], now, 300);
  assert.strictEqual(at(1000), null);
  assert.strictEqual(at(1100, { rs: 2 }), null);
  assert.strictEqual(at(1200), null); // düzəldi
  assert.strictEqual(at(2000, { rs: 2, t: 11.9 }), null);
  const h = at(2400, { rs: 2, t: 11.9 });
  assert.deepStrictEqual([h.hold, h.pos], ['buffer', 11.9]);
  const r2 = L.referee();
  assert.strictEqual(r2.tick(T, [side({ t: 13, at: 3000 }), side({ ad: true, t: 2, at: 3000 })], 3000, 300).hold, 'ad'); // reklam — dərhal
});

test('düzəliş: hər fərq böyümədən sönür, böyük fərq sarınır, kiçik fərqə toxunulmur', () => {
  assert.strictEqual(steer(0.004, false), 1);
  assert.strictEqual(steer(2, false), null);
  assert.strictEqual(steer(-0.7, true), null);
  const r = rng(3);
  for (const e0 of [0.5, -0.4, 0.1, -0.02]) {
    let e = e0, on = false;
    for (let i = 0; i < 300; i++) {
      const x = steer(e + (r() - 0.5) * 0.004, on);
      assert.ok(x >= 0.92 && x <= 1.08);
      on = x !== 1;
      e += (x - 1) * 0.1;
    }
    assert.ok(Math.abs(e) < 0.01, `${e0} → ${e}`);
  }
});

test('ünvan: eyni YouTube videosu eyni açardır; təhlükəli ünvanlar rədd edilir', () => {
  const y = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
  for (const u of [y + '&t=30s&list=PL1', 'https://youtu.be/dQw4w9WgXcQ?si=x', 'https://m.youtube.com/watch?v=dQw4w9WgXcQ', 'https://www.youtube.com/shorts/dQw4w9WgXcQ']) assert.strictEqual(L.videoUrl(u), y);
  for (const u of ['https://www.youtube.com/', 'file:///C:/x', 'javascript:alert(1)', 'https://user:pw@a.example/', '', null]) assert.strictEqual(L.videoUrl(u), null, String(u));
  assert.strictEqual(L.videoUrl('https://film.example/a?x=1#t=5'), 'https://film.example/a?x=1');
});
test('partnyordan gələn məlumat təmizlənir', () => {
  const T = { v: 3, url: 'https://film.example/a', d: 100, play: true, hold: null, no: null, pos: 5, at: 1000 };
  assert.deepStrictEqual(L.cleanLine({ ...T, evil: 1 }), T);
  for (const bad of [null, 5, {}, { ...T, v: 1.5 }, { ...T, url: 'file:///x' }, { ...T, hold: 'x' }, { ...T, pos: -1 }, { ...T, pos: NaN }, { ...T, at: 'x' }]) assert.strictEqual(L.cleanLine(bad), null);
  assert.strictEqual(L.cleanSide({ v: 'x' }), null);
  assert.deepStrictEqual(L.cleanSide({ v: 1, t: -5, d: Infinity, rs: 'x', ad: 1, e: 'y' }), { v: 1, t: 0, d: 0, rs: 0, ahead: 0, ad: false, busy: false, e: null });
});

test('ictimai ünvan: IP, kompüterin özü və ev şəbəkəsinin adları yox', () => {
  for (const u of ['https://film.example/a', 'http://xn--e1afmkfd.xn--p1ai/', 'https://a.b.co.uk/']) assert.ok(L.publicUrl(u), u);
  for (const u of ['http://localhost/', 'http://127.0.0.1/', 'http://0x7f.1/', 'http://2130706433/', 'http://[::1]/', 'http://192.168.0.1/', 'http://nas/', 'http://tv.local/', 'http://r.lan/', 'http://x.localdomain/', 'http://fritz.box/', 'http://a.fritz.box/', 'http://x.home.arpa/', 'http://a.internal/', 'pis']) assert.ok(!L.publicUrl(u), u);
});
test('partnyordan gələn xətt: yalnız düzgün tiplər; naməlum uzunluq 0 sayılır', () => {
  const good = { v: 3, url: 'https://film.example/a', d: 100, play: true, hold: null, no: null, pos: 5, at: 1 };
  assert.deepStrictEqual(L.cleanLine({ ...good, evil: 1 }), good);
  for (const bad of [{ pos: '5' }, { pos: -1 }, { pos: 1e9 }, { pos: null }, { at: '1' }, { v: 1.5 }, { hold: 'x' }, { url: 'file:///etc' }]) assert.strictEqual(L.cleanLine({ ...good, ...bad }), null, JSON.stringify(bad));
  for (const d of ['100', -1, NaN, null, 1e9]) assert.strictEqual(L.cleanLine({ ...good, d }).d, 0);
  assert.strictEqual(L.cleanLine({ ...good, play: 'true' }).play, false);
  assert.strictEqual(L.cleanLine({ ...good, no: 'guest' }).no, 'guest');
  assert.strictEqual(L.cleanLine({ ...good, no: '<b>' }).no, null);
});
test('hazırlıq: qısa nüsxədə son kadr da "göstərilən yer"dir; xəttə çatan tərəf tanınır', () => {
  const T = { v: 1, url: 'u', d: 100, play: true, hold: 'seek', pos: 99, at: 0 };
  const s = { v: 1, t: 95.9, d: 96, rs: 4, ahead: 0.1, ad: false, busy: false, at: 0 };
  assert.ok(L.ready(s, T, 0));
  assert.ok(!L.ready({ ...s, d: 100 }, T, 0));
  const R = { ...T, hold: null, pos: 50 }, c = { ...s, t: 60.5, e: 0.5, at: 10000 };
  assert.ok(L.caught(c, R, 10000));
  for (const bad of [{ t: 58 }, { rs: 2 }, { ad: true }, { v: 0 }, { busy: true }, { at: 1000 }, { e: null }]) assert.ok(!L.caught({ ...c, ...bad }, R, 10000), JSON.stringify(bad));
});
test('növbəti seriya yalnız seriyanın nömrəsindən tanınır', () => {
  const u = (x) => `https://film.example${x}`;
  for (const [a, b] of [['/seriya-1', '/seriya-2'], ['/s1/e9', '/s1/e10'], ['/serial/1-bolum', '/serial/2-bolum'], ['/x?ep=1', '/x?ep=2'], ['/adventures-1', '/adventures-2'], ['/heartstart-1', '/heartstart-2'], ['/x?season=1&episode=9', '/x?season=2&episode=1']]) assert.ok(L.episode(u(a), u(b)), `${a} → ${b}`);
  for (const [a, b] of [['/x', '/x'], ['/x?server=1', '/x?server=2'], ['/x?quality=720', '/x?quality=1080'], ['/x/player-1', '/x/player-2'], ['/x/720p', '/x/1080p'], ['/a', '/b'], ['/x?ep=1', '/x'], ['/x?ep=1&dub=1', '/x?ep=2&dub=2']]) assert.ok(!L.episode(u(a), u(b)), `${a} → ${b}`);
  assert.ok(!L.episode('', null));
});
