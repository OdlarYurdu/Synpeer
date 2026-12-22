// Synpeer — Sistem məlumatı (diaqnostika üçün): OS, CPU, RAM, GPU-lar (adı ilə), Chromium GPU statusu,
// enerji planı/batareya, ASUS rejimi, şəbəkə adapteri və Wi-Fi, GPU sürücü xətaları.
// Windows-da bir dəfəlik, yalnız oxuyan PowerShell sorğusu ilə; ölçülə bilməyən hər şey N/A (səbəb ilə).
// Heç vaxt toplanmır: kompüter adı, istifadəçi adı, IP/MAC, Wi-Fi şəbəkəsinin adı (SSID/BSSID).
'use strict';
const os = require('os');
const fs = require('fs');
const { spawn, execFile } = require('child_process');
const { app, powerMonitor } = require('electron');
const { NA, round } = require('../src/lib/diag-lib');

const IS_WIN = process.platform === 'win32';

// ---------------------------------------------------------------------------
// Proses köməkçiləri
// ---------------------------------------------------------------------------
// Skript -EncodedCommand ilə verilir: "-Command -" (stdin) rejimində PowerShell çoxsətirli blokları konsolda
// yazılmış kimi oxuyur və heç bir nəticə qaytarmır. Skriptlər sabitdir — kənar mətn əlavə olunmur.
const psArgs = (script) => ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')];
function runPS(script, timeout = 20000) {
  return new Promise((resolve) => {
    let out = '', err = '', done = false;
    let p;
    try {
      p = spawn('powershell.exe', psArgs(script), { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) { resolve({ ok: false, err: e.message }); return; }
    const finish = (r) => { if (!done) { done = true; clearTimeout(t); resolve(r); } };
    const t = setTimeout(() => { try { p.kill(); } catch {} finish({ ok: false, err: 'timeout' }); }, timeout);
    p.stdout.setEncoding('utf8'); // çoxbaytlı simvol iki hissəyə düşəndə pozulmasın
    p.stderr.setEncoding('utf8');
    p.stdout.on('data', (d) => { out += d; if (out.length > 5e6) p.kill(); });
    p.stderr.on('data', (d) => { err += d; });
    p.on('error', (e) => finish({ ok: false, err: e.message }));
    p.on('close', (code) => finish({ ok: code === 0 || out.length > 0, out, err: err.slice(0, 500), code }));
  });
}
function run(cmd, args, timeout = 6000) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout, windowsHide: true, maxBuffer: 2e6 }, (e, stdout, stderr) => {
      resolve(e ? { ok: false, err: (e.code === 'ENOENT' ? 'tapılmadı' : e.message).slice(0, 200), out: stdout } : { ok: true, out: stdout, err: stderr });
    });
  });
}

