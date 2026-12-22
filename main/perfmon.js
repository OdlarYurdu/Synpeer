// Synpeer — Performans monitoru (diaqnostika): hər saniyə bir "snapshot" — CPU (cəmi və nüvələr), RAM,
// Electron prosesləri (CPU/RAM), GPU (Windows sayğacları: Synpeer-in hansı GPU-da, hansı mühərriklə işlədiyi;
// NVIDIA üçün nvidia-smi: NVENC/NVDEC yükü), pəncərənin media statistikası, Kino/YouTube pleyeri.
// Hadisələr: proses düşmələri, enerji/termal, pəncərə vəziyyəti, şəbəkə interfeysi dəyişiklikləri.
// Windows sayğacları (PowerShell) və nvidia-smi özləri də prosessor yeyir: davamlı yox, yalnız panel açıq olanda və
// paylaşımda qısa "nümunə" kimi işləyir (başlayandan sonra, keyfiyyət düşəndə, 5 dəqiqədən bir — hər dəfə 20 san).
// "Tam diaqnostika" söndürülə bilər (Windows sayğacları + nvidia-smi + Wi-Fi sorğusu dayanır).
'use strict';
const os = require('os');
const path = require('path');
const dns = require('dns');
const { spawn } = require('child_process');
const { performance } = require('perf_hooks');
const { app, powerMonitor } = require('electron');
const diag = require('./diag');
const sysinfo = require('./sysinfo');
const { S, filmAlive, winAlive } = require('./state');
const { NA, round } = require('../src/lib/diag-lib');

const RING = 1800; // yaddaşda son 30 dəqiqə (faylda bütün sessiya)
const ring = [];
const counters = {
  gpuGone: 0, appGone: 0, kinoGone: 0, otherGone: 0, crashes: [], speedLimit: [],
  net: { ifaceChanges: 0, dnsFail: 0 }, power: { acSwitches: 0, suspends: 0 },
  heal: { auto: 0, manual: 0, ok: 0, fail: 0, last: null },
};
const st = {
  timer: null, started: false, deep: false, panelAt: 0, // deep: saxlanmış seçim pəncərədən gəlir (diag-opts)
  rnd: null, rndAt: 0, yt: null, ytAt: 0, ytPrev: null, ytUsed: 0, pids: new Set(),
  nv: null, nvAt: 0, nvTimer: null, nvMode: 'full', nvMissing: false,
  win: null, winAt: 0, ps: null, psRestarts: 0, probeFrom: 0, probeUntil: 0, probeAt: 0, sample: null,
  wifi: null, wifiTimer: null, dnsMs: null, dnsTimer: null, ifaces: '', ifTimer: null,
  prevCpu: null, windows: {},
};

// ---------------------------------------------------------------------------
// CPU: os.cpus() fərqlərindən cəmi və hər nüvə üzrə yük (%)
// ---------------------------------------------------------------------------
function cpuDelta(prev, cur) {
  if (!prev || !cur || prev.length !== cur.length) return null;
  const cores = cur.map((c, i) => {
    const p = prev[i].times, t = c.times;
    const idle = t.idle - p.idle;
    const total = (t.user - p.user) + (t.nice - p.nice) + (t.sys - p.sys) + (t.irq - p.irq) + idle;
    return total > 0 ? Math.round((100 * (total - idle)) / total) : 0;
  });
  return { total: Math.round(cores.reduce((a, b) => a + b, 0) / cores.length), cores };
}

// Electron prosesləri: tətbiq pəncərəsi, Kino (+ onun iframe prosesləri), GPU, utility xidmətləri
function processes() {
  let metrics = [];
  try { metrics = app.getAppMetrics(); } catch (e) { return { list: NA('failed', e.message), pids: new Set() }; }
  const appPid = winAlive() ? safe(() => S.win.webContents.getOSProcessId()) : null;
  const kinoPid = filmAlive() ? safe(() => S.film.webContents.getOSProcessId()) : null;
  const kinoSub = new Set();
  if (filmAlive()) { try { for (const f of S.film.webContents.mainFrame.framesInSubtree) if (f.osProcessId !== kinoPid) kinoSub.add(f.osProcessId); } catch {} }
  const list = {};
  const pids = new Set();
  for (const m of metrics) {
    pids.add(m.pid);
    let k;
    if (m.type === 'Browser') k = 'main';
    else if (m.type === 'GPU') k = 'gpu';
    else if (m.pid === appPid) k = 'app';
    else if (m.pid === kinoPid) k = 'kino';
    else if (kinoSub.has(m.pid)) k = 'kino-iframe';
    else if (m.type === 'Utility') k = `util:${String(m.serviceName || m.name || '?').replace(/\.mojom\..*$/, '').replace(/^.*\./, '')}`;
    else k = String(m.type || '?').toLowerCase();
    const cur = list[k] || { cpu: 0, memKB: 0, n: 0 };
    cur.cpu = round(cur.cpu + (m.cpu?.percentCPUUsage || 0), 1);
    cur.memKB += m.memory?.workingSetSize || 0;
    cur.n++;
    list[k] = cur;
  }
  return { list, pids };
}
const safe = (f) => { try { return f(); } catch { return null; } };

