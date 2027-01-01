// Diaqnostika (v2.0.2): kitabxana (təmizləmə, WebRTC statistikası, saat fərqi, hesabat), Windows çıxışlarının
// parserləri (netsh, powercfg, ASUS ACPI, DXGI, nvidia-smi, GPU sayğacları) və sessiya faylı.
'use strict';
require('./electron-stub');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const L = require('../../src/lib/diag-lib');
const sysinfo = require('../../main/sysinfo');
const perfmon = require('../../main/perfmon');

// ---------------------------------------------------------------------------
// Təmizləmə (məxfilik)
// ---------------------------------------------------------------------------
test('sanitize: IP, e-poçt, URL, otaq kodu, token, MAC, istifadəçi qovluğu çıxarılır', () => {
  const room = 'gizli-otaq-77';
  const input = {
    ip: '192.168.1.5', address: '10.0.0.2', candidate: 'candidate:1 1 udp 2122260223 192.168.1.5 50000 typ host', sdp: 'v=0...', url: 'https://www.youtube.com/watch?v=abc',
    message: 'salam', email: 'x@y.az', token: 'abc', room,
    note: `IP 85.132.10.20 ilə, e-poçt ali.veli@mail.com, səhifə https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1, otaq ${room}`,
    path: 'C:\\Users\\Haci\\AppData\\Roaming\\Synpeer', unix: '/home/haci/.config/Synpeer',
    mac: 'AA:BB:CC:DD:EE:FF', v6: 'fe80:0000:0000:0000:0204:61ff:fe9d:f156', jwt: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abcdefghijk',
    nostr: 'nsec1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq', hex: 'a'.repeat(64),
    nested: { list: [{ relatedAddress: '1.2.3.4', ok: 5 }] },
  };
  const out = L.sanitize(input, { secrets: [room] });
  const json = JSON.stringify(out);
  for (const k of ['"ip"', '"address"', '"candidate"', '"sdp"', '"url"', '"message"', '"email"', '"token"', '"room"', '"relatedAddress"']) assert.ok(!json.includes(k), `${k} açarı qalmamalıdır`);
  for (const bad of ['85.132.10.20', 'ali.veli@mail.com', 'dQw4w9WgXcQ', room, 'Haci', '/home/haci', 'AA:BB:CC:DD:EE:FF', 'fe80:', 'eyJhbGci', 'nsec1', 'a'.repeat(64)]) assert.ok(!json.includes(bad), `"${bad}" qalmamalıdır`);
  assert.match(out.note, /www\.youtube\.com/, 'URL-dən yalnız domen qalır');
  assert.strictEqual(out.nested.list[0].ok, 5, 'adi dəyərlər qalır');
});

test('sanitize: versiyalar, sürücü nömrələri, ölçülər və vaxtlar dəyişmir', () => {
  const input = { version: '2.0.2', chrome: '156.0.8078.157', driver: '32.0.15.6614', os: '10.0.26100', t: 1797913131472, fps: 29.97, gpu: 'NVIDIA GeForce RTX 5060 Laptop GPU', res: '1920x1080' };
  assert.deepStrictEqual(L.sanitize(input), input);
});

test('NA: dəstəklənməyən / alınmayan / aktiv olmayan ayrıca qeyd olunur', () => {
  const a = L.NA('unsupported', 'yalnız Windows');
  assert.ok(L.isNA(a) && a.na === 'unsupported' && a.why === 'yalnız Windows');
  assert.strictEqual(L.NA('failed', 'x').na, 'failed');
  assert.ok(!L.isNA(0) && !L.isNA(null) && !L.isNA({ a: 1 }));
});

// ---------------------------------------------------------------------------
// WebRTC statistikası: göndərilən və gələn qarışmır
// ---------------------------------------------------------------------------
function fakeStats({ t, framesEncoded, bytesSent, framesDecoded, bytesReceived, msFrames, impl = 'NVIDIA H264', limit = 'none' }) {
  return [
    { id: 'T', type: 'transport', selectedCandidatePairId: 'CP', iceState: 'connected', dtlsState: 'connected' },
    { id: 'CP', type: 'candidate-pair', timestamp: t, state: 'succeeded', nominated: true, localCandidateId: 'LC', remoteCandidateId: 'RC', currentRoundTripTime: 0.012, availableOutgoingBitrate: 9e6, bytesSent, bytesReceived },
    { id: 'LC', type: 'local-candidate', candidateType: 'host', protocol: 'udp', address: '192.168.1.5', networkType: 'wifi' },
    { id: 'RC', type: 'remote-candidate', candidateType: 'srflx', protocol: 'udp', address: '85.1.2.3' },
    { id: 'CO', type: 'codec', mimeType: 'video/H264', clockRate: 90000, sdpFmtpLine: 'profile-level-id=42e01f' },
    { id: 'OV', type: 'outbound-rtp', kind: 'video', timestamp: t, codecId: 'CO', framesEncoded, framesSent: framesEncoded, bytesSent, totalEncodeTime: framesEncoded * 0.004, frameWidth: 1920, frameHeight: 1080, ...(impl ? { encoderImplementation: impl } : {}), powerEfficientEncoder: true, qualityLimitationReason: limit, targetBitrate: 8e6 },
    { id: 'MS', type: 'media-source', kind: 'video', timestamp: t, frames: msFrames, framesPerSecond: 30, width: 1920, height: 1080 },
    { id: 'IV', type: 'inbound-rtp', kind: 'video', timestamp: t, codecId: 'CO', framesReceived: framesDecoded, framesDecoded, framesDropped: 0, bytesReceived, totalDecodeTime: framesDecoded * 0.003, frameWidth: 1280, frameHeight: 720, decoderImplementation: 'D3D11VideoDecoder', packetsReceived: 1000, packetsLost: 0 },
  ];
}