// ---------------------------------------------------------------------------
// Windows sorğusu (bir dəfə). DXGI adapterləri C# ilə: LUID → GPU adı (GPU sayğaclarını adla göstərmək üçün).
// ---------------------------------------------------------------------------
const DXGI_CS = [
  'using System; using System.Runtime.InteropServices; using System.Collections.Generic;',
  'public static class SynDxgi {',
  '  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]',
  '  public struct DESC1 { [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string Description; public uint VendorId; public uint DeviceId; public uint SubSysId; public uint Revision;',
  '    public UIntPtr DedicatedVideoMemory; public UIntPtr DedicatedSystemMemory; public UIntPtr SharedSystemMemory; public uint LuidLow; public int LuidHigh; public uint Flags; }',
  '  [ComImport, Guid("29038f61-3839-4626-91fd-086879011a05"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]',
  '  interface IAdapter1 { void a1(); void a2(); void a3(); void a4(); void a5(); void a6(); void a7(); [PreserveSig] int GetDesc1(out DESC1 d); }',
  '  [ComImport, Guid("770aae78-f26f-4dba-a829-253c83d1b387"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]',
  '  interface IFactory1 { void f1(); void f2(); void f3(); void f4(); void f5(); void f6(); void f7(); void f8(); void f9(); [PreserveSig] int EnumAdapters1(uint i, out IAdapter1 a); }',
  '  [DllImport("dxgi.dll")] static extern int CreateDXGIFactory1(ref Guid riid, [MarshalAs(UnmanagedType.Interface)] out IFactory1 f);',
  '  public static string[] List() {',
  '    var r = new List<string>(); var g = new Guid("770aae78-f26f-4dba-a829-253c83d1b387"); IFactory1 f;',
  '    if (CreateDXGIFactory1(ref g, out f) != 0) return r.ToArray();',
  '    for (uint i = 0; i < 16; i++) { IAdapter1 a; if (f.EnumAdapters1(i, out a) != 0) break; DESC1 d; if (a.GetDesc1(out d) != 0) continue;',
  '      r.Add(String.Format("0x{0:X8}_0x{1:X8}|{2}|{3}|{4}|{5}|{6}", (uint)d.LuidHigh, d.LuidLow, d.VendorId, d.DeviceId, (ulong)d.DedicatedVideoMemory / 1048576, d.Flags, d.Description)); }',
  '    return r.ToArray(); } }',
].join('\n');

const WIN_INFO_PS = String.raw`
$ErrorActionPreference = 'SilentlyContinue'; $ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$r = [ordered]@{}
$os = Get-CimInstance Win32_OperatingSystem
$cv = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion'
$r.os = [ordered]@{ caption = $os.Caption; version = $os.Version; build = $os.BuildNumber; ubr = $cv.UBR; display = $cv.DisplayVersion }
$cpu = Get-CimInstance Win32_Processor | Select-Object -First 1
$r.cpu = [ordered]@{ name = "$($cpu.Name)".Trim(); cores = $cpu.NumberOfCores; threads = $cpu.NumberOfLogicalProcessors; maxMHz = $cpu.MaxClockSpeed }
$r.gpus = @(Get-CimInstance Win32_VideoController | ForEach-Object { [ordered]@{ name = $_.Name; driver = $_.DriverVersion; driverDate = "$($_.DriverDate)"; pnp = $_.PNPDeviceID; ram = $_.AdapterRAM; status = $_.Status; err = $_.ConfigManagerErrorCode } })
$r.vram = @(Get-ItemProperty 'HKLM:\SYSTEM\ControlSet001\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}\0*' | Where-Object { $_.DriverDesc } | ForEach-Object { [ordered]@{ desc = $_.DriverDesc; mem = $_.'HardwareInformation.qwMemorySize' } })
try { Add-Type -TypeDefinition @'
${DXGI_CS}
'@ -ErrorAction Stop; $r.dxgi = @([SynDxgi]::List()) } catch { $r.dxgiErr = "$($_.Exception.Message)" }
$r.plan = (powercfg /getactivescheme) -join ' '
$pp = Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control\Power\User\PowerSchemes'
$r.overlayAC = $pp.ActiveOverlayAcPowerScheme; $r.overlayDC = $pp.ActiveOverlayDcPowerScheme
$b = Get-CimInstance Win32_Battery | Select-Object -First 1
if ($b) { $r.battery = [ordered]@{ charge = $b.EstimatedChargeRemaining; status = $b.BatteryStatus } }
$r.net = @(Get-NetAdapter -Physical | Where-Object Status -eq 'Up' | ForEach-Object { [ordered]@{ desc = $_.InterfaceDescription; driver = $_.DriverVersion; media = "$($_.PhysicalMediaType)"; speed = "$($_.LinkSpeed)"; ndis = "$($_.NdisPhysicalMedium)" } })
$r.wlan = (netsh wlan show interfaces) -join [Environment]::NewLine
try {
  $a = Get-CimInstance -Namespace root/wmi -ClassName AsusAtkWmi_WMNB -ErrorAction Stop | Select-Object -First 1
  if (-not $a) { throw 'AsusAtkWmi_WMNB yoxdur' }
  $asus = [ordered]@{}
  foreach ($p in @(@('perf', 0x00120075), @('vivoPerf', 0x00110019), @('eco', 0x00090020), @('mux', 0x00090016), @('muxVivo', 0x00090026))) {
    try { $res = Invoke-CimMethod -InputObject $a -MethodName DSTS -Arguments @{ Device_ID = [uint32]$p[1] } -ErrorAction Stop; $asus[$p[0]] = [int64]$res.device_status } catch { $asus[$p[0]] = "ERR $($_.Exception.Message)" }
  }
  $r.asus = $asus
} catch { $r.asusErr = "$($_.Exception.Message)" }
try { $r.thermal = @(Get-CimInstance -Namespace root/wmi -ClassName MSAcpi_ThermalZoneTemperature -ErrorAction Stop | ForEach-Object { [math]::Round($_.CurrentTemperature / 10 - 273.15, 1) }) } catch { $r.thermalErr = "$($_.Exception.Message)" }
$r.gpuEvents = @(Get-WinEvent -FilterHashtable @{ LogName = 'System'; StartTime = (Get-Date).AddDays(-1); ProviderName = @('Display', 'nvlddmkm', 'amdkmdag', 'amdwddmg', 'igfx') } -MaxEvents 50 -ErrorAction SilentlyContinue | ForEach-Object { [ordered]@{ id = $_.Id; p = $_.ProviderName; t = $_.TimeCreated.ToUniversalTime().ToString('o'); lvl = $_.Level } })
$r | ConvertTo-Json -Depth 5 -Compress
`;