// ---------------------------------------------------------------------------
// Windows performans sayğacları (davamlı PowerShell prosesi, ~1–2 san bir JSON sətri).
// Əvvəl Get-Counter (ingilis adları); alınmasa (Windows başqa dildədir) WMI formatlı siniflər.
// Prosesin yolu/kompüter adı göndərilmir — yalnız obyekt, sayğac, instans və dəyər.
// ---------------------------------------------------------------------------
const WIN_COUNTERS_PS = String.raw`
$ErrorActionPreference = 'SilentlyContinue'; $ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$paths = @('\GPU Engine(*)\Utilization Percentage', '\GPU Adapter Memory(*)\Dedicated Usage', '\GPU Adapter Memory(*)\Shared Usage',
  '\GPU Process Memory(*)\Dedicated Usage', '\GPU Process Memory(*)\Shared Usage',
  '\Processor Information(_Total)\% Processor Performance', '\Processor Information(_Total)\% Processor Utility', '\Processor Information(_Total)\Processor Frequency',
  '\Processor(_Total)\% DPC Time', '\Processor(_Total)\% Interrupt Time', '\PhysicalDisk(_Total)\Disk Bytes/sec', '\Memory\Available MBytes', '\Memory\Pages/sec')
$mode = 'counter'
function Add($o, $c, $i, $v) { if ($null -eq $v) { return }; [void]$script:items.Add(@{ o = $o; c = $c; i = "$i"; v = [math]::Round([double]$v, 2) }) }
try { (Get-Process -Id $PID).PriorityClass = 'BelowNormal' } catch {}
while ($true) {
  # Synpeer çöksə/məcburi bağlansa, bu proses yetim qalmasın
  if (-not (Get-Process -Id $env:SYNPEER_PID)) { exit }
  $script:items = New-Object System.Collections.ArrayList
  if ($mode -eq 'counter') {
    try {
      $s = Get-Counter -Counter $paths -ErrorAction Stop
      foreach ($c in $s.CounterSamples) {
        $parts = $c.Path -split '\\'
        $obj = ($parts[-2] -replace '\(.*\)$', '')
        if ($obj -eq 'gpu engine' -and $c.CookedValue -lt 0.1) { continue }
        Add $obj $parts[-1] $c.InstanceName $c.CookedValue
      }
    } catch { $mode = 'wmi'; [Console]::Out.WriteLine((ConvertTo-Json -Compress -InputObject @{ mode = 'wmi'; err = "$($_.Exception.Message)" })) }
  }
  if ($mode -eq 'wmi') {
    foreach ($e in Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine) { if ($e.UtilizationPercentage -ge 1) { Add 'gpu engine' 'utilization percentage' $e.Name $e.UtilizationPercentage } }
    foreach ($e in Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUAdapterMemory) { Add 'gpu adapter memory' 'dedicated usage' $e.Name $e.DedicatedUsage; Add 'gpu adapter memory' 'shared usage' $e.Name $e.SharedUsage }
    foreach ($e in Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUProcessMemory) { if ($e.DedicatedUsage -gt 0 -or $e.SharedUsage -gt 0) { Add 'gpu process memory' 'dedicated usage' $e.Name $e.DedicatedUsage; Add 'gpu process memory' 'shared usage' $e.Name $e.SharedUsage } }
    $pi = Get-CimInstance Win32_PerfFormattedData_Counters_ProcessorInformation -Filter "Name='_Total'"
    if ($pi) { Add 'processor information' '% processor performance' '_total' $pi.PercentProcessorPerformance; Add 'processor information' '% processor utility' '_total' $pi.PercentProcessorUtility; Add 'processor information' 'processor frequency' '_total' $pi.ProcessorFrequency }
    $p = Get-CimInstance Win32_PerfFormattedData_PerfOS_Processor -Filter "Name='_Total'"
    if ($p) { Add 'processor' '% dpc time' '_total' $p.PercentDPCTime; Add 'processor' '% interrupt time' '_total' $p.PercentInterruptTime }
    $d = Get-CimInstance Win32_PerfFormattedData_PerfDisk_PhysicalDisk -Filter "Name='_Total'"
    if ($d) { Add 'physicaldisk' 'disk bytes/sec' '_total' $d.DiskBytesPersec }
    $m = Get-CimInstance Win32_PerfFormattedData_PerfOS_Memory
    if ($m) { Add 'memory' 'available mbytes' '' $m.AvailableMBytes; Add 'memory' 'pages/sec' '' $m.PagesPersec }
  }
  [Console]::Out.WriteLine((ConvertTo-Json -Compress -Depth 3 -InputObject @{ s = $script:items.ToArray() }))
  Start-Sleep -Seconds 1
}
`;
const ENG = { '3d': '3D', videodecode: 'VideoDecode', videoencode: 'VideoEncode', copy: 'Copy', videoprocessing: 'VideoProcessing', security: 'Security', overlay: 'Overlay', graphics_1: 'Graphics_1', legacyoverlay: 'Overlay' };
const normEng = (e) => ENG[e] || (e.startsWith('compute') ? 'Compute' : e.charAt(0).toUpperCase() + e.slice(1));