test('extractStats + summarize: kodlama/dekod FPS, tutma FPS, kbps və bağlantı ayrıca hesablanır', () => {
  const a = L.extractStats(fakeStats({ t: 1000, framesEncoded: 100, bytesSent: 1e6, framesDecoded: 50, bytesReceived: 5e5, msFrames: 110 }));
  const b = L.extractStats(fakeStats({ t: 2000, framesEncoded: 130, bytesSent: 2e6, framesDecoded: 74, bytesReceived: 1e6, msFrames: 140 }));
  const s = L.summarize(b, a);
  assert.strictEqual(s.out.video.encFps, 30);
  assert.strictEqual(s.in.video.decFps, 24, 'gələn video göndərilənlə qarışmır');
  assert.strictEqual(s.capture.capFps, 30);
  assert.strictEqual(s.out.video.codec, 'H264');
  assert.strictEqual(s.out.video.encoderImplementation, 'NVIDIA H264');
  assert.strictEqual(s.out.video.kbps, 8000);
  assert.strictEqual(s.net.rttMs, 12);
  assert.strictEqual(s.net.local, 'host');
  assert.strictEqual(s.net.remote, 'srflx');
  assert.ok(!JSON.stringify(s).includes('192.168') && !JSON.stringify(s).includes('85.1.2.3'), 'namizəd IP-ləri hesabata düşmür');
  assert.ok(Math.abs(s.out.video.encMs - 4) < 0.01 && Math.abs(s.in.video.decMs - 3) < 0.01);
});

test('summarize: ilk ölçmədə fərq yoxdur (rate-lər boş), encoderImplementation olmayanda sahə yoxdur', () => {
  const st = fakeStats({ t: 1000, framesEncoded: 10, bytesSent: 1, framesDecoded: 1, bytesReceived: 1, msFrames: 1, impl: null });
  const s = L.summarize(L.extractStats(st), null);
  assert.ok(s.out.video.encFps === undefined || s.out.video.encFps === null);
  assert.ok(!('encoderImplementation' in s.out.video), 'yoxdursa uydurulmur (hesabatda N/A yazılır)');
});

test('summarize: yenidən qoşulmada (yeni RTP id-ləri) mənfi FPS yaranmır', () => {
  const a = L.extractStats(fakeStats({ t: 1000, framesEncoded: 5000, bytesSent: 9e7, framesDecoded: 4000, bytesReceived: 5e7, msFrames: 5000 }));
  const fresh = fakeStats({ t: 2000, framesEncoded: 20, bytesSent: 1e5, framesDecoded: 15, bytesReceived: 5e4, msFrames: 20 }).map((r) => (r.type === 'outbound-rtp' || r.type === 'inbound-rtp' ? { ...r, id: r.id + '2' } : r));
  const s = L.summarize(L.extractStats(fresh), a);
  for (const v of [s.out.video.encFps, s.in.video.decFps, s.out.video.kbps]) assert.ok(v === undefined || v === null || v >= 0, `mənfi olmamalıdır: ${v}`);
});

// ---------------------------------------------------------------------------
// Saat fərqi və birləşmiş zaman xətti
// ---------------------------------------------------------------------------
test('clockOffset: ən kiçik RTT-li ölçmə seçilir; partnyorun saatı 500 ms irəlidir', () => {
  const samples = [
    { t0: 1000, t1: 1560, t3: 1100 }, // RTT 100, offset 510
    { t0: 2000, t1: 2510, t3: 2020 }, // RTT 20, offset 500
    { t0: 3000, t1: 3600, t3: 3200 },
  ];
  assert.deepStrictEqual(L.clockOffset(samples), { rtt: 20, offset: 500 });
  assert.strictEqual(L.clockOffset([]), null);
});

test('mergeTimeline: partnyorun hadisələri saat fərqi ilə düzəldilir və sıralanır', () => {
  const tl = L.mergeTimeline([{ t: 1000, type: 'a' }, { t: 3000, type: 'c' }], [{ t: 2600, type: 'b' }], 500);
  assert.deepStrictEqual(tl.map((e) => `${e.side}${e.type}@${e.t}`), ['La@1000', 'Pb@2100', 'Lc@3000']);
});

test('toText: boş/N/A hesabat da çökmədən mətnə çevrilir; anomaliya və bölmələr var', () => {
  const rep = { schema: 1, generatedAt: Date.now(), sessionId: 'abcd1234', remoteStatus: 'partnyor cavab vermədi', clock: null,
    local: { role: 'host', app: { version: '2.0.2' }, system: L.NA('unsupported', 'brauzer'), events: [], snapshots: [{ t: Date.now(), sys: { cpu: 10 }, media: { screen: { out: { video: { encFps: 9, encoderImplementation: 'libvpx', qualityLimitationReason: 'cpu' } } } } }] },
    remote: L.NA('failed', 'partnyor cavab vermədi') };
  const txt = L.toText(rep);
  for (const s of ['[1] Sistem', '[8] YouTube', 'PARTNYOR', 'N/A (failed: partnyor cavab vermədi)', 'kodlama 9 fps (cpu, libvpx)']) assert.ok(txt.includes(s), s);
});