// ---------------------------------------------------------------------------
// Ayrıştırıcılar (testlənir)
// ---------------------------------------------------------------------------
// netsh wlan show interfaces: etiketlər Windows dilinə görə dəyişir — dəyərin formasına görə tanınır.
// SSID/BSSID/MAC sətirləri heç vaxt saxlanılmır.
// netsh Wi-Fi vermədisə səbəb: icazə xətası "bağlı deyil" kimi göstərilməsin
function wlanWhy(txt) {
  const t = String(txt || '').trim();
  if (!t) return NA('failed', 'netsh cavab vermədi');
  if (/ms-settings:privacy-location|location (?:permission|services)|WlanQueryInterface/i.test(t)) return NA('failed', 'Windows məkan (location) icazəsi verilməyib — Parametrlər → Məxfilik → Məkan');
  if (/no wireless interface/i.test(t)) return NA('inactive', 'Wi-Fi adapteri yoxdur');
  if (/wlansvc/i.test(t)) return NA('inactive', 'Windows WLAN xidməti işləmir');
  if (/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-/i.test(t)) return NA('inactive', 'Wi-Fi bağlı deyil (kabel?)'); // interfeys var (GUID), bağlantı yoxdur
  return NA('failed', `netsh cavabı tanınmadı: ${t.replace(/\s+/g, ' ').slice(0, 120)}`);
}
function parseWlan(txt) {
  if (typeof txt !== 'string' || !/802\.11|GHz/i.test(txt)) return null;
  const blocks = txt.split(/\r?\n\s*\r?\n/).filter((b) => /802\.11|GHz/i.test(b));
  const res = [];
  for (const b of blocks) {
    const r = {};
    const rates = [];
    for (const line of b.split(/\r?\n/)) {
      const m = line.match(/^\s*([^:]+?)\s*:\s*(.+?)\s*$/);
      if (!m) continue;
      const [, k, v] = m;
      if (/ssid|bssid|mac|physical address|fiziki/i.test(k) || /^(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}$/i.test(v)) continue;
      if (/^\d{1,3}\s?%$/.test(v)) r.signalPct = parseInt(v, 10);
      else if (/^802\.11\w+$/i.test(v)) r.radio = v;
      else if (/^\d+(?:[.,]\d+)?\s*GHz$/i.test(v)) r.band = v.replace(',', '.');
      else if (/channel|kanal|canal/i.test(k) && /^\d{1,3}$/.test(v)) r.channel = Number(v);
      else if (/\(mbps\)|mbit/i.test(k) && /^\d+(?:[.,]\d+)?$/.test(v)) rates.push([k, Number(v.replace(',', '.'))]);
      else if (/^(state|durum|status|zustand|état|estado|vəziyyət)$/i.test(k)) r.state = v;
      else if (/authentication|kimlik|doğrulama|auth/i.test(k)) r.auth = v;
      else if (/rssi/i.test(k) && /^-?\d+$/.test(v)) r.rssi = Number(v);
    }
    const rx = rates.find(([k]) => /receive|alma|empf|récep|recep|qəbul/i.test(k)) || rates[0];
    const tx = rates.find(([k]) => /transmit|gönder|send|émis|transm|ötür/i.test(k)) || rates[1];
    if (rx) r.rxMbps = rx[1];
    if (tx) r.txMbps = tx[1];
    if (Object.keys(r).length) res.push(r);
  }
  return res.length ? (res.find((r) => r.signalPct !== undefined) || res[0]) : null;
}

