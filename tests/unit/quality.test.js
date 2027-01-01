// Paylaşım keyfiyyəti (pillələr və qərarlar), diaqnostika nəticəsi, videokart seçimi
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { electron, rec } = require('./electron-stub');
const Ql = require('../../src/lib/quality-lib');
const L = require('../../src/lib/diag-lib');

// Eyni ölçməni n saniyə ver; ilk dəyişikliyi və neçənci saniyədə olduğunu qaytar
function run(ctl, m, n, clock) {
  for (let i = 0; i < n; i++) {
    clock.t += 1000;
    const r = ctl.tick(m, clock.t);
    if (r) return { ...r, sec: i + 1 };
  }
  return null;
}
const hs = (r) => r.map((x) => Math.round(x.h));
const OK30 = { cap: 30, sent: 30, encMs: 6, avail: 20000 };

test('pillələr: 1080p mənbə; 60 fps əlavə pillə; kiçik və qeyri-16:9 mənbə böyüdülmür', () => {
  const r = Ql.ladder(1920, 1080);
  assert.deepStrictEqual(hs(r), [1080, 900, 720, 540, 360]);
  assert.strictEqual(r[0].scale, 1);
  assert.ok(Math.abs(r[2].scale - 1.5) < 1e-9);
  const s = Ql.ladder(1920, 1080, 60);
  assert.deepStrictEqual(s.slice(0, 2).map((x) => [x.h, x.fps]), [[1080, 60], [1080, 30]]);
  for (const [w, h] of [[1600, 900], [800, 600], [640, 360], [300, 200], [1000, 2000], [3840, 2160], [1920, 1200]]) {
    const l = Ql.ladder(w, h);
    assert.ok(l.length >= 1 && l.every((x) => x.scale >= 1 && x.kbps > 0), `${w}x${h}`);
    for (let i = 1; i < l.length; i++) assert.ok(l[i].h < l[i - 1].h && l[i].scale > l[i - 1].scale, `${w}x${h}`);
  }
});

test('başlanğıc: aparat kodlayıcısı → ən yuxarı; zəif kompüter → 900p/30; çox nüvə → yuxarı', () => {
  const r = Ql.ladder(1920, 1080, 60);
  assert.strictEqual(Ql.startIndex(r, { hw: true, cores: 4 }), 0);
  assert.strictEqual(r[Ql.startIndex(r, { hw: false, cores: 4 })].h, 900);
  assert.strictEqual(Ql.startIndex(r, { hw: false, cores: 16 }), 0);
});

test('hər şey yaxşıdırsa 10 dəqiqədə heç nə dəyişmir', () => {
  const c = Ql.controller(Ql.ladder(1920, 1080)), clock = { t: 0 };
  assert.strictEqual(run(c, OK30, 600, clock), null);
  assert.strictEqual(c.index, 0);
});

// ---------- 1080p-nin əlavə bitrate-i ----------
function rate(rung, hw = true) {
  const b = Ql.bitrate(), log = [];
  let t = 0;
  return { log, b, run(avail, secs, r = rung) { for (let i = 0; i < secs; i++) { t += 1000; const k = b.tick(r, { hw, avail }, t); if (k !== null) log.push([t / 1000, k]); } return b.kbps; } };
}
test('bitrate: 8-dən başlayır, internetdə bir müddət bol yer olanda 11, sonra 14 Mbit/s', () => {
  const top = Ql.ladder(1920, 1080)[0], x = rate(top);
  assert.strictEqual(x.run(20000, 1), 8000);
  assert.strictEqual(x.run(20000, 60), 14000);
  assert.deepStrictEqual(x.log.map((l) => l[1]), [8000, 11000, 14000]);
  assert.ok(x.log[1][0] >= 10 && x.log[2][0] - x.log[1][0] >= 10, JSON.stringify(x.log));
  assert.strictEqual(x.run(12500, 1), 11000); // 14-ə çatmır → dərhal aşağı
  assert.strictEqual(x.run(3000, 1), 8000);
});
test('bitrate: yer azdırsa, qısa müddətlidirsə və ya ölçülməyibsə, qaldırılmır', () => {
  const top = Ql.ladder(1920, 1080)[0];
  assert.strictEqual(rate(top).run(13000, 600), 8000);
  assert.strictEqual(rate(top).run(undefined, 600), 8000);
  const x = rate(top);
  for (let i = 0; i < 30; i++) { x.run(20000, 8); x.run(9000, 1); }
  assert.strictEqual(x.b.kbps, 8000);
  assert.strictEqual(rate(top).run(16000, 600), 11000); // 14 üçün ehtiyat yoxdur
});
test('bitrate: proqram kodlayıcısında və kiçik ölçüdə hədd dəyişmir; pillə dəyişəndə öz həddinə qayıdır', () => {
  const l = Ql.ladder(1920, 1080), l60 = Ql.ladder(1920, 1080, 60);
  assert.strictEqual(rate(l[0], false).run(50000, 600), 8000);
  for (const r of l.slice(1)) assert.strictEqual(rate(r).run(50000, 600), r.kbps);
  assert.strictEqual(rate(Ql.ladder(1802, 1080)[0]).run(50000, 60), 14000); // tam ekran olmayan Kino
  assert.strictEqual(rate(l60[0]).run(50000, 60), 14000);
  const x = rate(l[0]);
  x.run(50000, 60);
  assert.strictEqual(x.run(50000, 1, l[1]), 6000);
  assert.strictEqual(x.run(50000, 1, l[0]), 8000);
});

