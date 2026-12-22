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