const PLAN_NAMES = {
  '381b4222-f694-41f0-9685-ff5bb260df2e': 'Balanced',
  '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c': 'High performance',
  'a1841308-3541-4fab-bc81-f71556f20b4a': 'Power saver',
  'e9a42b02-d5df-448d-aa00-03f14749eb61': 'Ultimate Performance',
};
const OVERLAY_NAMES = {
  '961cc777-2547-4f9d-8174-7d86181b8a7a': 'Ən yaxşı enerji səmərəliliyi',
  '00000000-0000-0000-0000-000000000000': 'Balans',
  '3af9b8d9-7c97-431d-ad78-34a8bfea439f': 'Daha yaxşı performans',
  'ded574b5-45a0-4f42-8737-46345c09c238': 'Ən yaxşı performans',
};
function parsePlan(txt) {
  if (typeof txt !== 'string') return null;
  const g = txt.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  const name = txt.match(/\(([^()]+)\)\s*$/);
  if (!g && !name) return null;
  return `${(name && name[1].trim()) || PLAN_NAMES[g[0].toLowerCase()] || 'naməlum'}${g ? ` {${g[0].toLowerCase()}}` : ''}`;
}
const overlayName = (g) => (typeof g === 'string' ? OVERLAY_NAMES[g.toLowerCase()] || `naməlum {${g}}` : null);

// ASUS ACPI (AsusAtkWmi_WMNB.DSTS): 0x10000 biti "mövcuddur", aşağı 16 bit dəyərdir (G-Helper ilə eyni oxunuş)
function asusValue(x) {
  if (typeof x !== 'number' || !Number.isFinite(x) || x < 0 || x === 0xfffffffe) return null;
  return x & 0x10000 ? x & 0xffff : null;
}
function decodeAsus(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const perf = asusValue(raw.perf) ?? asusValue(raw.vivoPerf);
  const eco = asusValue(raw.eco);
  const mux = asusValue(raw.mux) ?? asusValue(raw.muxVivo);
  // Oxunuş xətası ("ERR …", məs. icazə yoxdur) ilə "cihazda yoxdur" ayrılır
  const why = (keys, text) => { const e = keys.map((k) => raw[k]).find((x) => typeof x === 'string' && x.startsWith('ERR')); return e ? NA('failed', `ASUS ACPI: ${e.slice(4, 160)}`) : NA('unsupported', text); };
  const PERF = { 0: 'Performance (balans)', 1: 'Turbo', 2: 'Silent' };
  return {
    perfMode: perf === null ? why(['perf', 'vivoPerf'], 'bu modeldə ASUS ACPI performans dəyəri yoxdur') : `${PERF[perf] || 'Manual/naməlum'} (${perf})`,
    gpuMode: eco === 1 ? 'Eco — RTX söndürülüb, yalnız daxili GPU' : mux === 0 ? 'Ultimate — MUX: yalnız diskret GPU' : mux === 1 ? 'Standard/Optimus — hibrid' : why(['eco', 'mux', 'muxVivo'], 'bu modeldə ASUS ACPI GPU dəyəri yoxdur'),
    raw: { perf, eco, mux },
  };
}