function parseCounters(items, ourPids, luidName) {
  const res = { engines: {}, adapters: {}, ourMemMB: {}, cpu: {}, sys: {} };
  const name = (luid) => luidName.get(luid) || `luid ${luid}`;
  const add = (o, k, v) => { o[k] = Math.min(100, round((o[k] || 0) + v, 1)); };
  for (const it of Array.isArray(items) ? items : []) {
    const o = String(it?.o || '').toLowerCase(), c = String(it?.c || '').toLowerCase(), i = String(it?.i || '').toLowerCase(), v = Number(it?.v);
    if (!Number.isFinite(v)) continue;
    if (o === 'gpu engine') {
      const m = i.match(/pid_(\d+)_luid_(0x[0-9a-f]+_0x[0-9a-f]+)_phys_\d+_eng_\d+_engtype_(.+)$/);
      if (!m) continue;
      const n = name(m[2]), eng = normEng(m[3]);
      add((res.adapters[n] ||= { eng: {} }).eng, eng, v);
      if (ourPids.has(Number(m[1]))) add((res.engines[n] ||= {}), eng, v);
    } else if (o === 'gpu adapter memory') {
      const m = i.match(/luid_(0x[0-9a-f]+_0x[0-9a-f]+)/);
      if (!m) continue;
      const a = (res.adapters[name(m[1])] ||= { eng: {} });
      if (c.startsWith('dedicated')) a.dedMB = Math.round((a.dedMB || 0) + v / 1048576);
      else a.shMB = Math.round((a.shMB || 0) + v / 1048576);
    } else if (o === 'gpu process memory') {
      const m = i.match(/pid_(\d+)_luid_(0x[0-9a-f]+_0x[0-9a-f]+)/);
      if (!m || !ourPids.has(Number(m[1]))) continue;
      const x = (res.ourMemMB[name(m[2])] ||= { ded: 0, sh: 0 });
      if (c.startsWith('dedicated')) x.ded = Math.round(x.ded + v / 1048576); else x.sh = Math.round(x.sh + v / 1048576);
    } else if (o === 'processor information') {
      if (c === '% processor performance') res.cpu.perfPct = round(v, 0);
      else if (c === '% processor utility') res.cpu.utilityPct = round(v, 0);
      else if (c === 'processor frequency') res.cpu.baseMHz = round(v, 0);
    } else if (o === 'processor') {
      if (c === '% dpc time') res.sys.dpcPct = round(v, 2);
      else if (c === '% interrupt time') res.sys.irqPct = round(v, 2);
    } else if (o === 'physicaldisk') res.sys.diskMBps = round(v / 1048576, 1);
    else if (o === 'memory') {
      if (c === 'available mbytes') res.sys.availMB = Math.round(v);
      else if (c === 'pages/sec') res.sys.pagesPerSec = Math.round(v);
    }
  }
  if (res.cpu.perfPct && res.cpu.baseMHz) res.cpu.mhz = Math.round((res.cpu.baseMHz * res.cpu.perfPct) / 100);
  return res;
}

