// Kino-da avtomatik bərpa məntiqi (saxta saat və saxta səhifə ilə, brauzersiz):
// yeniləmədən sonra bərpa yalnız YENİ səhifəyə tətbiq olunur; bərpadan sonra donma tez tutulur.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
require('./electron-stub');

const ROOT = path.resolve(__dirname, '../..');
const media = require(path.join(ROOT, 'main/media'));
const { S } = require(path.join(ROOT, 'main/state'));

// Saxta Kino: hər "səhifə" bir videodur; executeJavaScript skriptdən əmri oxuyur
function fakeFilm() {
  const page = { doc: 1, t: 44, d: 120, paused: false, actions: [], reloads: 0 };
  const frame = {
    detached: false,
    isDestroyed: () => false,
    executeJavaScript: async (code) => {
      const act = /const act = "(\w+)", val = (-?[\d.e+]+)/.exec(code);
      if (act) {
        if (act[1] !== 'get') page.actions.push(`${act[1]}${act[1].startsWith('seek') ? ' ' + act[2] : ''} @doc${page.doc}`);
        if (act[1] === 'seekTo') page.t = Number(act[2]);
        if (act[1] === 'play') page.paused = false;
      }
      return { area: 1000, t: page.t, d: page.d, paused: page.paused, ended: false, rs: 4, err: false, ad: false, why: '' };
    },
  };
  S.film = {
    isDestroyed: () => false,
    webContents: { getURL: () => 'https://www.youtube.com/watch?v=x', reload: () => { page.reloads++; }, mainFrame: { framesInSubtree: [frame], executeJavaScript: async () => null } },
  };
  return page;
}
const st = (page) => ({ ok: true, t: page.t, d: page.d, paused: page.paused, ended: false, err: false, stalled: false, ad: false, why: '' });

test('🔄: köhnə səhifədən gələn cavab bərpanı "istifadə etmir" — bərpa yeni səhifəyə tətbiq olunur', async (t) => {
  const page = fakeFilm();
  const realNow = Date.now;
  let now = 1_000_000;
  Date.now = () => now;
  t.after(() => { Date.now = realNow; S.film = null; });

  await media._healTick(st(page), now); // vaxt yadda saxlanır: 44 san, oynayır
  const askedBefore = now; // bu yoxlama 🔄-dan ƏVVƏL göndərilib, cavabı sonra gəlir
  now += 100;
  media.smartReload();
  assert.strictEqual(page.reloads, 1);
  assert.ok(media._heal.resume, 'bərpa gözlənilir');

  now += 170; // köhnə səhifənin gec cavabı (istifadəçinin jurnalındakı kimi ~270 ms)
  await media._healTick(st(page), askedBefore);
  assert.ok(media._heal.resume, 'köhnə cavab bərpanı bitirməməli idi');
  now += 300; // yeni səhifə hələ açılmayıb, amma yoxlama artıq yeniləmədən sonradır
  await media._healTick(st(page), now);
  assert.ok(media._heal.resume, 'yeni səhifə açılmamış bərpa edilməməli idi');
  assert.deepStrictEqual(page.actions, []);

  // Yeni səhifə: video əvvəldən, dayanmış
  now += 400;
  Object.assign(page, { doc: 2, t: 0, paused: true });
  const askedOld = now - 50;
  media.onNavigated();
  await media._healTick(st(page), askedOld); // naviqasiyadan əvvəl göndərilmiş yoxlama
  assert.ok(media._heal.resume);
  now += 1000;
  await media._healTick(st(page), now);
  assert.strictEqual(media._heal.resume, null, 'bərpa tamamlandı');
  assert.deepStrictEqual(page.actions, ['seekTo 44 @doc2', 'play @doc2']);
});

test('bərpadan sonra video donarsa ~7 san ərzində yenidən yenilənir; adi ilişmə 15 san', async (t) => {
  const page = fakeFilm();
  const realNow = Date.now;
  let now = 5_000_000;
  Date.now = () => now;
  t.after(() => { Date.now = realNow; S.film = null; });
  media._heal.tries = [];
  media._heal.watchUntil = 0;
  media._heal.resume = null;
  await media._healTick(st(page), now);
  media.smartReload();
  Object.assign(page, { doc: 2, t: 0, paused: true });
  now += 500; media.onNavigated();
  now += 500; await media._healTick(st(page), now); // bərpa: 44 san, oynayır
  assert.strictEqual(page.t, 44);
  const reloads = page.reloads;
  for (let i = 1; i <= 5; i++) { now += 1000; await media._healTick(st(page), now); } // vaxt irəliləmir
  assert.strictEqual(page.reloads, reloads, '5 san — hələ gözləyir');
  for (let i = 0; i < 3; i++) { now += 1000; await media._healTick(st(page), now); }
  assert.strictEqual(page.reloads, reloads + 1, '8 san — yenidən yeniləndi (əvvəl 30 san)');

  // Adi ilişmə (bərpadan uzun müddət sonra): bufer boş, 15 san
  media._heal.resume = null;
  media._heal.watchUntil = 0;
  const r2 = page.reloads;
  const stalled = () => ({ ...st(page), stalled: true });
  page.t += 30; now += 120000; await media._healTick(stalled(), now); // video irəli getdi, sonra ilişdi
  for (let i = 0; i < 14; i++) { now += 1000; await media._healTick(stalled(), now); }
  assert.strictEqual(page.reloads, r2, '14 san — hələ gözləyir');
  now += 2000; await media._healTick(stalled(), now);
  assert.strictEqual(page.reloads, r2 + 1, '16 san — yeniləndi');
});