// DXGI: "0xHIGH_0xLOW|vendor|device|MB|flags|ad"
function parseDxgi(list) {
  const out = [];
  for (const s of Array.isArray(list) ? list : []) {
    const p = String(s).split('|');
    if (p.length < 6) continue;
    const flags = Number(p[4]);
    if (flags & 2) continue; // proqram adapteri (Microsoft Basic Render Driver)
    out.push({ luid: p[0].toLowerCase(), vendorId: Number(p[1]), deviceId: Number(p[2]), vramMB: Number(p[3]), name: p.slice(5).join('|').trim() });
  }
  return out;
}
const venDev = (pnp) => {
  const m = String(pnp || '').match(/VEN_([0-9A-F]{4})&DEV_([0-9A-F]{4})/i);
  return m ? { vendorId: parseInt(m[1], 16), deviceId: parseInt(m[2], 16) } : null;
};
const hex4 = (n) => (typeof n === 'number' ? '0x' + n.toString(16).padStart(4, '0') : null);
const VENDORS = { 0x10de: 'NVIDIA', 0x1002: 'AMD', 0x1022: 'AMD', 0x8086: 'Intel', 0x1414: 'Microsoft', 0x106b: 'Apple', 0x5143: 'Qualcomm' };

// Chromium VideoCodecProfile → ailə adı
function profileFamily(p) {
  if (p >= 0 && p <= 10) return 'H.264';
  if (p === 11) return 'VP8';
  if (p >= 12 && p <= 15) return 'VP9';
  if ((p >= 16 && p <= 18) || (p >= 30 && p <= 36)) return 'HEVC';
  if (p >= 25 && p <= 27) return 'AV1';
  if ((p >= 19 && p <= 23) || p === 28 || p === 29) return 'Dolby Vision';
  return `profil ${p}`;
}
function findProfiles(obj, re, depth = 0, acc = []) {
  if (!obj || typeof obj !== 'object' || depth > 6) return acc;
  for (const [k, v] of Object.entries(obj)) {
    if (re.test(k) && Array.isArray(v)) acc.push(...v);
    else if (v && typeof v === 'object') findProfiles(v, re, depth + 1, acc);
  }
  return acc;
}
function summarizeProfiles(list) {
  if (!list.length) return NA('unsupported', 'Electron profil siyahısını vermir — aparat dəstəyi üçün mediaCapabilities sətirlərinə bax');
  const fam = new Map();
  for (const e of list) {
    const f = profileFamily(Number(e.profile));
    const w = e.maxResolutionWidth || e.maxResolution?.width || 0, h = e.maxResolutionHeight || e.maxResolution?.height || 0;
    const fps = e.maxFramerateNumerator && e.maxFramerateDenominator ? Math.round(e.maxFramerateNumerator / e.maxFramerateDenominator) : null;
    const cur = fam.get(f) || { w: 0, h: 0, fps: null };
    if (w * h > cur.w * cur.h) Object.assign(cur, { w, h });
    if (fps && (!cur.fps || fps > cur.fps)) cur.fps = fps;
    fam.set(f, cur);
  }
  return [...fam].map(([f, c]) => `${f}${c.w ? ` ≤${c.w}x${c.h}` : ''}${c.fps ? `@${c.fps}` : ''}`).join(', ');
}