// Sayğaclar işləmirsə səbəb saxlanılır: hesabatda boş yer yox, "N/A (failed: …)" yazılır
function counterFail(why) {
  st.winErr = NA('failed', `Windows sayğacları: ${String(why).slice(0, 160)}`);
  diag.event('M', 'perf-counters-error', String(why).slice(0, 160));
}
function startWinCounters() {
  if (!sysinfo.IS_WIN || st.ps || !measuring()) return;
  let p;
  try { p = spawn('powershell.exe', sysinfo.psArgs(WIN_COUNTERS_PS), { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, SYNPEER_PID: String(process.pid) } }); } catch (e) { counterFail(e.message); return; }
  st.ps = p;
  let buf = '';
  p.stdout.setEncoding('utf8');
  p.stdout.on('data', (d) => {
    buf += d;
    if (buf.length > 4e6) buf = '';
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      let j;
      try { j = JSON.parse(line); } catch (e) { if (!st.winErr) counterFail(`JSON: ${e.message}`); continue; }
      if (j.mode) { diag.event('M', 'perf-counters-mode', { mode: j.mode, why: String(j.err || '').slice(0, 160) }); continue; }
      if (!Array.isArray(j.s) || !j.s.length) { if (!st.winErr) counterFail('boş cavab'); continue; }
      st.winErr = null;
      st.psRestarts = 0;
      st.win = parseCounters(j.s, st.pids, sysinfo.dxgiMap());
      st.winAt = Date.now();
      st.sample = { ...st.sample, at: st.winAt, engines: st.win.engines, adapters: st.win.adapters, ourMemMB: st.win.ourMemMB };
    }
  });
  let err = '';
  p.stderr.setEncoding('utf8');
  p.stderr.on('data', (d) => { if (err.length < 500) err += d; });
  p.on('error', (e) => counterFail(e.message));
  p.on('close', (code) => {
    if (st.ps !== p) return;
    st.ps = null;
    if (!st.started || !measuring()) return;
    counterFail(`proses bağlandı (kod ${code}) ${err.trim()}`);
    if (st.psRestarts++ < 3) { diag.event('M', 'perf-counters-restart', { code }); setTimeout(startWinCounters, 5000); }
  });
}
function stopWinCounters() {
  const p = st.ps;
  st.ps = null;
  if (p) { try { p.kill(); } catch {} }
}

// ---------------------------------------------------------------------------
// NVIDIA: nvidia-smi (NVENC/NVDEC yükü, NVENC sessiyaları, temperatur, enerji).
// Qeyd: hibrid noutbukda nvidia-smi yatmış RTX-i oyada bilər — ona görə yalnız ölçmə
// pəncərəsində (panel açıqdır və ya paylaşım nümunəsi) sorğulanır (5 san), qalan vaxt toxunulmur.
// ---------------------------------------------------------------------------
const NV_FULL = ['name', 'driver_version', 'utilization.gpu', 'utilization.memory', 'utilization.encoder', 'utilization.decoder', 'temperature.gpu', 'power.draw',
  'memory.used', 'memory.total', 'clocks.gr', 'clocks.mem', 'pstate', 'encoder.stats.sessionCount', 'encoder.stats.averageFps', 'encoder.stats.averageLatency', 'clocks_throttle_reasons.active'];