test('anomalies: video dayananda aşağı tutma FPS-i xəta sayılmır', () => {
  const snap = (paused) => ({ t: 1, yt: { paused }, media: { screen: { capture: { capFps: 1 }, out: { video: { encFps: 1 } } } } });
  assert.strictEqual(L.anomalies({ snapshots: [snap(true)] }).length, 0);
  assert.ok(L.anomalies({ snapshots: [snap(false)] }).length >= 2);
});

test('chunk: hissələr birləşəndə eyni mətn alınır', () => {
  const s = 'x'.repeat(100001);
  const parts = L.chunk(s, 32000);
  assert.strictEqual(parts.length, 4);
  assert.strictEqual(parts.join(''), s);
});

test('gzipB64/gunzipB64: gediş-dönüş eyni JSON-u qaytarır', { skip: typeof CompressionStream === 'undefined' }, async () => {
  const obj = { a: 'Azərbaycan ə ğ ı ö ş ü ç', n: Array.from({ length: 2000 }, (_, i) => i) };
  const back = JSON.parse(await L.gunzipB64(await L.gzipB64(JSON.stringify(obj))));
  assert.deepStrictEqual(back, obj);
});

// ---------------------------------------------------------------------------
// Windows çıxışlarının parserləri
// ---------------------------------------------------------------------------
const NETSH_EN = `
There is 1 interface on the system:

    Name                   : Wi-Fi
    Description            : MediaTek Wi-Fi 7 MT7925 Wireless LAN Card
    GUID                   : 1234abcd-0000-0000-0000-000000000000
    Physical address       : aa:bb:cc:dd:ee:ff
    Interface type         : Primary
    State                  : connected
    SSID                   : HomeNet-5G
    AP BSSID               : 11:22:33:44:55:66
    Band                   : 5 GHz
    Channel                : 44
    Network type           : Infrastructure
    Radio type             : 802.11ax
    Authentication         : WPA3-Personal
    Cipher                 : CCMP
    Connection mode        : Auto Connect
    Receive rate (Mbps)    : 1201
    Transmit rate (Mbps)   : 960.5
    Signal                 : 88%
    Rssi                   : -52
    Profile                : HomeNet-5G
`;
const NETSH_TR = `
    Ad                     : Wi-Fi
    Durum                  : bağlandı
    SSID                   : Ev
    BSSID                  : 11:22:33:44:55:66
    Bant                   : 2,4 GHz
    Kanal                  : 6
    Radyo türü             : 802.11n
    Kimlik doğrulaması     : WPA2-Kişisel
    Alma hızı (Mbps)       : 144,4
    Aktarım hızı (Mbps)    : 72
    Sinyal                 : 61%
`;

test('parseWlan: ingilis və türk dilli netsh — siqnal, zolaq, sürət; SSID/BSSID/MAC yoxdur', () => {
  const en = sysinfo.parseWlan(NETSH_EN);
  assert.strictEqual(en.signalPct, 88);
  assert.strictEqual(en.band, '5 GHz');
  assert.strictEqual(en.channel, 44);
  assert.strictEqual(en.radio, '802.11ax');
  assert.strictEqual(en.rxMbps, 1201);
  assert.strictEqual(en.txMbps, 960.5);
  assert.strictEqual(en.rssi, -52);
  assert.ok(!JSON.stringify(en).match(/HomeNet|11:22|aa:bb/i), 'SSID/BSSID/MAC olmamalıdır');
  const tr = sysinfo.parseWlan(NETSH_TR);
  assert.strictEqual(tr.signalPct, 61);
  assert.strictEqual(tr.band, '2.4 GHz');
  assert.strictEqual(tr.rxMbps, 144.4);
  assert.strictEqual(tr.txMbps, 72);
  assert.ok(!JSON.stringify(tr).includes('Ev"'));
  assert.strictEqual(sysinfo.parseWlan('The Wireless AutoConfig Service (wlansvc) is not running.'), null);
});

test('parsePlan / overlayName: Windows enerji planı və rejimi', () => {
  assert.strictEqual(sysinfo.parsePlan('Power Scheme GUID: 381b4222-f694-41f0-9685-ff5bb260df2e  (Balanced)'), 'Balanced {381b4222-f694-41f0-9685-ff5bb260df2e}');
  assert.match(sysinfo.parsePlan('GUID: 8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c'), /^High performance/);
  assert.strictEqual(sysinfo.overlayName('961CC777-2547-4F9D-8174-7D86181B8A7A'), 'Ən yaxşı enerji səmərəliliyi');
  assert.strictEqual(sysinfo.parsePlan(''), null);
});

test('decodeAsus: Turbo/Silent, Eco, MUX (Ultimate/Optimus), dəstəklənməyən', () => {
  assert.match(sysinfo.decodeAsus({ perf: 0x10001, eco: 0x10000, mux: 0x10001 }).perfMode, /^Turbo/);
  assert.match(sysinfo.decodeAsus({ perf: 0x10002 }).perfMode, /^Silent/);
  assert.match(sysinfo.decodeAsus({ perf: 0x10000, eco: 0x10001 }).gpuMode, /^Eco/);
  assert.match(sysinfo.decodeAsus({ eco: 0x10000, mux: 0x10000 }).gpuMode, /^Ultimate/);
  assert.match(sysinfo.decodeAsus({ eco: 0x10000, mux: 0x10001 }).gpuMode, /Optimus/);
  const none = sysinfo.decodeAsus({ perf: 0xfffffffe, eco: 0, mux: null });
  assert.ok(L.isNA(none.perfMode) && L.isNA(none.gpuMode));
});