test('bitrate: sərhəddə olan internetdə hədd getdikcə seyrək dəyişir', () => {
  const top = Ql.ladder(1920, 1080)[0], x = rate(top);
  // 8-də 14 Mbit/s görünür, 11 həqiqətən istifadə olunanda isə 11.9
  for (let i = 0; i < 1800; i++) x.run(x.b.kbps > 8000 ? 11900 : 14000, 1);
  assert.ok(x.log.filter((l) => l[1] === 11000).length <= 10, JSON.stringify(x.log));
});

// Kompüter modeli: saniyədə ən çox `mpx` meqapiksel kodlayır; fixed — ölçüdən asılı olmayan fps həddi
const machine = (mpx, fixed = Infinity) => (r) => {
  const px = (r.h * r.h * 16) / 9 / 1e6, sent = Math.min(r.fps, 30, mpx / px, fixed);
  return { cap: 30, sent, encMs: Math.min(400, 1000 / (Math.min(mpx / px, fixed) || 1)) * 0.9, avail: 20000, limit: 'none' };
};
function live(ctl, model, secs, clock) {
  const log = [];
  for (let i = 0; i < secs; i++) { clock.t += 1000; const r = ctl.tick(model(ctl.rung), clock.t); if (r) log.push({ ...r, sec: i + 1 }); }
  return log;
}

test('istifadəçinin halı (1080p 11 fps, piksel həddi): 15 saniyəyə axıcı olur və 540p-dən aşağı düşmür', () => {
  const c = Ql.controller(Ql.ladder(1920, 1080)), clock = { t: 0 }, pc = machine(11 * 2.07);
  const log = live(c, pc, 15, clock);
  assert.ok(log.length === 1 && log[0].why === 'cpu', JSON.stringify(log));
  assert.ok(pc(c.rung).sent >= 24, `${c.rung.h}p ${pc(c.rung).sent} fps`);
  live(c, pc, 600, clock);
  assert.ok(pc(c.rung).sent >= 24, 'sonra da axıcı qalır');
  const weak = Ql.controller(Ql.ladder(1920, 1080)), w = machine(4), t2 = { t: 0 };
  live(weak, w, 300, t2);
  assert.strictEqual(Math.round(weak.rung.h), 540);
});

test('ölçü darboğaz deyilsə (FPS artmır) görüntü boş yerə kiçildilmir: geri qayıdır, tez-tez təkrarlamır', () => {
  const c = Ql.controller(Ql.ladder(1920, 1080)), clock = { t: 0 }, pc = machine(1e6, 13);
  const log = live(c, pc, 60, clock);
  assert.deepStrictEqual(log.map((x) => x.why), ['cpu', 'no-gain']);
  assert.strictEqual(c.index, 0);
  const more = live(c, pc, 3600, clock);
  assert.ok(more.length <= 8, `1 saatda ${more.length} dəyişmə`);
  assert.strictEqual(more.length % 2, 0, 'hər sınaq geri qaytarılır');
});

test('faydasızlıq müddətində alınmayan qalxma dərhal geri qaytarılır', () => {
  const c = Ql.controller(Ql.ladder(1920, 1080), 1), clock = { t: 0 };
  assert.deepStrictEqual(live(c, machine(1e6, 13), 40, clock).map((x) => x.why), ['cpu', 'no-gain']); // müvəqqəti kənar yük
  const pc = (r) => (r.h > 1000 ? { cap: 30, sent: 12, encMs: 70, avail: 20000 } : OK30);
  let slow = 0;
  for (let i = 0; i < 280; i++) { live(c, pc, 1, clock); if (c.index === 0) slow++; }
  assert.ok(slow > 0 && slow < 60, `1080p-də ${slow} saniyə qalıb`);
});

test('0.78 → 0.92 axıcılıq faydadır: ölçü geri qaytarılmır', () => {
  const c = Ql.controller(Ql.ladder(1920, 1080)), clock = { t: 0 };
  const log = live(c, (r) => ({ cap: 30, sent: r.h > 1000 ? 23.4 : 27.6, encMs: 10, avail: 20000 }), 40, clock);
  assert.ok(!log.some((x) => x.why === 'no-gain'), JSON.stringify(log));
});

test('sınaq vaxtı internet düşsə, ölçü əvvəlkinə qayıtmır', () => {
  const c = Ql.controller(Ql.ladder(1920, 1080)), clock = { t: 0 };
  run(c, { cap: 30, sent: 11, encMs: 85, avail: 20000 }, 60, clock);
  const log = live(c, () => ({ cap: 30, sent: 8, encMs: 5, avail: 200, limit: 'bandwidth' }), 60, clock);
  assert.ok(log.length && log.every((x) => x.why === 'network' && x.to > x.from), JSON.stringify(log));
});

test('60 fps çatmırsa əvvəl 30 fps-ə keçir, ölçü saxlanılır', () => {
  const c = Ql.controller(Ql.ladder(1920, 1080, 60)), clock = { t: 0 };
  const log = live(c, (r) => ({ cap: r.fps, sent: Math.min(r.fps, 38), encMs: r.fps > 30 ? 26 : 14, avail: 20000 }), 120, clock);
  assert.deepStrictEqual([c.rung.h, c.rung.fps, log[0].why], [1080, 30, 'cpu']);
});

test('zəif internet 360p-yə qədər endirə bilər; yalnız aşağı təxmin (kadrlar gedir) endirmir', () => {
  const c = Ql.controller(Ql.ladder(1920, 1080)), clock = { t: 0 };
  assert.strictEqual(run(c, { ...OK30, avail: 700, limit: 'none' }, 120, clock), null, 'sakit səhnə');
  const r = run(c, { cap: 30, sent: 14, encMs: 5, avail: 300, limit: 'bandwidth' }, 40, clock);
  assert.strictEqual(r.why, 'network');
  assert.strictEqual(Math.round(c.rung.h), 360);
});