async function chromiumGpu() {
  let info;
  try { info = await app.getGPUInfo('complete'); } catch (e) { return { error: NA('failed', e.message) }; }
  const aux = info?.auxAttributes || {};
  let featureStatus = null;
  try { featureStatus = app.getGPUFeatureStatus(); } catch (e) { featureStatus = NA('failed', e.message); }
  return {
    devices: (info?.gpuDevice || []).map((g) => ({
      vendorId: g.vendorId, deviceId: g.deviceId, active: !!g.active, vendor: VENDORS[g.vendorId] || hex4(g.vendorId),
      driverVendor: g.driverVendor, driverVersion: g.driverVersion, deviceString: g.deviceString,
    })),
    glRenderer: aux.glRenderer || NA('unsupported', 'GPU prosesi glRenderer bildirmədi'),
    glVendor: aux.glVendor, glImpl: aux.glImplementationParts, angle: aux.displayType,
    softwareRendering: aux.softwareRendering, passthrough: aux.passthroughCmdDecoder, sandboxed: aux.sandboxed,
    optimus: aux.optimus, amdSwitchable: aux.amdSwitchable, dx12: aux.supportsDx12, vulkan: aux.supportsVulkan,
    directComposition: aux.directComposition, overlayInfo: aux.overlayInfo, initMs: aux.initializationTime,
    featureStatus,
    decodeProfiles: summarizeProfiles(findProfiles(info, /videoDecodeAcceleratorSupportedProfile/i)),
    encodeProfiles: summarizeProfiles(findProfiles(info, /videoEncodeAcceleratorSupportedProfile/i)),
  };
}