test('parseDxgi: C# çıxışı (luid|ven|dev|MB|flags|ad); proqram adapteri atılır', () => {
  const list = sysinfo.parseDxgi([
    '0x00000000_0x0000D1A3|4318|10405|8031|0|NVIDIA GeForce RTX 5060 Laptop GPU',
    '0x00000000_0x0000C2B4|4098|5056|512|0|AMD Radeon(TM) 610M',
    '0x00000000_0x0000E000|5140|140|0|2|Microsoft Basic Render Driver',
  ]);
  assert.strictEqual(list.length, 2);
  assert.deepStrictEqual(list[0], { luid: '0x00000000_0x0000d1a3', vendorId: 4318, deviceId: 10405, vramMB: 8031, name: 'NVIDIA GeForce RTX 5060 Laptop GPU' });
});

test('mergeGpus + inferGpuMode: Chromium-un aktiv GPU-su və hibrid rejim', () => {
  const win = { gpus: [
    { name: 'AMD Radeon(TM) 610M', pnp: 'PCI\\VEN_1002&DEV_13C0&SUBSYS', driver: '31.0.24033', status: 'OK', ram: 536870912 },
    { name: 'NVIDIA GeForce RTX 5060 Laptop GPU', pnp: 'PCI\\VEN_10DE&DEV_28A5&SUBSYS', driver: '32.0.15.6614', status: 'OK', ram: 4293918720 },
  ], vram: [{ desc: 'NVIDIA GeForce RTX 5060 Laptop GPU', mem: 8589934592 }] };
  const chromium = { devices: [{ vendorId: 0x1002, deviceId: 0x13c0, active: true }, { vendorId: 0x10de, deviceId: 0x28a5, active: false }] };
  const dx = sysinfo.parseDxgi(['0x00000000_0x0000D1A3|4318|10405|8031|0|NVIDIA GeForce RTX 5060 Laptop GPU']);
  const g = sysinfo.mergeGpus(win, chromium, dx);
  assert.strictEqual(g.length, 2);
  assert.strictEqual(g[0].chromiumActive, true, 'Chromium daxili Radeon-u istifadə edir');
  assert.strictEqual(g[1].chromiumActive, false);
  assert.strictEqual(g[1].vendor, 'NVIDIA');
  assert.strictEqual(g[1].vramMB, 8192, 'registr qwMemorySize 4 GB limitli WMI-dən üstündür');
  assert.strictEqual(g[1].luid, '0x00000000_0x0000d1a3');
  assert.match(sysinfo.inferGpuMode(g), /^Hibrid/);
  assert.match(sysinfo.inferGpuMode([g[0]]), /Yalnız bir GPU/);
});

// ---------------------------------------------------------------------------
// Performans monitoru hesablamaları
// ---------------------------------------------------------------------------
test('cpuDelta: os.cpus() fərqlərindən cəmi və nüvə yükü', () => {
  const c = (user, idle) => ({ times: { user, nice: 0, sys: 0, irq: 0, idle } });
  const r = perfmon.cpuDelta([c(0, 0), c(0, 0)], [c(50, 50), c(100, 0)]);
  assert.deepStrictEqual(r, { total: 75, cores: [50, 100] });
  assert.strictEqual(perfmon.cpuDelta(null, [c(1, 1)]), null);
});

test('parseCounters: Synpeer proseslərinin GPU mühərrikləri GPU adı ilə; sistem sayğacları', () => {
  const luid = new Map([['0x00000000_0x0000d1a3', 'RTX 5060'], ['0x00000000_0x0000c2b4', 'Radeon 610M']]);
  const items = [
    { o: 'gpu engine', c: 'utilization percentage', i: 'pid_1234_luid_0x00000000_0x0000C2B4_phys_0_eng_0_engtype_3D', v: 42 },
    { o: 'gpu engine', c: 'utilization percentage', i: 'pid_1234_luid_0x00000000_0x0000C2B4_phys_0_eng_3_engtype_VideoEncode', v: 65 },
    { o: 'gpu engine', c: 'utilization percentage', i: 'pid_999_luid_0x00000000_0x0000D1A3_phys_0_eng_0_engtype_3D', v: 30 },
    { o: 'gpu adapter memory', c: 'dedicated usage', i: 'luid_0x00000000_0x0000D1A3_phys_0', v: 1073741824 },
    { o: 'gpu process memory', c: 'dedicated usage', i: 'pid_1234_luid_0x00000000_0x0000C2B4_phys_0', v: 209715200 },
    { o: 'processor information', c: '% processor performance', i: '_total', v: 150 },
    { o: 'processor information', c: 'processor frequency', i: '_total', v: 2500 },
    { o: 'processor', c: '% dpc time', i: '_total', v: 0.75 },
    { o: 'memory', c: 'available mbytes', i: '', v: 20480 },
    { o: 'gpu engine', c: 'utilization percentage', i: 'garbage', v: 'x' },
  ];
  const r = perfmon.parseCounters(items, new Set([1234]), luid);
  assert.deepStrictEqual(r.engines, { 'Radeon 610M': { '3D': 42, VideoEncode: 65 } }, 'yalnız Synpeer prosesləri (pid 1234)');
  assert.strictEqual(r.adapters['RTX 5060'].eng['3D'], 30, 'adapterin ümumi yükü bütün proseslərdən');
  assert.strictEqual(r.adapters['RTX 5060'].dedMB, 1024);
  assert.deepStrictEqual(r.ourMemMB['Radeon 610M'], { ded: 200, sh: 0 });
  assert.strictEqual(r.cpu.mhz, 3750, 'real tezlik = baza × performans%');
  assert.strictEqual(r.sys.dpcPct, 0.75);
  assert.strictEqual(r.sys.availMB, 20480);
});