const NV_BASE = NV_FULL.slice(0, 13);
const NV_KEYS = ['name', 'driver', 'util', 'memUtil', 'enc', 'dec', 'temp', 'powerW', 'memUsedMB', 'memTotalMB', 'clkMHz', 'memClkMHz', 'pstate', 'encSessions', 'encFps', 'encLatencyUs', 'throttle'];
function parseNvidia(out, fields) {
  const gpus = [];
  for (const line of String(out || '').split(/\r?\n/)) {
    if (!line.trim()) continue;
    const vals = line.split(',').map((x) => x.trim());
    if (vals.length < fields.length) continue;
    const g = {};
    fields.forEach((_f, i) => {
      const k = NV_KEYS[i], v = vals[i];
      if (/^\[?(N\/A|Not Supported|Unknown Error)\]?$/i.test(v) || v === '') { (g.unavailable ||= []).push(k); return; }
      g[k] = ['name', 'driver', 'pstate', 'throttle'].includes(k) ? v : Number(v);
      if (typeof g[k] === 'number' && !Number.isFinite(g[k])) delete g[k];
    });
    gpus.push(g);
  }
  return gpus;
}
async function pollNvidia() {
  if (!st.deep || st.nvMissing) return;
  st.nvAt = Date.now();
  const fields = st.nvMode === 'full' ? NV_FULL : NV_BASE;
  const args = [`--query-gpu=${fields.join(',')}`, '--format=csv,noheader,nounits'];
  let r = await sysinfo.run('nvidia-smi', args, 4000);
  if (!r.ok && /tapılmadı/.test(r.err) && sysinfo.IS_WIN) r = await sysinfo.run('C:\\Windows\\System32\\nvidia-smi.exe', args, 4000);
  if (!r.ok) {
    if (/tapılmadı/.test(r.err)) { st.nvMissing = true; st.nv = NA('unsupported', 'nvidia-smi yoxdur (NVIDIA GPU/sürücü yoxdur)'); return; }
    const text = `${r.out || ''} ${r.err}`;
    // Yalnız köhnə sürücü yeni sahəni tanımayanda sadə sorğuya keç (müvəqqəti xətada yox)
    if (st.nvMode === 'full' && /not a valid field/i.test(text)) { st.nvMode = 'base'; diag.event('M', 'nvidia-base-mode'); return pollNvidia(); }
    st.nv = /communicate with the NVIDIA driver|No devices were found/i.test(text) ? NA('inactive', 'NVIDIA GPU söndürülüb (Eco rejimi?) və ya sürücü cavab vermir') : NA('failed', r.err);
    return;
  }
  const g = parseNvidia(r.out, fields);
  st.nv = g.length ? g[0] : NA('failed', 'boş cavab');
  st.nvAt = Date.now();
  if (g.length) st.sample = { ...st.sample, at: st.nvAt, nv: g[0] };
}
// Ölçmə pəncərəsi: panel açıqdır və ya nümunə vaxtıdır
const PROBE = { delay: 10000, len: 20000, gap: 60000, every: 300000 };
const measuring = (now = Date.now()) => st.deep && (now - st.panelAt < 5000 || (now >= st.probeFrom && now < st.probeUntil));
// Bir nümunə istə; dəqiqədə bir dəfədən çox yox (keyfiyyət pillələri dalbadal dəyişə bilər)
function probe(why) {
  const now = Date.now();
  if (!st.deep || now < st.probeUntil || (st.probeAt && now - st.probeAt < PROBE.gap)) return false;
  st.probeAt = now;
  st.probeFrom = now + (why === 'quality-step' ? 0 : PROBE.delay); // paylaşım əvvəlcə oturuşsun
  st.probeUntil = st.probeFrom + PROBE.len;
  return true;
}
function sharingNow(now = Date.now()) { return !!st.rnd && now - st.rndAt < 3000 && !!(st.rnd.media?.screen || st.rnd.sharing); }
function updateMeasuring(now) {
  if (sharingNow(now) && now - st.probeAt > PROBE.every) probe('periodic');
  if (measuring(now)) { if (!st.ps && st.psRestarts <= 3 && now - (st.psTriedAt || 0) > 5000) { st.psTriedAt = now; startWinCounters(); } }
  else if (st.ps) stopWinCounters();
}
function scheduleNvidia() {
  clearTimeout(st.nvTimer);
  if (!st.started || !st.deep) return;
  const busy = measuring();
  st.nvTimer = setTimeout(async () => {
    if (busy) await pollNvidia().catch((e) => { st.nv = NA('failed', e.message); });
    scheduleNvidia();
  }, busy && st.nvAt ? 5000 : 1000);
  st.nvTimer.unref?.();
}

// ---------------------------------------------------------------------------
// Şəbəkə: interfeys dəyişiklikləri (yalnız adlar), DNS cavab müddəti, Wi-Fi siqnalı
// ---------------------------------------------------------------------------
function ifaceSig() {
  try {
    return Object.entries(os.networkInterfaces()).filter(([, a]) => a.some((x) => !x.internal)).map(([n, a]) => `${n}:${[...new Set(a.map((x) => x.family))].join('/')}`).sort().join(',');
  } catch { return ''; }
}
function checkIfaces() {
  const sig = ifaceSig();
  if (st.ifaces && sig !== st.ifaces) {
    counters.net.ifaceChanges++;
    const before = new Set(st.ifaces.split(',')), after = new Set(sig.split(','));
    diag.event('M', 'net-iface', { added: [...after].filter((x) => !before.has(x)), removed: [...before].filter((x) => !after.has(x)) });
  }
  st.ifaces = sig;
}
function checkDns() {
  const t0 = performance.now();
  dns.lookup('0.peerjs.com', (err) => {
    if (err) { counters.net.dnsFail++; st.dnsMs = null; diag.event('M', 'dns-fail', err.code || err.message); return; }
    st.dnsMs = Math.round(performance.now() - t0);
  });
}
async function checkWifi() {
  if (!st.deep || !sysinfo.IS_WIN) return;
  const w = await sysinfo.wifiNow().catch((e) => NA('failed', e.message));
  const prev = st.wifi;
  st.wifi = w;
  if (prev && w && !prev.na && !w.na && (prev.band !== w.band || Math.abs((prev.signalPct || 0) - (w.signalPct || 0)) >= 15)) diag.event('M', 'wifi-change', { from: pickWifi(prev), to: pickWifi(w) });
}
const pickWifi = (w) => (w && !w.na ? { signalPct: w.signalPct, band: w.band, channel: w.channel, rxMbps: w.rxMbps, txMbps: w.txMbps, radio: w.radio } : w);