// Windows GPU siyahısı + Chromium-un aktiv GPU-su + DXGI LUID → bir siyahı, adlarla
function mergeGpus(win, chromium, dxgi) {
  const out = [];
  const vram = Array.isArray(win?.vram) ? win.vram : [];
  for (const g of Array.isArray(win?.gpus) ? win.gpus : []) {
    const id = venDev(g.pnp);
    const dx = id && dxgi.find((x) => x.vendorId === id.vendorId && x.deviceId === id.deviceId);
    const cr = id && chromium?.devices?.find((x) => x.vendorId === id.vendorId && x.deviceId === id.deviceId);
    const reg = vram.find((v) => v.desc === g.name);
    const regMB = typeof reg?.mem === 'number' && reg.mem > 0 ? Math.round(reg.mem / 1048576) : null;
    out.push({
      name: g.name, vendor: id ? VENDORS[id.vendorId] || hex4(id.vendorId) : null, ids: id ? `${hex4(id.vendorId)}:${hex4(id.deviceId)}` : null,
      driver: g.driver, status: g.status, errCode: g.err ?? null, vramMB: regMB ?? dx?.vramMB ?? (g.ram > 0 ? Math.round(g.ram / 1048576) : null),
      luid: dx?.luid || null, chromiumActive: !!cr?.active,
    });
  }
  if (!out.length) {
    for (const c of chromium?.devices || []) {
      out.push({ name: c.deviceString || `${c.vendor} ${hex4(c.deviceId)}`, vendor: c.vendor, ids: `${hex4(c.vendorId)}:${hex4(c.deviceId)}`, driver: c.driverVersion, chromiumActive: c.active });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Toplama
// ---------------------------------------------------------------------------
let cache = null;
let pending = null;
let cachedAt = 0;
let failures = 0;
const RETRY_MS = 60000;
const MAX_RETRY = 3;
let dxgiMap = new Map(); // luid → GPU adı (perfmon GPU sayğacları üçün)

// maxAgeMs: bundan köhnə nəticə yenidən oxunur (enerji/ASUS rejimi sessiya ərzində dəyişə bilər).
// Windows sorğusu alınmayıbsa, 1 dəqiqədən bir (ən çoxu 3 dəfə) təkrar cəhd olunur; xəta heç vaxt atılmır.
function collect(maxAgeMs = Infinity) {
  if (pending) return pending;
  const age = Date.now() - cachedAt;
  const retry = cache?.winError && failures < MAX_RETRY && age > RETRY_MS;
  if (cache && !retry && age <= maxAgeMs) return Promise.resolve(cache);
  pending = gather().then((r) => {
    failures = r.winError ? failures + 1 : 0;
    // Yeniləmə alınmadısa əvvəlki tam nəticə qalır (xəta və yaşı göstərilməklə)
    cache = r.winError && cache && !cache.winError ? { ...cache, refreshError: r.winError } : r;
    return cache;
  }, (e) => {
    failures++;
    if (!cache) cache = { winError: NA('failed', `sistem məlumatı: ${e.message}`) };
    return cache;
  }).finally(() => { cachedAt = Date.now(); pending = null; });
  return pending;
}
async function gather() {
    const r = {};
    const cpus = os.cpus() || [];
    r.os = { name: process.platform, version: process.getSystemVersion?.() || os.release(), build: os.release(), arch: process.arch };
    r.cpu = { model: (cpus[0]?.model || '?').trim(), threads: cpus.length, cores: null, baseMHz: cpus[0]?.speed || null };
    r.ram = { totalMB: Math.round(os.totalmem() / 1048576) };
    r.chromiumGpu = await chromiumGpu();
    let win = null;
    if (IS_WIN) {
      const ps = await runPS(WIN_INFO_PS);
      if (ps.ok) { try { win = JSON.parse(ps.out.trim().split(/\r?\n/).filter(Boolean).pop()); } catch (e) { r.winError = NA('failed', `JSON: ${e.message}`); } } else r.winError = NA('failed', ps.err);
    }
    if (IS_WIN && (!win || typeof win !== 'object')) { win = null; r.winError ||= NA('failed', 'PowerShell boş cavab verdi'); }
    // Sorğu alınmayıbsa, Windows sahələri "yoxdur" yox, "alınmadı" kimi yazılır
    const winNA = (why) => (!IS_WIN ? NA('unsupported', 'yalnız Windows') : r.winError ? NA('failed', `Windows sorğusu: ${r.winError.why}`) : why);
    const dx = parseDxgi(win?.dxgi);
    if (dx.length) dxgiMap = new Map(dx.map((x) => [x.luid, x.name]));
    if (win) {
      r.os = { name: win.os?.caption || 'Windows', version: win.os?.display ? `${win.os.display} (${win.os.version})` : win.os?.version, build: `${win.os?.build || '?'}${win.os?.ubr ? '.' + win.os.ubr : ''}`, arch: process.arch };
      r.cpu = { model: win.cpu?.name || r.cpu.model, cores: win.cpu?.cores ?? null, threads: win.cpu?.threads ?? r.cpu.threads, baseMHz: win.cpu?.maxMHz ?? r.cpu.baseMHz };
    }
    r.gpus = mergeGpus(win, r.chromiumGpu, dx);
    if (win?.dxgiErr) r.dxgiError = NA('failed', win.dxgiErr);
    // Enerji
    const onBattery = (() => { try { return powerMonitor.isOnBatteryPower(); } catch { return null; } })();
    r.power = {
      source: onBattery === null ? NA('unsupported', 'powerMonitor yoxdur') : onBattery ? 'Batareya' : 'Elektrik (AC)',
      battery: win?.battery ? `${win.battery.charge}% (status ${win.battery.status})` : winNA(NA('unsupported', 'batareya tapılmadı')),
      plan: parsePlan(win?.plan) || winNA(NA('failed', 'powercfg cavab vermədi')),
      mode: overlayName(onBattery ? win?.overlayDC : win?.overlayAC) || winNA(NA('unsupported', 'Windows enerji rejimi registrdə yoxdur')),
    };
    // ASUS (Armoury Crate rejimi və GPU MUX/Eco)
    if (win?.asus) r.asus = decodeAsus(win.asus);
    else {
      const na = winNA(NA(/denied|rədd|engellendi|erişim/i.test(win?.asusErr || '') ? 'failed' : 'unsupported', `ASUS ACPI WMI əlçatmazdır${win?.asusErr ? ': ' + win.asusErr : ''}`));
      r.asus = { perfMode: na, gpuMode: inferGpuMode(r.gpus) || na };
    }
    r.cpuTemp = win?.thermal?.length ? `${win.thermal.join(' / ')} °C (ACPI termal zona — CPU-nun özü deyil)` : winNA(NA('unsupported', `Windows standart API vermir${win?.thermalErr ? ' (' + String(win.thermalErr).slice(0, 80) + ')' : ''}; HWiNFO/Armoury lazımdır`));
    r.cpuPower = NA('unsupported', 'Windows-da sürücüsüz standart API yoxdur (HWiNFO/Ryzen Master lazımdır)');
    // Disk
    try { const st = fs.statfsSync(app.getPath('userData')); r.disk = `${round((st.bavail * st.bsize) / 1e9, 1)} GB boş / ${round((st.blocks * st.bsize) / 1e9, 0)} GB`; } catch (e) { r.disk = NA('failed', e.message); }
    // Şəbəkə
    r.net = {
      adapter: Array.isArray(win?.net) && win.net.length ? win.net.map((n) => `${n.desc} · driver ${n.driver || '?'} · ${n.media || n.ndis || '?'} · ${n.speed || '?'}`).join(' | ') : winNA(NA('failed', 'Get-NetAdapter cavab vermədi')),
      wifi: parseWlan(win?.wlan) || winNA(wlanWhy(win?.wlan)),
    };
    // GPU sürücü hadisələri (TDR — "Display driver stopped responding" və s.), son 24 saat
    r.gpuEvents = Array.isArray(win?.gpuEvents) ? { count: win.gpuEvents.length, last: win.gpuEvents.slice(0, 10) } : winNA(NA('failed', 'Windows jurnalı oxunmadı'));
    return r;
}
// ASUS WMI olmadıqda: GPU siyahısından təxmin (RTX görünmürsə/xətalıdırsa → Eco; yalnız diskret → MUX)
function inferGpuMode(gpus) {
  if (!Array.isArray(gpus) || !gpus.length) return null;
  const dgpu = gpus.filter((g) => g.vendor === 'NVIDIA' || (g.vendor === 'AMD' && (g.vramMB || 0) > 2048));
  if (!dgpu.length) return gpus.length === 1 ? 'Yalnız bir GPU görünür (diskret yoxdur və ya Eco rejimi) — təxmin' : null;
  if (dgpu.some((g) => g.errCode && g.errCode !== 0)) return 'Diskret GPU söndürülüb (Eco?) — təxmin';
  if (gpus.length === 1) return 'Yalnız diskret GPU görünür (MUX/Ultimate?) — təxmin';
  return 'Hibrid (daxili + diskret) — təxmin';
}

// Wi-Fi vəziyyəti (sessiya ərzində dövri) — yalnız siqnal/zolaq/sürət
async function wifiNow() {
  if (!IS_WIN) return NA('unsupported', 'yalnız Windows');
  const r = await run('netsh', ['wlan', 'show', 'interfaces']);
  if (!r.ok) return r.out ? wlanWhy(r.out) : NA('failed', r.err);
  return parseWlan(r.out) || wlanWhy(r.out);
}

module.exports = { collect, cached: () => cache, psArgs, WIN_INFO_PS, wifiNow, run, runPS, IS_WIN, dxgiMap: () => dxgiMap, parseWlan, wlanWhy, parsePlan, overlayName, decodeAsus, parseDxgi, mergeGpus, summarizeProfiles, inferGpuMode, venDev };