test('parseNvidia: tam sorğu, N/A və dəstəklənməyən sahələr atılır', () => {
  const out = 'NVIDIA GeForce RTX 5060 Laptop GPU, 576.88, 35, 12, 48, 0, 61, 42.50, 1500, 8188, 2100, 8001, P0, 1, 59, 3200, 0x0000000000000000\n';
  const g = perfmon.parseNvidia(out, perfmon.NV_FULL)[0];
  assert.strictEqual(g.name, 'NVIDIA GeForce RTX 5060 Laptop GPU');
  assert.strictEqual(g.enc, 48);
  assert.strictEqual(g.dec, 0);
  assert.strictEqual(g.powerW, 42.5);
  assert.strictEqual(g.encFps, 59);
  assert.strictEqual(g.pstate, 'P0');
  const na = perfmon.parseNvidia('RTX, 576.88, [N/A], 0, [Not Supported], 0, 55, [N/A], 100, 8188, 210, 405, P8', perfmon.NV_BASE)[0];
  assert.ok(!('util' in na) && !('enc' in na) && !('powerW' in na));
  assert.strictEqual(na.temp, 55);
});

test('media.cleanStats: YouTube statistikasından URL-lər və artıq sahələr çıxarılır', () => {
  const media = require('../../main/media');
  const r = media.cleanStats({ vw: 1920, vh: 1080, t: 12.3456, dropped: 3, paused: false, why: 'Xəta https://www.youtube.com/watch?v=abc', nerds: { codecs: 'vp09 (399) https://x.y/z', bandwidth: '50 Mbps' }, evil: { a: 1 }, quality: 'hd1080' });
  assert.strictEqual(r.vw, 1920);
  assert.strictEqual(r.t, 12.35);
  assert.strictEqual(r.quality, 'hd1080');
  assert.ok(!('evil' in r));
  assert.ok(!JSON.stringify(r).includes('http'), 'ünvan qalmamalıdır');
  assert.strictEqual(media.cleanStats(null), null);
});