test('partnyorun dekoderi çatdırmır → pillə düşür (receiver)', () => {
  const c = Ql.controller(Ql.ladder(1920, 1080));
  assert.strictEqual(run(c, { ...OK30, rx: { recv: 30, dec: 14 } }, 60, { t: 0 }).why, 'receiver');
});

test('dayanmış film / statik ekran qərar deyil; oynayan filmdə seyrək tutma isə qərardır', () => {
  const clock = { t: 0 };
  const c = Ql.controller(Ql.ladder(1920, 1080));
  assert.strictEqual(run(c, { cap: 1, sent: 1, encMs: 5, avail: 9000 }, 300, clock), null);
  assert.strictEqual(run(c, { cap: undefined, sent: undefined }, 60, clock), null);
  assert.strictEqual(run(c, { cap: 8, sent: 8, encMs: 5, avail: 9000, playing: true }, 60, clock).why, 'capture');
  assert.strictEqual(run(Ql.controller(Ql.ladder(1920, 1080)), { cap: 24, sent: 24, encMs: 5, avail: 9000, playing: true }, 300, { t: 0 }), null, '24 fps film normaldır');
});

test('qısa ilişmə (2 saniyə) pilləni dəyişmir', () => {
  const c = Ql.controller(Ql.ladder(1920, 1080)), clock = { t: 0 };
  for (let k = 0; k < 20; k++) {
    assert.strictEqual(run(c, OK30, 20, clock), null);
    assert.strictEqual(run(c, { cap: 30, sent: 20, encMs: 10, avail: 20000 }, 2, clock), null);
  }
});

test('düzələndə geri qalxır; qalxma alınmasa növbəti cəhd gecikir (yellənmə yoxdur)', () => {
  const c = Ql.controller(Ql.ladder(1920, 1080)), clock = { t: 0 };
  const can = () => (c.index === 0 ? { cap: 30, sent: 12, encMs: 70, avail: 20000, limit: 'cpu' } : OK30); // 1080p çatmır, 900p çatır
  let changes = 0;
  for (let i = 0; i < 1800; i++) { clock.t += 1000; if (c.tick(can(), clock.t)) changes++; }
  assert.ok(changes >= 3, 'yenidən cəhd edir');
  assert.ok(changes <= 24, `30 dəqiqədə ${changes} dəyişmə`);
  assert.ok(c.upMs > Ql.T.upMs);
  const d = Ql.controller(Ql.ladder(1920, 1080), 2), t2 = { t: 0 };
  const up = run(d, OK30, 60, t2);
  assert.strictEqual(up.to, 1);
  assert.ok(up.sec <= 15, `ilk qalxma ${up.sec} san`);
  assert.strictEqual(run(d, OK30, 60, t2).to, 0);
});