// ---------------------------------------------------------------------------
// Saniyəlik snapshot
// ---------------------------------------------------------------------------
let tickErrAt = 0;
function tick() {
  try { sample(); } catch (e) {
    if (Date.now() - tickErrAt > 60000) { tickErrAt = Date.now(); diag.event('M', 'tick-error', String(e.message).slice(0, 200)); }
  }
}
// Ölçülməyən bölmələrin səbəbi (saniyəlik fayla yazılmır — yalnız panel və hesabatın "son ölçmə"sində)
function withReasons(s) {
  if (!s) return s;
  const why = !st.deep ? NA('inactive', 'Tam diaqnostika söndürülüb') : !sysinfo.IS_WIN ? NA('unsupported', 'yalnız Windows') : st.winErr || NA('inactive', 'yalnız panel açıq olanda və paylaşımda qısa nümunələrlə ölçülür');
  const gpu = { ...(s.gpu || {}) };
  gpu.nv ??= st.deep ? NA('inactive', 'yalnız panel açıq olanda və paylaşımda qısa nümunələrlə ölçülür') : why;
  for (const k of ['engines', 'adapters', 'ourMemMB']) gpu[k] ??= why;
  if (!gpu.engines.na && !Object.keys(gpu.engines).length) gpu.engines = 'hazırda aktiv mühərrik yoxdur (yük < 0.1%)';
  return { ...s, gpu, win: s.win ?? why, sys: { ...s.sys, wifi: s.sys?.wifi ?? why } };
}
function sample() {
  const now = Date.now();
  updateMeasuring(now);
  const cpus = os.cpus();
  const cpu = cpuDelta(st.prevCpu, cpus);
  st.prevCpu = cpus;
  // getAppMetrics yalnız burada: percentCPUUsage əvvəlki çağırışdan bəri orta dəyərdir, ikinci çağıran onu pozar
  const { list, pids } = processes();
  st.pids = pids;
  const fresh = (at, ms) => now - at < ms;
  const snap = {
    t: now, mono: Math.round(performance.now()),
    sys: { cpu: cpu?.total ?? null, cores: cpu?.cores, ramFreeMB: Math.round(os.freemem() / 1048576), ramUsedPct: Math.round(100 - (100 * os.freemem()) / os.totalmem()), dnsMs: st.dnsMs },
    proc: list,
  };
  if (st.deep) {
    snap.gpu = {
      nv: st.nv && (st.nv.na || fresh(st.nvAt, 15000)) ? st.nv : undefined,
      engines: st.win && fresh(st.winAt, 5000) ? st.win.engines : undefined,
      adapters: st.win && fresh(st.winAt, 5000) ? st.win.adapters : undefined,
      ourMemMB: st.win && fresh(st.winAt, 5000) ? st.win.ourMemMB : undefined,
    };
    if (st.win && fresh(st.winAt, 5000)) snap.win = { ...st.win.cpu, ...st.win.sys };
    if (st.wifi) snap.sys.wifi = pickWifi(st.wifi);
  }
  if (st.yt && fresh(st.ytAt, 4000)) {
    snap.yt = st.yt;
    // Pleyer 2 san-dən bir ölçülür: fərqlər yalnız bir snapshot-a yazılır, yoxsa bir ilişmə iki dəfə sayılar
    if (st.ytUsed === st.ytAt && !st.yt.na) { const { dropDelta, stallDelta, ...rest } = st.yt; snap.yt = rest; }
    st.ytUsed = st.ytAt;
  }
  if (st.rnd && fresh(st.rndAt, 3000)) { snap.media = st.rnd.media; snap.rnd = st.rnd.rnd; }
  ring.push(snap);
  if (ring.length > RING) ring.splice(0, ring.length - RING);
  diag.snapshot(snap);
}