test('"bərpa olundu" yalnız video həqiqətən gedəndə: 60-cı saniyədə qalan video uğur sayılmır', async (t) => {
  const page = fakeFilm();
  const realNow = Date.now;
  let now = 9_000_000;
  Date.now = () => now;
  t.after(() => { Date.now = realNow; S.film = null; S.win = null; });
  const phases = [];
  S.win = { isDestroyed: () => false, webContents: { isDestroyed: () => false, send: (c, p) => { if (c === 'film-heal') phases.push(p.phase); } } };
  Object.assign(media._heal, { tries: [], gaveUp: false, watchUntil: 0, resume: null, confirm: null, lastT: -1 });
  const tick = async (dt = 0, extra = {}) => { now += 1000; page.t += dt; await media._healTick({ ...st(page), ...extra }, now); };
  const reloaded = async () => { page.doc++; page.t = 0; media.onNavigated(); await tick(); };

  page.t = 59.93; await tick();
  for (let i = 0; i < 3 && !page.reloads; i++) await tick(0, { err: true });
  assert.strictEqual(page.reloads, 1);
  await reloaded(); // seek + play verildi, video isə yerindədir
  assert.strictEqual(page.t, 59.93);
  for (let i = 0; i < 9 && page.reloads < 2; i++) await tick();
  assert.strictEqual(page.reloads, 2);
  assert.deepStrictEqual(phases, ['reload', 'reload'], 'donmuş video üçün "ok" deyilməməlidir');

  await reloaded();
  await tick(); await tick(0, { paused: true });
  await tick(20); // istifadəçi irəli çəkdi — oynama sayılmır
  assert.strictEqual(phases.length, 2);
  await tick(1); await tick(1);
  assert.deepStrictEqual(phases, ['reload', 'reload', 'ok']);
  await tick(1); await tick(1);
  assert.strictEqual(phases.length, 3, 'bir dəfə deyilir');

  // Reklamın vaxtı filmin vaxtına yaxın bitsə də, donmuş film uğur sayılmır
  media.smartReload(); await reloaded();
  const at = page.t;
  for (const x of [at - 4, at - 3, at - 2]) { page.t = x; await tick(0, { ad: true }); }
  page.t = at; await tick(); await tick();
  assert.deepStrictEqual(phases.splice(3), ['reload'], 'reklamdan sonra yalançı "ok"');

  // Dayandırılmış video: irəliləmə gözlənilmir
  page.paused = true; await tick();
  media.smartReload(); await reloaded();
  assert.deepStrictEqual(phases.slice(3), ['reload', 'ok']);

  // Bərpa gözləyərkən başqa səhifəyə keçid — köhnə videonun nəticəsi deyilmir
  page.paused = false; await tick(1); media.smartReload(); await reloaded();
  S.film.webContents.getURL = () => 'https://www.youtube.com/watch?v=y';
  await tick(1); await tick(1); await tick(1);
  assert.deepStrictEqual(phases.slice(5), ['reload']);
});

test('heç vaxt cavab verməyən çərçivə pleyer yoxlamasını dondurmur', async () => {
  const mk = (exec) => ({ detached: false, isDestroyed: () => false, executeJavaScript: exec });
  const dead = mk(() => new Promise(() => {})); // səhifə keçidində Electron-un verdiyi: nə nəticə, nə xəta
  const good = mk(async () => ({ area: 1000, t: 5, d: 120, paused: false, ended: false, rs: 4 }));
  const old = S.film;
  S.film = { isDestroyed: () => false, webContents: { mainFrame: { framesInSubtree: [dead, good] } } };
  media.resetFrame();
  const limit = (p) => Promise.race([p, new Promise((r) => { setTimeout(() => r('dondu'), 6000).unref(); })]);
  try {
    const st = await limit(media.filmMedia('get'));
    assert.notStrictEqual(st, 'dondu');
    assert.strictEqual(st.d, 120, 'cavab verən çərçivədəki pleyer tapılır');
    // Tapılmış pleyer çərçivəsinin özü susarsa: yoxlama bitir və yenidən axtarılır
    good.executeJavaScript = () => new Promise(() => {});
    assert.deepStrictEqual(await limit(media.filmMedia('get')), { ok: false });
  } finally { S.film = old; media.resetFrame(); }
});