// ---------------------------------------------------------------------------
// Sessiya faylı (çökmədən sonra əvvəlki sessiya oxunur)
// ---------------------------------------------------------------------------
test('diag sessiyası: JSONL fayl, əvvəlki sessiya (düzgün bağlanmayıb), son ölçmə', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'syn-diag-'));
  try {
    const prev = path.join(dir, 'session-2026-01-01T00-00-00-000Z.jsonl');
    fs.writeFileSync(prev, [
      JSON.stringify({ k: 'ev', e: { t: 1, src: 'M', type: 'app-started' } }),
      JSON.stringify({ k: 'snap', s: { t: 2, sys: { cpu: 99 } } }),
      JSON.stringify({ k: 'ev', e: { t: 3, src: 'R', type: 'share-start' } }),
      '{"k":"ev","e":{yarımçıq', // çökmə zamanı yarımçıq qalan sətir
    ].join('\n'));
    delete require.cache[require.resolve('../../main/diag')];
    const diag = require('../../main/diag');
    diag.event('M', 'early'); // sessiyadan əvvəl
    const f = diag.startSession(dir);
    assert.ok(f && f !== prev);
    diag.event('R', 'share-start', { source: 'Kino' });
    diag.snapshot({ t: 5, sys: { cpu: 10 } });
    diag.endSession('quit');
    const lines = fs.readFileSync(f, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.ok(lines.some((r) => r.k === 'ev' && r.e.type === 'early'), 'sessiyadan əvvəlki hadisə də yazılır');
    assert.ok(lines.some((r) => r.k === 'snap' && r.s.sys.cpu === 10));
    assert.strictEqual(lines.at(-1).e.type, 'app-closed');
    const p = diag.previousSession();
    assert.strictEqual(p.file, path.basename(prev));
    assert.strictEqual(p.endedCleanly, false, 'app-closed yoxdur → çökmə/zorla bağlanma');
    assert.strictEqual(p.lastSnapshot.sys.cpu, 99);
    assert.strictEqual(p.lastEventAt, 3);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------------------
// Yoxlamada tapılan xətaların təkrarlanmaması
// ---------------------------------------------------------------------------
test('scrubString: IPv4-mapped IPv6, sxemsiz ünvan, boşluqlu istifadəçi adı, böyük mətn tez işlənir', () => {
  assert.strictEqual(L.scrubString('::ffff:192.168.1.5 rədd'), '[ip] rədd');
  assert.strictEqual(L.scrubString('youtube.com/watch?v=abc&token=1 açıldı'), 'youtube.com açıldı');
  assert.ok(!/Veliyev|Eli/.test(L.scrubString("ENOENT 'C:\\Users\\Eli Veliyev\\AppData\\x'")));
  assert.strictEqual(L.scrubString('connect ETIMEDOUT 140.82.112.3:443'), 'connect ETIMEDOUT [ip]:443');
  assert.strictEqual(L.scrubString('fe80::1%eth0 və 21:07:33.123'), '[ip] və 21:07:33.123', 'saat dəyişmir');
  const t0 = Date.now();
  for (const c of ['a', '1:', 'a.', '::', 'a@']) for (let i = 0; i < 50; i++) L.scrubString(c.repeat(4000));
  assert.ok(Date.now() - t0 < 3000, `düşmən mətn yavaşlatmır (${Date.now() - t0} ms)`);
});

test('sanitize budget: həddən böyük kənar hesabat rədd edilir', () => {
  assert.throws(() => L.sanitize(Array.from({ length: 100 }, () => ({ a: 1 })), { budget: { left: 50 } }), /çox böyükdür/);
});

test('rates: axın kəsiləndə "0% itki" uydurulmur; olmayan sayğac 0 kimi yazılmır', () => {
  const base = { id: 'x', kind: 'video', framesDecoded: 10, bytesReceived: 100, packetsReceived: 5, packetsLost: 0 };
  const r = L.rates({ ...base, timestamp: 2000 }, { ...base, timestamp: 1000 });
  assert.ok(!('loss' in r) && r.noPackets === true && r.kbps === 0);
  const gone = L.rates({ timestamp: 2000, bytesReceived: 5 }, { timestamp: 1000 });
  assert.ok(!('kbps' in gone));
});

test('toText: xəta səbəbləri görünür; pozuq partnyor hesabatı ixracı dayandırmır', () => {
  const txt = L.toText({ schema: 1, clock: null, local: { error: L.NA('failed', 'IPC'), system: { winError: L.NA('failed', 'timeout') } }, remote: { system: { gpus: [null, { name: 'GPU-X' }] }, latest: { media: { screen: L.NA('failed', 'getStats') }, proc: 5 }, snapshots: 'x', events: [null] } });
  for (const x of ['N/A (failed: IPC)', 'N/A (failed: timeout)', 'GPU-X', 'N/A (failed: getStats)', 'saat fərqi N/A']) assert.ok(txt.includes(x), x);
  assert.ok(!txt.includes('undefined'), 'hesabatda "undefined" yoxdur');
});

test('decodeAsus: icazə xətası "dəstəklənmir" yox, "alınmadı" kimi yazılır', () => {
  const r = sysinfo.decodeAsus({ perf: 'ERR Access denied', eco: 'ERR Access denied' });
  assert.strictEqual(r.perfMode.na, 'failed');
  assert.match(r.gpuMode.why, /Access denied/);
});

test('withReasons: ölçülməyən bölmələrin səbəbi var', () => {
  const r = perfmon.withReasons({ t: 1, sys: {} });
  for (const x of [r.win, r.gpu.engines, r.gpu.nv, r.sys.wifi]) assert.ok(L.isNA(x) && x.why);
});

// Skriptlərin özü: PowerShell varsa (Windows; GitHub ubuntu-da da pwsh var) həqiqətən icra olunur
const { spawnSync } = require('child_process');
const PS = [process.env.SYNPEER_TEST_PWSH, 'powershell.exe', 'pwsh'].filter(Boolean).find((x) => spawnSync(x, ['-NoProfile', '-Command', '1'], { timeout: 60000 }).status === 0);
const psRun = (script, env = {}) => spawnSync(PS, sysinfo.psArgs(script).filter((a, i, all) => process.platform === 'win32' || (a !== '-ExecutionPolicy' && all[i - 1] !== '-ExecutionPolicy')), { encoding: 'utf8', timeout: 90000, env: { ...process.env, ...env } });
const noPS = PS ? false : 'PowerShell yoxdur';

test('PowerShell: sistem skripti icra olunur və JSON qaytarır', { skip: noPS }, () => {
  const r = psRun(sysinfo.WIN_INFO_PS);
  const j = JSON.parse(r.stdout.trim().split(/\r?\n/).pop());
  assert.ok(j.os && j.cpu && 'gpus' in j, r.stderr);
  if (process.platform === 'win32') {
    assert.match(j.os.caption, /Windows/);
    assert.ok(j.cpu.name && j.gpus.length, 'CPU və GPU adı');
    assert.ok(!j.dxgiErr && sysinfo.parseDxgi(j.dxgi).every((g) => /^0x[0-9a-f]{8}_0x[0-9a-f]{8}$/.test(g.luid)), `DXGI: ${j.dxgiErr}`);
    console.log('INFO win', JSON.stringify({ gpus: j.gpus.map((g) => g.name), dxgi: j.dxgi, plan: j.plan, asusErr: j.asusErr, thermalErr: j.thermalErr }));
  }
});

test('PowerShell: sayğac dövrü sətir verir və ana proses yoxdursa özü bağlanır', { skip: noPS }, () => {
  const dead = spawnSync(process.execPath, ['-e', '0']).pid; // artıq bitmiş proses
  assert.strictEqual(psRun(perfmon.WIN_COUNTERS_PS, { SYNPEER_PID: String(dead) }).status, 0, 'yetim qalmır');
  const once = perfmon.WIN_COUNTERS_PS.replace('while ($true)', 'foreach ($n in 1..2)');
  assert.notStrictEqual(once, perfmon.WIN_COUNTERS_PS);
  const r = psRun(once, { SYNPEER_PID: String(process.pid) });
  const rows = r.stdout.trim().split(/\r?\n/).map((l) => JSON.parse(l)).filter((x) => x.s);
  assert.ok(rows.length >= 1, `${r.stdout} ${r.stderr}`);
  if (process.platform === 'win32') {
    const c = perfmon.parseCounters(rows.at(-1).s, new Set(), new Map());
    assert.ok(c.sys.availMB > 0 && c.cpu.perfPct > 0, JSON.stringify(rows.at(-1).s).slice(0, 500));
  }
});

// ---------------------------------------------------------------------------
// Son yoxlamanın tapdıqları
// ---------------------------------------------------------------------------
const vm = require('vm');
const src = (f) => fs.readFileSync(path.join(__dirname, '../../src/js', f), 'utf8');
const cut = (code, from, to) => { const i = code.indexOf(from), j = code.indexOf(to, i); assert.ok(i >= 0 && j > i, `${from} tapılmadı`); return code.slice(i, j); };

test('adlar: əvvəlki partnyorun və 2 hərfli ad jurnala, fayla və əvvəlki sessiyaya düşmür', () => {
  assert.strictEqual(L.hideNames('Al otağa qoşuldu. Alındı. Al-ın səsi', ['Al'], '[ad]'), '[ad] otağa qoşuldu. Alındı. [ad]-ın səsi');
  assert.strictEqual(L.hideNames('Ayanın səsi (x)', ['Ayan', '(x'], '…'), '…ın səsi …)');
  const sent = [];
  const ctx = vm.createContext({ DiagLib: L, S: { name: 'Al', peerName: 'Leyla', room: 'otaq-1' }, window: { desktop: { diag: { log: (t) => sent.push(t), event: (ty, d) => sent.push(d) } } } });
  vm.runInContext(`${cut(src('core.js'), 'const DIAG = [];', 'for (const k of [')}${cut(src('core.js'), 'const DEVENTS = [];', "window.addEventListener('error'")}`, ctx);
  vm.runInContext(`diag('çat-sys:', 'Leyla otağa qoşuldu'); diag('status:', 'Al ilə bağlıdır');
    S.peerName = 'Stark'; diag('çat-sys:', 'Leyla otaqdan çıxdı.'); diag('x'.repeat(397) + ' Leyla'); dEvent('js-error', 'Leyla xəta');`, ctx);
  // Eyni mətn main-də sessiya faylına yazılır və növbəti açılışda "əvvəlki sessiya" kimi oxunur
  const code = `const d = require(${JSON.stringify(path.join(__dirname, '../../main/diag.js'))}); d.startSession(process.argv[1]);
    if (process.argv[2]) { for (const t of JSON.parse(process.argv[2])) d.log('R', t); d.endSession(); } else console.log(JSON.stringify(d.previousSession()));`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'syn-names-'));
  const run = (...a) => spawnSync(process.execPath, ['-e', code, dir, ...a], { encoding: 'utf8' });
  assert.strictEqual(run(JSON.stringify(sent)).status, 0);
  const prev = run().stdout;
  assert.match(prev, /otağa qoşuldu/);
  for (const text of [sent.join('\n'), prev]) assert.ok(!/Leyla|\bLey|\bAl\b/.test(text), text.slice(0, 300));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('renderStats: təkrar paylaşımda FPS mənfi olmur', () => {
  let now = 1000, cb = null;
  const ctx = vm.createContext({ DiagLib: L, DM: { render: new Map() }, S: {}, performance: { now: () => now } });
  vm.runInContext(cut(src('diag-media.js'), '// Yeni axın', '// ---- Track statistikası'), ctx);
  const video = { srcObject: { id: 1 }, videoWidth: 1, videoHeight: 1, requestVideoFrameCallback: (f) => { cb = f; } };
  ctx.video = video;
  vm.runInContext("watchRender(video, 'stage')", ctx);
  let frames = 0;
  const second = () => { for (let i = 0; i < 30; i++) { now += 1000 / 30; const f = cb; cb = null; f(now, { presentedFrames: ++frames }); } return vm.runInContext('renderStats(video)', ctx).fps; };
  assert.deepStrictEqual([second(), second(), second()], [null, 30, 30]);
  video.srcObject = null; now += 5000;
  assert.strictEqual(vm.runInContext('renderStats(video)', ctx), null);
  video.srcObject = { id: 2 }; frames = 0;
  assert.deepStrictEqual([second(), second(), second()], [null, 30, 30]);
  video.srcObject = { id: 3 }; frames = 0; // birbaşa keçid, aralıqda boşluq yoxdur
  assert.deepStrictEqual([second(), second()], [null, 30]);
});

test('perfmon: getAppMetrics saniyədə bir çağırılır, ilişmə bir dəfə sayılır, video dəyişəndə fərq uydurulmur', () => {
  const { app } = require('electron');
  const old = app.getAppMetrics; let calls = 0;
  app.getAppMetrics = () => { calls++; return [{ pid: 7, type: 'Browser', cpu: { percentCPUUsage: 1 }, memory: {} }]; };
  try {
    const at = perfmon._ring.length;
    perfmon.setYt({ vid: 1, dropped: 0, presented: 0, waiting: 0, stalled: 0 });
    const real = Date.now; let t = real() + 2000; Date.now = () => t;
    try {
      perfmon.setYt({ vid: 1, dropped: 9, presented: 60, waiting: 1, stalled: 0 });
      perfmon._sample(); t += 1000; perfmon._sample();
      const [a, b] = perfmon._ring.slice(at).map((s) => s.yt);
      assert.deepStrictEqual([a.dropDelta, a.stallDelta, a.presentedFps], [9, 1, 30]);
      assert.ok(!('dropDelta' in b) && !('stallDelta' in b) && b.presentedFps === 30 && b.dropped === 9);
      assert.strictEqual(L.anomalies({ snapshots: [{ t: 1, yt: a }, { t: 2, yt: b }] }).length, 2, 'bir atılma + bir ilişmə');
      t += 1000; perfmon.setYt({ vid: 2, dropped: 500, presented: 9000, waiting: 1, stalled: 0 });
      perfmon._sample();
      const c = perfmon._ring.at(-1).yt;
      assert.ok(!('dropDelta' in c) && !('presentedFps' in c));
    } finally { Date.now = real; }
    assert.strictEqual(calls, 3, 'hər ölçməyə bir çağırış');
  } finally { app.getAppMetrics = old; perfmon._ring.length = 0; }
  const code = fs.readFileSync(path.join(__dirname, '../../main/perfmon.js'), 'utf8');
  assert.strictEqual(code.match(/\bprocesses\(\)/g).length, 2, 'processes() yalnız sample()-də çağırılır (tərif + 1)');
});

test('statsScript: A → B → A keçidində hadisələr iki dəfə sayılmır', () => {
  const mk = () => { const ls = {}; return { ls, area: 0, readyState: 4, buffered: { length: 0 }, getBoundingClientRect() { return { width: this.area, height: 1 }; }, addEventListener: (k, f) => (ls[k] ||= []).push(f), requestVideoFrameCallback(f) { this.cb = f; }, fire(k) { for (const f of ls[k] || []) f(); } }; };
  const A = mk(), B = mk();
  const ctx = vm.createContext({ performance, document: { addEventListener() {}, querySelectorAll: () => [A, B], getElementById: () => null, visibilityState: 'visible', hidden: false } });
  vm.runInContext('window = globalThis', ctx);
  const run = () => vm.runInContext(require('../../main/media').statsScript(false), ctx);
  A.area = 2; B.area = 1; assert.strictEqual(run().presented, null, 'hələ kadr yoxdur');
  A.cb(1, { presentedFrames: 5 }); assert.strictEqual(run().presented, 5);
  B.area = 3; const inB = run(); A.fire('stalled'); assert.strictEqual(run().stalled, 0, 'kənar video sayılmır');
  B.area = 1; const back = run(); A.fire('stalled'); A.fire('waiting');
  const r = run();
  assert.deepStrictEqual([r.stalled, r.waiting], [1, 1]);
  assert.ok(back.vid !== inB.vid);
});

test('pleyer shadow DOM-dadır: görüntüsüz yoxlama videosu yox, film tapılır', () => {
  const { statsScript, _mediaScript } = require('../../main/media');
  const mk = (o) => ({ readyState: 4, videoWidth: 0, duration: 1.02, currentTime: 0, buffered: { length: 0 }, getBoundingClientRect: () => ({ width: 100, height: 100 }), addEventListener() {}, ...o });
  const probe = mk({}), film = mk({ videoWidth: 1920, videoHeight: 1080, duration: 6000, currentTime: 1160 }), small = mk({ videoWidth: 320, duration: 30, getBoundingClientRect: () => ({ width: 20, height: 20 }) });
  const host = (v) => ({ shadowRoot: { querySelectorAll: (q) => (q === 'video' ? [v] : []) } });
  for (const [light, shadow, want] of [[[probe], film, 6000], [[], film, 6000], [[film, small], probe, 6000], [[small, film], probe, 6000], [[probe], null, 1.02]]) {
    const ctx = vm.createContext({ performance, getComputedStyle: () => ({}), document: { addEventListener() {}, querySelector: () => null, getElementById: () => null, visibilityState: 'visible', hidden: false,
      querySelectorAll: (q) => (q === 'video' ? light : shadow ? [host(shadow)] : []) } });
    vm.runInContext('window = globalThis', ctx);
    assert.strictEqual(vm.runInContext(statsScript(false), ctx).d, want);
    assert.strictEqual(vm.runInContext(_mediaScript('get', 0), ctx).d, want);
  }
});

test('wlanWhy: icazə xətası "bağlı deyil" kimi göstərilmir', () => {
  const w = sysinfo.wlanWhy;
  assert.deepStrictEqual([w('').na, w('Network shell commands need location permission to access WLAN information.\nms-settings:privacy-location').na], ['failed', 'failed']);
  assert.match(w('There is no wireless interface on the system.').why, /adapteri yoxdur/);
  assert.match(w('    Name : Wi-Fi\n    GUID : 01234567-89ab-cdef-0123-456789abcdef\n    State : disconnected').why, /bağlı deyil/);
  assert.strictEqual(w('Naməlum mətn').na, 'failed');
});
test('cihaz adı: sahibinin adı hesabata düşmür, adi cihazın adı qalır', () => {
  for (const [label, want] of [
    ["Headset (Ayan's AirPods Pro Hands-Free AG Audio)", 'AirPods Pro'], ['Ayan iPhone Camera', 'iPhone'], ['Mikrofon (Ayanın Galaxy Buds2 Pro)', 'Galaxy Buds2 Pro'],
    ['Headset (Ayan WH Hands-Free)', 'Bluetooth cihazı'], ["Ayan's Phone (Windows Virtual Camera)", 'Bluetooth cihazı'],
    ["Headset (Ayan's Jabra Elite)", 'Jabra (Bluetooth)'], ['Headphones (Aynur)', 'Bluetooth cihazı'], ['Headphones (Realtek(R) Audio)', 'Headphones (Realtek(R) Audio)'],
    ['Speakers (High Definition Audio Device)', 'Speakers (High Definition Audio Device)'],
    ['Microphone Array (Realtek(R) Audio)', 'Microphone Array (Realtek(R) Audio)'], ['Headset (Jabra Evolve 65)', 'Headset (Jabra Evolve 65)'],
    ['USB2.0 HD UVC WebCam (3277:0018)', 'USB2.0 HD UVC WebCam (3277:0018)'], ['', null], [undefined, null],
  ]) assert.strictEqual(L.deviceName(label), want, String(label));
});