// ---------- 2.1.9: 2.1.8-in real hesabatı (i3 noutbuk, 24 FPS-lik film) ----------
test('24 FPS-lik film: kodlama kadr vaxtına sığırsa, ölçü boş yerə kiçilmir', () => {
  for (const encMs of [31.9, 33, 36.4, 37.9]) {
    const c = Ql.controller(Ql.ladder(1920, 1080)), clock = { t: 0 };
    const m = { cap: 24, sent: 24, avail: 12000, playing: true };
    run(c, { ...m, encMs: 14 }, 60, clock);
    assert.strictEqual(run(c, { ...m, encMs, cap: 24.3, sent: 23.4 }, 600, clock), null, `${encMs} ms`);
  }
});
test('30 FPS-lik filmdə və həqiqi yüklənmədə ölçü yenə kiçilir', () => {
  for (const [cap, sent, encMs] of [[30, 28, 36], [24, 24, 74], [24, 17, 41], [23, 18, 45]]) {
    const c = Ql.controller(Ql.ladder(1920, 1080)), clock = { t: 0 };
    run(c, { cap: cap > 25 ? 30 : 24, sent: cap > 25 ? 30 : 24, encMs: 12, avail: 12000, playing: true }, 60, clock);
    assert.strictEqual(run(c, { cap, sent, encMs, avail: 12000, playing: true }, 60, clock)?.why, 'cpu', `${cap}/${sent}/${encMs}`);
  }
});
test('24 FPS-lik filmdə kiçiltmə kömək edibsə, geri qaytarılmır', () => {
  const c = Ql.controller(Ql.ladder(1920, 1080)), clock = { t: 0 };
  run(c, { cap: 24, sent: 24, encMs: 12, avail: 12000, playing: true }, 60, clock);
  const log = live(c, (r) => (r.h > 1000 ? { cap: 24, sent: 17, encMs: 58, avail: 12000, playing: true } : { cap: 24, sent: 24, encMs: 30, avail: 12000, playing: true }), 60, clock);
  assert.deepStrictEqual(log.map((x) => x.why), ['cpu']);
});
test('pace: 24/25/30 tanınır, geri qalan tutma film tempi sayılmır, 60 FPS-lik pillə dəyişmir', () => {
  const beat = (caps, rung = { fps: 30 }) => { const p = Ql.pace(); caps.forEach((c) => p.push(c)); return p.beat(rung); };
  const fill = (f) => Array.from({ length: 40 }, (_, i) => f + (i % 5 === 0 ? -2 : i % 7 === 0 ? 1 : 0));
  assert.strictEqual(beat(fill(24)), 24);
  assert.strictEqual(beat(fill(25)), 25);
  assert.strictEqual(beat(fill(30)), 30);
  assert.strictEqual(beat(fill(19)), 30);
  assert.deepStrictEqual([beat([]), beat([24]), beat([17])], [30, 24, 30], 'ilk saniyə');
  const p = Ql.pace(); p.push(24);
  assert.deepStrictEqual([p.beat({ fps: 30 }, 30), p.beat({ fps: 30 }, 23.98), p.beat({ fps: 30 }, 12)], [30, 24, 24], 'pleyerin dediyi üstündür');
  assert.strictEqual(beat(fill(24), { fps: 60 }), 60);
});
test('24 FPS-lik film ağır kodlama ilə başlayır (isinmə yoxdur): ölçü bir dəfə də kiçilmir', () => {
  for (const encMs of [33, 36, 39]) for (const pow of [1, 2]) {
    const c = Ql.controller(Ql.ladder(1920, 1080));
    assert.deepStrictEqual(live(c, (r) => ({ cap: 24, sent: 24, encMs: encMs * (r.h / 1080) ** pow, avail: 12000, playing: true }), 600, { t: 0 }), [], `${encMs} ms`);
  }
});
test('30 FPS-lik film 24 kadrla tutulur: pleyer 30 deyirsə, yüklənmə gizlənmir; reklamdan sonra 24-lük film boş yerə kiçilmir', () => {
  const c = Ql.controller(Ql.ladder(1920, 1080)), clock = { t: 0 };
  const log = live(c, (r) => (r.h > 1000 ? { cap: 24, sent: 24, encMs: 36, avail: 12000, playing: true, film: 30 } : { cap: 30, sent: 30, encMs: 22, avail: 12000, playing: true, film: 30 }), 30, clock);
  assert.deepStrictEqual(log.map((x) => x.why), ['cpu']);
  const d = Ql.controller(Ql.ladder(1920, 1080)), t2 = { t: 0 };
  live(d, () => ({ cap: 30, sent: 30, encMs: 25, avail: 12000, playing: true, film: 30 }), 40, t2);
  assert.deepStrictEqual(live(d, () => ({ cap: 24, sent: 24, encMs: 34, avail: 12000, playing: true, film: 24 }), 300, t2), []);
});
// Real gediş: dayanmış səhifə, sonra film; təxmin 600 kbps-dən ~40 saniyəyə 9 Mbps-ə qalxır
const wake = (c, clock, grow) => {
  let est = 600;
  run(c, { cap: 1, sent: 1, encMs: 10, avail: est, playing: false }, 120, clock);
  return live(c, (r) => { est = Math.min(grow ? 15000 : 600, est * (grow ? 1.07 : 1)); const okBw = est >= r.need; return { cap: 24, sent: okBw ? 24 : 3, encMs: 14, limit: 'none', avail: est, playing: true }; }, 600, clock);
};
test('hərəkətsiz səhifədən sonra film: ölçü müvəqqəti düşür və 1 dəqiqəyə tam qayıdır', () => {
  const c = Ql.controller(Ql.ladder(1920, 1080)), clock = { t: 0 }, log = wake(c, clock, true);
  assert.ok(log[0].why === 'network' && log[0].soft, JSON.stringify(log));
  assert.strictEqual(c.index, 0);
  assert.ok(log.at(-1).sec <= 60, `${log.at(-1).sec} san`);
  assert.strictEqual(c.upMs, Ql.T.upMs);
});
test('müvəqqəti düşmədən sonra film tam ekrana keçir (ölçü dəyişir): qayıdış itmir', () => {
  const clock = { t: 0 }, old = Ql.controller(Ql.ladder(1718, 1004));
  run(old, { cap: 1, sent: 1, avail: 600 }, 60, clock);
  assert.ok(run(old, { cap: 24, sent: 3, encMs: 14, avail: 600, playing: true }, 20, clock).soft);
  const rungs = Ql.ladder(1920, 1080), c = Ql.controller(rungs, Ql.reindex(rungs, old.rung, { index: old.index, start: 0, hw: true }), old.goalIn(rungs, 0));
  assert.strictEqual(Math.round(c.rung.h), 540);
  const up = run(c, { cap: 24, sent: 24, encMs: 14, avail: 9000, playing: true }, 30, clock);
  assert.strictEqual(up.to, 0, JSON.stringify(up));
  assert.strictEqual(c.goalIn(rungs, 0), null);
  // Prosessora görə 720p-də idi: yeni ölçüdə də 1080p-yə yox, 720p-yə qayıdır
  const low = Ql.controller(Ql.ladder(1718, 1004), 2), t2 = { t: 0 };
  run(low, { cap: 24, sent: 3, encMs: 14, avail: 600, playing: true }, 20, t2);
  assert.strictEqual(Math.round(rungs[low.goalIn(rungs, 0)].h), 720);
});
test('internet həqiqətən zəifdirsə, müvəqqəti düşmə qalır və yellənmə yoxdur', () => {
  const c = Ql.controller(Ql.ladder(1920, 1080)), clock = { t: 0 }, log = wake(c, clock, false);
  assert.strictEqual(Math.round(c.rung.h), 540);
  assert.strictEqual(log.length, 1, JSON.stringify(log));
});
test('təxmin bir anlıq qalxsa, çatmayan pillələr bir-bir yoxlanılmır', () => {
  const c = Ql.controller(Ql.ladder(1920, 1080)), clock = { t: 0 };
  run(c, { cap: 1, sent: 1, avail: 600 }, 60, clock);
  let s = 0, slow = 0;
  const log = live(c, (r) => { s++; const over = r.need > 700; if (over) slow++; return { cap: 24, sent: over ? 8 : 24, encMs: 14, avail: s >= 17 && s <= 19 ? 2300 : 650, limit: over ? 'bandwidth' : 'none', playing: true }; }, 120, clock);
  assert.deepStrictEqual(log.map((x) => [x.from, x.to]), [[0, 3], [3, 0], [0, 3]]);
  assert.ok(slow <= 12, `${slow} san`);
});
test('1080p-yə çatmayan internet: hər pauza öyrənilmiş gözləməni silmir, ölçü yellənmir', () => {
  const c = Ql.controller(Ql.ladder(1920, 1080)), clock = { t: 0 };
  const link = (r) => ({ cap: 24, sent: r.need >= 1800 ? 12 : 24, encMs: 14, avail: r.need >= 1800 ? 1500 : 2200, limit: 'none', playing: true });
  live(c, link, 900, clock);
  const learned = c.upMs;
  assert.ok(learned > Ql.T.upMs * 2, `${learned}`);
  for (let k = 0; k < 5; k++) {
    run(c, { cap: 1, sent: 1, avail: 600 }, 10, clock);
    let s = 0;
    const log = live(c, (r) => (s++ < 9 ? { cap: 24, sent: r.need > 600 ? 5 : 24, encMs: 14, avail: 600, limit: 'bandwidth', playing: true } : link(r)), 170, clock);
    assert.deepStrictEqual(log.map((x) => x.why), ['network', 'recovered'], `${k}: ${JSON.stringify(log)}`);
    assert.ok(c.index === 1 && c.upMs >= learned, `${c.index} ${c.upMs}`);
  }
});
test('film gedərkən internet zəifləyirsə, düşmə müvəqqəti sayılmır', () => {
  const c = Ql.controller(Ql.ladder(1920, 1080)), clock = { t: 0 };
  run(c, OK30, 120, clock);
  const r = run(c, { cap: 30, sent: 9, encMs: 5, avail: 600, limit: 'bandwidth' }, 30, clock);
  assert.deepStrictEqual([r.why, r.soft], ['network', false]);
});