// Pəncərədən gələn saniyəlik media/renderer məlumatı
function setRenderer(part) { st.rnd = part; st.rndAt = Date.now(); }
// Kino/YouTube pleyeri (media.js): fərqlər burada hesablanır (atılan kadr, ilişmə hadisələri, göstərilən FPS)
function setYt(y) {
  const now = Date.now();
  if (y && typeof y === 'object' && !y.na) {
    const p = st.ytPrev;
    const dt = p ? (now - p.at) / 1000 : 0;
    // vid: başqa <video>-ya keçid; azalan sayğac: səhifə yenilənib — hər ikisində fərq hesablanmır
    if (p && p.vid === y.vid && dt > 0 && dt < 10) {
      if (Number.isFinite(y.dropped) && Number.isFinite(p.dropped) && y.dropped >= p.dropped) y.dropDelta = y.dropped - p.dropped;
      if (Number.isFinite(y.presented) && Number.isFinite(p.presented) && y.presented >= p.presented) y.presentedFps = round((y.presented - p.presented) / dt, 1);
      const ev = (x) => (x.waiting || 0) + (x.stalled || 0);
      y.stallDelta = Math.max(0, ev(y) - ev(p));
    }
    st.ytPrev = { at: now, vid: y.vid, dropped: y.dropped, presented: y.presented, waiting: y.waiting, stalled: y.stalled };
  }
  st.yt = y;
  st.ytAt = now;
}
function healEvent(kind, data) {
  if (kind === 'start') counters.heal[data?.reason === 'manual' ? 'manual' : 'auto']++;
  else if (kind === 'ok') counters.heal.ok++;
  else if (kind === 'fail') counters.heal.fail++;
  counters.heal.last = { kind, at: Date.now(), ...data };
  diag.event('K', `heal-${kind}`, data);
}

// ---------------------------------------------------------------------------
// Pəncərə hadisələri (kiçiltmə, fokus, görünmə, cavab vermə)
// ---------------------------------------------------------------------------
function attachWindow(win, name) {
  if (!win || win.isDestroyed?.()) return;
  const w = (st.windows[name] = { focused: false, minimized: false, visible: false, fullscreen: false, unresponsive: 0 });
  const ev = (type, data) => diag.event('M', `win-${name}-${type}`, data);
  for (const e of ['minimize', 'restore', 'maximize', 'unmaximize', 'show', 'hide', 'enter-full-screen', 'leave-full-screen']) {
    win.on(e, () => {
      if (e === 'minimize') w.minimized = true;
      if (e === 'restore') w.minimized = false;
      if (e === 'show') w.visible = true;
      if (e === 'hide') w.visible = false;
      if (e.endsWith('full-screen')) w.fullscreen = e.startsWith('enter');
      ev(e);
    });
  }
  win.on('focus', () => { w.focused = true; ev('focus'); });
  win.on('blur', () => { w.focused = false; ev('blur'); });
  win.webContents?.on?.('unresponsive', () => { w.unresponsive++; ev('unresponsive'); });
  win.webContents?.on?.('responsive', () => ev('responsive'));
}
function windowsState() {
  const out = {};
  for (const [name, win] of [['app', winAlive() ? S.win : null], ['kino', filmAlive() ? S.film : null]]) {
    if (!win) { out[name] = NA('inactive', 'pəncərə yoxdur'); continue; }
    out[name] = {
      visible: safe(() => win.isVisible()), minimized: safe(() => win.isMinimized()), focused: safe(() => win.isFocused()),
      fullscreen: safe(() => win.isFullScreen()), size: safe(() => win.getContentSize()), onScreen: safe(() => { const b = win.getBounds(); return b.x > -10000 && b.y > -10000; }),
      throttling: safe(() => win.webContents.getBackgroundThrottling()), unresponsiveCount: st.windows[name]?.unresponsive || 0,
    };
  }
  return out;
}

// ---------------------------------------------------------------------------
function start() {
  if (st.started) return;
  st.started = true;
  diag.startSession(path.join(app.getPath('userData'), 'diagnostics'));
  diag.event('M', 'app-started', { version: app.getVersion(), electron: process.versions.electron, chrome: process.versions.chrome });
  sysinfo.collect().then((s) => diag.event('M', 'system', { cpu: s.cpu?.model, gpus: (s.gpus || []).map((g) => `${g.name}${g.chromiumActive ? ' (aktiv)' : ''}`), gl: s.chromiumGpu?.glRenderer, power: s.power?.source }))
    .catch((e) => diag.event('M', 'system-error', e.message));
  st.prevCpu = os.cpus();
  st.timer = setInterval(tick, 1000);
  st.ifaces = ifaceSig();
  st.ifTimer = setInterval(checkIfaces, 5000);
  checkDns();
  st.dnsTimer = setInterval(checkDns, 60000);
  st.wifiTimer = setInterval(checkWifi, 30000);

  app.on('child-process-gone', (_e, d) => {
    if (d?.type === 'GPU') counters.gpuGone++; else counters.otherGone++;
    counters.crashes.push({ t: Date.now(), type: d?.type, reason: d?.reason, exitCode: d?.exitCode, name: d?.serviceName || d?.name });
    diag.event('M', 'process-gone', { type: d?.type, reason: d?.reason, exitCode: d?.exitCode, name: d?.serviceName || d?.name });
  });
  app.on('render-process-gone', (_e, wc, d) => {
    const which = filmAlive() && wc === S.film.webContents ? 'kino' : winAlive() && wc === S.win.webContents ? 'app' : 'other';
    if (which === 'kino') counters.kinoGone++; else if (which === 'app') counters.appGone++; else counters.otherGone++;
    counters.crashes.push({ t: Date.now(), type: `renderer:${which}`, reason: d?.reason, exitCode: d?.exitCode });
    diag.event('M', 'renderer-gone', { which, reason: d?.reason, exitCode: d?.exitCode });
  });
  app.on('gpu-info-update', () => diag.event('M', 'gpu-info-update'));
  try {
    for (const e of ['on-ac', 'on-battery', 'suspend', 'resume', 'lock-screen', 'unlock-screen', 'user-did-become-active', 'user-did-resign-active']) {
      powerMonitor.on(e, () => {
        if (e === 'on-ac' || e === 'on-battery') counters.power.acSwitches++;
        if (e === 'suspend') counters.power.suspends++;
        diag.event('M', `power-${e}`);
      });
    }
    powerMonitor.on('speed-limit-change', (d) => { const limit = typeof d === 'number' ? d : d?.limit ?? null; counters.speedLimit.push({ t: Date.now(), limit }); diag.event('M', 'cpu-speed-limit', { limit }); });
    powerMonitor.on('thermal-state-change', (d) => diag.event('M', 'thermal-state', { state: d?.state ?? null }));
  } catch (e) { diag.event('M', 'power-events-error', e.message); }
  if (process.platform !== 'darwin') counters.thermalState = NA('unsupported', 'termal vəziyyət hadisəsi yalnız macOS');
}
function stop() {
  clearInterval(st.timer); clearInterval(st.ifTimer); clearInterval(st.dnsTimer); clearInterval(st.wifiTimer); clearTimeout(st.nvTimer);
  st.started = false;
  stopWinCounters();
}
function setDeep(on) {
  if (st.deep === on) return st.deep;
  st.deep = on;
  diag.event('M', 'diag-deep', { on });
  if (on) { st.psRestarts = 0; scheduleNvidia(); checkWifi(); } else { stopWinCounters(); st.win = null; st.winErr = null; st.nv = null; st.wifi = null; }
  return st.deep;
}

// Tam yerli hesabat (pəncərə onu partnyorun hesabatı ilə birləşdirir)
async function report({ maxSnapshots = RING, extra = {} } = {}) {
  const system = await sysinfo.collect(60000); // enerji/ASUS rejimi dəyişmiş ola bilər — hesabat üçün təzələ
  return {
    app: { version: app.getVersion(), electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node, uptimeSec: Math.round(process.uptime()), sessionFile: path.basename(diag.sessionFile() || '') || null },
    deep: st.deep,
    system,
    counters: JSON.parse(JSON.stringify(counters)),
    latest: withReasons(ring.at(-1)) || null,
    gpuSample: st.sample, // son GPU nümunəsi (paylaşım vaxtı ölçülüb; 'at' — vaxtı)
    log: diag.fileStatus(),
    snapshots: ring.slice(-maxSnapshots),
    events: diag.events(),
    windows: windowsState(),
    previousSession: diag.previousSession(),
    ...extra,
  };
}
function live() {
  st.panelAt = Date.now();
  sysinfo.collect(); // gözləmədən: nəticə hazır olanda paneldə görünür
  return { system: sysinfo.cached() || NA('inactive', 'sistem məlumatı oxunur…'), latest: withReasons(ring.at(-1)) || null, recent: ring.slice(-30), gpuSample: st.sample, deep: st.deep, counters: { heal: counters.heal, gpuGone: counters.gpuGone, crashes: counters.crashes.length }, windows: windowsState() };
}

module.exports = { probe, measuring, start, stop, setDeep, setRenderer, setYt, healEvent, attachWindow, report, live, WIN_COUNTERS_PS, withReasons, cpuDelta, parseCounters, parseNvidia, NV_FULL, NV_BASE, _ring: ring, _counters: counters, _sample: sample };