// ---------- Nəticə (diaqnostika) ----------
const snap = (o = {}) => ({ t: 1, sys: { cpu: 20, ramFreeMB: 8000 }, yt: { paused: false, presentedFps: 30 }, ...o,
  media: { capture: { targetFps: 30 }, ...o.media, screen: { dir: 'out', capture: { capFps: 30 }, net: { availOutKbps: 9000, rttMs: 20 }, ...o.screen, out: { video: { encFps: 30, sentFps: 30, encMs: 6, powerEfficientEncoder: true, qualityLimitationReason: 'none', ...o.v } } } } });
const many = (s, n = 10) => Array.from({ length: n }, () => s);
const stages = (snaps, info) => L.verdict(snaps, info).filter((r) => r.level === 'bad').map((r) => r.stage);

test('verdict: hər mərhələnin problemi öz adı ilə tapılır, problem yoxdursa "ok"', () => {
  assert.deepStrictEqual(L.verdict(many(snap())).map((r) => r.level), ['ok']);
  assert.deepStrictEqual(stages(many(snap({ screen: { capture: { capFps: 11 } } }))), ['tutma']);
  assert.deepStrictEqual(stages(many(snap({ v: { encMs: 80, sentFps: 11 } }))), ['kodlama']);
  assert.ok(stages(many(snap({ v: { sentFps: 12, qualityLimitationReason: 'bandwidth' } }))).every((x) => x === 'şəbəkə'));
  assert.deepStrictEqual(stages(many(snap({ media: { quality: { rx: { recv: 30, dec: 12 }, step: 0 } } }))), ['partnyor']);
  assert.deepStrictEqual(stages(many(snap({ sys: { cpu: 97, ramFreeMB: 8000 } }))), ['prosessor']);
  const rx = (video, fps = 30) => many({ t: 1, sys: { cpu: 10 }, media: { screen: { dir: 'in', in: { video } }, render: { stage: { fps } } } });
  assert.deepStrictEqual(stages(rx({ recvFps: 30, decFps: 12 }, 12)), ['dekod']);
  assert.deepStrictEqual(stages(rx({ recvFps: 30, decFps: 30 }, 14)), ['ekran']);
  assert.deepStrictEqual(stages(rx({ recvFps: 30, decFps: 30, loss: 9 })), ['şəbəkə']);
});

test('verdict: 60 seçilib, tənzimləyici 30-a keçib və hər şey axıcıdır → yalançı problem yoxdur', () => {
  const s = snap({ media: { capture: { targetFps: 60 }, quality: { h: 1080, fps: 30, step: 1, src: '1920x1080', why: 'cpu' } }, v: { encMs: 20 } });
  assert.deepStrictEqual(L.verdict(many(s)).filter((r) => r.level !== 'info' && r.level !== 'ok'), []);
});

test('verdict: 24 FPS-lik filmdə 35 ms normaldır; 30 FPS-lik film 24 kadrla tutulursa, yüklənmə görünür', () => {
  const at = (film, cap) => stages(many(snap({ yt: { paused: false, presentedFps: film }, screen: { capture: { capFps: cap } }, v: { encFps: 24, sentFps: 24, encMs: 35 } })));
  assert.ok(!at(24, 24).includes('kodlama'));
  assert.ok(!at(undefined, 24).includes('kodlama'));
  assert.ok(at(30, 24).includes('kodlama'));
});
test('verdict: ölçü yoxdursa uydurmur; dayanmış film günahlandırılmır; pozuq giriş çökdürmür', () => {
  assert.deepStrictEqual(L.verdict([]).map((r) => [r.level, r.stage]), [['info', 'paylaşım']]);
  assert.deepStrictEqual(stages(many(snap({ yt: { paused: true }, screen: { capture: { capFps: 1 } }, v: { sentFps: 1 } }))), []);
  for (const x of [null, undefined, 'x', [null, {}, { media: null }, { media: { screen: L.NA('failed', 'x') } }]]) assert.ok(Array.isArray(L.verdict(x)));
  assert.deepStrictEqual(L.fpsTable(null), {});
});

test('hesabat mətni nəticə, FPS cədvəli və sürət testi ilə başlayır', () => {
  const rep = { schema: 1, local: { snapshots: many(snap({ v: { encMs: 80, sentFps: 11 } }), 20), selfTest: { runs: [{ name: '1080p 30 fps', fps: 30, encMs: 5, enc: 'H264 X', encHw: true, decMs: 2, dec: 'Y', decHw: false, srcFps: 30 }, { name: 'z', error: 'e' }] } } };
  const txt = L.toText(rep);
  assert.ok(!/failed: nəticə/.test(txt));
  assert.ok(txt.indexOf('[0] NƏTİCƏ') < txt.indexOf('[1] Sistem'));
  assert.match(txt, /✖ \[kodlama\]/);
  assert.match(txt, /göndərilən +11 +11 +11 +11/);
  assert.match(txt, /Sürət testi 1080p 30 fps: 30 fps/);
});

// ---------- H.264 aparat profili ----------
test('H.264: Windows kimi 42e0 dəstəklənməyəndə aparat Baseline profili tapılır və SDP-də birinci olur', async () => {
  const hw = (...ids) => async (type) => ids.some((id) => type.includes(`profile-level-id=${id}`));
  assert.strictEqual(await Ql.h264Profile(hw('4200', '4d00', '6400')), '42001f', 'Windows');
  assert.strictEqual(await Ql.h264Profile(hw('42e0')), '42e01f', 'yalnız Constrained Baseline');
  assert.strictEqual(await Ql.h264Profile(hw('6400')), null, 'High-ın proqram ehtiyatı yoxdur');
  assert.strictEqual(await Ql.h264Profile(async () => false), null);
  const fm = (pt, pm, id) => [`a=rtpmap:${pt} H264/90000`, `a=fmtp:${pt} level-asymmetry-allowed=1;packetization-mode=${pm};profile-level-id=${id}`];
  const sdp = ['v=0', 'm=audio 9 UDP/TLS/RTP/SAVPF 111', 'm=video 9 UDP/TLS/RTP/SAVPF 96 97 102 103 104 105 45', 'a=rtpmap:96 VP8/90000', 'a=rtpmap:97 rtx/90000',
    ...fm(102, 0, '42002a'), ...fm(103, 1, '42e01f'), ...fm(104, 1, '42002a'), ...fm(105, 1, '4d001f'), 'a=rtpmap:45 AV1/90000', ''].join('\r\n');
  const order = (p) => /^m=video .*SAVPF (.*?)\r?$/m.exec(Ql.h264First(sdp, p))[1];
  assert.strictEqual(order('42001f'), '104 103 105 102 96 97 45', 'səviyyə fərqli olsa da profil tapılır');
  assert.strictEqual(order('42e01f'), '103 104 105 102 96 97 45');
  assert.strictEqual(order(null), '103 104 105 102 96 97 45', 'əl ilə seçilib: yalnız packetization-mode');
  assert.ok(Ql.h264First(sdp, '42001f').includes('m=audio 9 UDP/TLS/RTP/SAVPF 111\r\n'));
  const noH = sdp.replace(/H264/g, 'VP9');
  assert.strictEqual(Ql.h264First(noH, '42001f'), noH);
});

// ---------- Videokart ----------
test('gpu: standart — Windows-un seçimi; istifadəçi istəsə güclü kart; kodlayıcı yoxdursa və ya GPU iki dəfə düşsə növbəti açılışda adi seçim', () => {
  const gpu = require('../../main/gpu');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'syn-gpu-'));
  const sw = []; electron.app.commandLine.appendSwitch = (s) => sw.push(s);
  const start = (platform = 'win32') => { sw.length = 0; rec.appOn['child-process-gone'] = []; gpu.init(dir, platform); return sw.includes('force_high_performance_gpu'); };
  try {
    assert.strictEqual(start(), false, 'standart: güclü kart istənilmir');
    assert.deepStrictEqual([gpu.state().mode, gpu.state().blocked], ['default', null]);
    gpu.setMode('auto');
    assert.strictEqual(start('linux'), false);
    assert.strictEqual(start(), true);
    gpu.report({ enc: true, dec: true });
    assert.strictEqual(start(), true);
    gpu.report({ enc: false, dec: true });
    assert.strictEqual(gpu.state().blocked, 'no-encoder');
    assert.strictEqual(start(), false);
    gpu.setMode('auto');
    assert.strictEqual(start(), true, 'istifadəçi yenidən yandırdı');
    const gone = (reason) => rec.appOn['child-process-gone'].forEach((f) => f({}, { type: 'GPU', reason }));
    gone('clean-exit'); gone('clean-exit'); gone('crashed');
    assert.strictEqual(gpu.state().blocked, null);
    gone('crashed');
    assert.strictEqual(start(), false);
    gpu.setMode('default');
    assert.strictEqual(start(), false);
    assert.throws(() => gpu.setMode('x'));
    fs.writeFileSync(path.join(dir, 'gpu.json'), '{pozuq');
    assert.strictEqual(start(), false, 'korlanmış fayl → standart');
    fs.writeFileSync(path.join(dir, 'gpu.json'), 'null');
    assert.strictEqual(start(), false);
    // 2.1.0-ın faylı (versiyasız): səhv yoxlamanın "kodlayıcı yoxdur" nəticəsi atılır, qalanı saxlanılır
    const old = (j) => { fs.writeFileSync(path.join(dir, 'gpu.json'), JSON.stringify(j)); return [start(), gpu.state().mode, gpu.state().blocked]; };
    assert.deepStrictEqual(old({ mode: 'auto', blocked: 'no-encoder' }), [false, 'default', null]);
    assert.deepStrictEqual(old({ mode: 'auto', blocked: 'crash' }), [false, 'auto', 'crash']);
    assert.deepStrictEqual(old({ mode: 'auto', blocked: null }), [true, 'auto', null]);
    assert.deepStrictEqual(old({ v: 2, mode: 'auto', blocked: 'no-encoder' }), [false, 'auto', 'no-encoder']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('perfmon: sayğaclar davamlı deyil — paylaşımda qısa nümunə, dəqiqədə ən çox bir', () => {
  const perfmon = require('../../main/perfmon');
  const real = Date.now; let t = real(); Date.now = () => t;
  try {
    perfmon.setDeep(true);
    assert.strictEqual(perfmon.measuring(), false);
    assert.strictEqual(perfmon.probe('share-start'), true);
    assert.strictEqual(perfmon.measuring(), false, 'paylaşım əvvəlcə oturuşur');
    t += 11000; assert.strictEqual(perfmon.measuring(), true);
    assert.strictEqual(perfmon.probe('quality-step'), false);
    t += 20000; assert.strictEqual(perfmon.measuring(), false);
    t += 40000; assert.strictEqual(perfmon.probe('quality-step'), true);
    assert.strictEqual(perfmon.measuring(), true);
    perfmon.setDeep(false);
    assert.strictEqual(perfmon.measuring(), false);
    assert.strictEqual(perfmon.probe('x'), false);
  } finally { Date.now = real; perfmon.setDeep(false); }
});

// ---------- Kino pleyerinin ölçmələri: videonun kadr sürəti və təkrarlanan donma ----------
const REAL = require('../fixtures/player-stats.json');
const rows = (k) => REAL[k].map(([sec, vid, t, total, dropped, seeking, ahead, maxGapMs, paused, rate]) => ({ sec, vid, t, total, dropped, seeking, ahead, maxGapMs, paused: !!paused, rate }));
const series = (fps, n, o = {}) => Array.from({ length: n }, (_, i) => ({ vid: 1, t: i * 2, total: i * 2 * fps, dropped: 0, seeking: 0, ahead: 30, maxGapMs: 40, paused: false, rate: 1, ...o }));

test('real ölçmə: 30 FPS-lik film donanda da 60 sayılmır; donma AMD-də tapılır, RTX-də tapılmır', () => {
  for (const k of ['amd', 'rtx']) { const w = Ql.fpsWatch(); for (const s of rows(k)) assert.strictEqual(w.push(s), 30, `${k} ${s.sec}`); }
  const first = (k) => { const w = Ql.freezeWatch(); return rows(k).find((s) => w.push(s, s.sec * 1000))?.sec ?? null; };
  const at = first('amd');
  assert.ok(at !== null && at < 60, `AMD: ${at} san`);
  assert.strictEqual(first('rtx'), null);
});

test('fpsWatch.rate: videonun öz sürəti; az ölçmədə və yeni videoda bilinmir', () => {
  const w = Ql.fpsWatch(), s = series(23.976, 8);
  w.push(s[0]); w.push(s[1]);
  assert.strictEqual(w.rate, null);
  s.slice(2).forEach((x) => w.push(x));
  assert.strictEqual(w.rate, 24);
  w.push({ ...s[7], vid: 2 });
  assert.strictEqual(w.rate, null);
});
test('fpsWatch: 24/25/30 → 30, 48/50/60 → 60; pauza və sarıma pozmur; yeni video sıfırdan ölçülür', () => {
  for (const [f, want] of [[23.976, 30], [25, 30], [30, 30], [48, 60], [50, 60], [59.94, 60]]) {
    const w = Ql.fpsWatch(); series(f, 8).forEach((s) => w.push(s)); assert.strictEqual(w.fps, want, `${f}`);
  }
  const w = Ql.fpsWatch();
  series(60, 3).forEach((s) => w.push(s));
  assert.strictEqual(w.fps, 30, 'iki müqayisə hələ azdır');
  series(60, 6).forEach((s) => w.push(s));
  assert.strictEqual(w.fps, 60);
  w.push({ ...series(60, 1)[0], t: 500, total: 900, seeking: 1 }); w.push(null);
  assert.strictEqual(w.fps, 60);
  series(30, 5, { vid: 2 }).forEach((s) => w.push(s));
  assert.strictEqual(w.fps, 60, 'yeni video hələ ölçülür');
  series(30, 7, { vid: 2 }).forEach((s) => w.push(s));
  assert.strictEqual(w.fps, 30);
  const x2 = Ql.fpsWatch(); series(30, 8, { rate: 2 }).forEach((s) => x2.push(s));
  assert.strictEqual(x2.fps, 60, '2x sürətlə 30 FPS-lik video ekranda 60-dır');
});

test('freezeWatch: internet kəsilməsi, sarıma və pauza donma sayılmır; köhnə donmalar unudulur', () => {
  const go = (o, step = 2000) => { const w = Ql.freezeWatch(); return series(30, 12, { maxGapMs: 900, ...o }).some((s, i) => w.push({ ...s, ...(o.f?.(i)) }, i * step)); };
  assert.strictEqual(go({}), true);
  assert.strictEqual(go({ ahead: 0.5 }), false, 'bufer boşdur: internet');
  assert.strictEqual(go({ f: (i) => ({ seeking: i }) }), false);
  assert.strictEqual(go({ paused: true }), false);
  assert.strictEqual(go({}, 25000), false, '60 saniyədə 4-dən az');
});

test('gpu.suggest: yalnız Windows, elektrikdə, standart seçimdə və həqiqətən güclü, işlək ikinci kart olanda', () => {
  const gpu = require('../../main/gpu');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'syn-gpu-'));
  const amd = { name: 'AMD Radeon(TM) Graphics', status: 'OK', errCode: 0, vramMB: 512, chromiumActive: true };
  const rtx = { name: 'NVIDIA GeForce RTX 5060 Laptop GPU', status: 'OK', errCode: 0, vramMB: 8151, chromiumActive: false };
  const s = (g, bat = false, pl = 'win32') => gpu.suggest(g, bat, pl);
  try {
    gpu.init(dir, 'win32');
    assert.strictEqual(s([amd, rtx]), rtx.name);
    assert.strictEqual(s([amd, rtx], true), null, 'batareya');
    assert.strictEqual(s([amd, rtx], false, 'linux'), null);
    assert.strictEqual(s([amd]), null);
    assert.strictEqual(s([{ ...amd, chromiumActive: false }, { ...rtx, chromiumActive: true }]), null, 'güclü kart onsuz da işləyir');
    assert.strictEqual(s([amd, { ...rtx, errCode: 22 }]), null, 'söndürülmüş kart');
    assert.strictEqual(s([amd, { ...rtx, vramMB: 1024 }]), null, 'zəif ikinci kart');
    for (const bad of [null, undefined, {}, []]) assert.strictEqual(s(bad), null);
    gpu.setMode('auto');
    assert.strictEqual(s([amd, rtx]), null, 'artıq seçilib');
    gpu.init(dir, 'win32');
    gpu.report({ enc: false, dec: true });
    gpu.setMode('default');
    assert.strictEqual(s([amd, rtx]), null, 'problem çıxmış kart açar söndürüləndən sonra da təklif olunmur');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('freezeWatch: yarımçıq internet, +10 san basmaq və saniyədə 1 kadrlıq video donma sayılmır', () => {
  const hit = (list) => { const w = Ql.freezeWatch(); return list.findIndex((s, i) => w.push(s, i * 2000)); };
  const base = series(30, 40);
  // hər 8 saniyədən bir bufer bitir, növbəti ölçməyə qədər yenidən dolur
  assert.strictEqual(hit(base.map((s, i) => ({ ...s, ahead: i % 4 === 2 ? 0.4 : 4.5, maxGapMs: i % 4 === 3 ? 1500 : 40 }))), -1, 'internet');
  // sarımanın ilk kadrı növbəti ölçmədən sonra gəlir: boşluq sarımanındır
  assert.strictEqual(hit(base.map((s, i) => ({ ...s, seeking: Math.floor(i / 3), t: s.t + Math.floor(i / 3) * 10, ahead: i % 3 === 0 ? 0.2 : 20, maxGapMs: i % 3 === 1 ? 900 : 40 }))), -1, 'sarıma');
  assert.strictEqual(hit(series(1, 40, { maxGapMs: 1000 })), -1, 'şəkilli musiqi videosu');
  assert.ok(hit(series(24, 40, { maxGapMs: 900 })) > 0, 'əsl donma tapılır');
});

test('fpsWatch: 60 FPS-lik video zəif kartda donanda 60 ↔ 30 tullanmır (real AMD ölçməsi, kadrlar 2 qat)', () => {
  const w = Ql.fpsWatch();
  const got = rows('amd').map((s) => w.push({ ...s, total: s.total * 2 }));
  assert.ok(got.indexOf(60) >= 0 && got.indexOf(60) < 8);
  assert.ok(got.slice(got.indexOf(60)).every((f) => f === 60));
  // 60 FPS-lik videodan 30 FPS-lik filmə keçid, kompüter hər 8 saniyədən bir kadr itirir: yenə 30-a qayıdır
  const x = Ql.fpsWatch();
  series(60, 8).forEach((s) => x.push(s));
  assert.strictEqual(x.fps, 60);
  series(30, 15, { vid: 2 }).forEach((s, i) => x.push({ ...s, dropped: Math.floor(i / 4) * 10 }));
  assert.strictEqual(x.fps, 30);
});

test('reindex: yalnız kadr sürəti dəyişəndə tapılmış pillə qalır', () => {
  const l30 = Ql.ladder(1920, 1080, 30), l60 = Ql.ladder(1920, 1080, 60);
  const go = (from, i, to, o) => { const r = Ql.reindex(to, from[i], { index: i, start: 0, hw: true, fpsOnly: true, ...o }); return [Math.round(to[r].h), to[r].fps]; };
  assert.deepStrictEqual(go(l30, 0, l60), [1080, 60], 'ən yuxarı → 60');
  assert.deepStrictEqual(go(l60, 0, l30), [1080, 30]);
  assert.deepStrictEqual(go(l60, 1, l30), [1080, 30]);
  assert.deepStrictEqual(go(l30, 2, l60), [720, 30], 'azaldılmış pillə qalır');
  assert.deepStrictEqual(go(l30, 0, l60, { hw: false, start: 2 }), [1080, 30], 'zəif kompüter 900p-yə düşmür');
  assert.deepStrictEqual(go(l60, 1, l30, { hw: false, start: 1 }), [1080, 30]);
  // Pəncərənin ölçüsü dəyişəndə əvvəlki qayda: hündürlük saxlanılır, başlanğıcdan yuxarı qalxmır
  assert.strictEqual(Ql.reindex(l30, l30[2], { index: 2, start: 0, hw: true }), 2);
  assert.strictEqual(Ql.reindex(l30, l30[0], { index: 0, start: 1, hw: false }), 1);
});
