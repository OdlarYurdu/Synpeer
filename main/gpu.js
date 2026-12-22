// Synpeer — Videokart seçimi: iki GPU-lu noutbukda (inteqrasiya olunmuş + NVIDIA/AMD) Chromium adətən zəif olanı
// seçir. Bu, standart ('default') seçimdir: ölçmədə inteqrasiya olunmuş kart Kino üçün bəs etdi, güclü kart isə fayda
// vermədən ~18 W işlətdi. 'auto' — istifadəçi güclü videokartı özü istəyib.
// Bəzi zəif diskret kartlarda (məs. NVIDIA MX) video kodlayıcı/dekoder yoxdur, bəzi sürücülər isə qeyri-sabitdir:
// belə olsa növbəti açılışda adi seçimə qayıdılır. Seçim yalnız proqram açılanda tətbiq oluna bilər.
'use strict';
const fs = require('fs');
const path = require('path');
const { app, powerMonitor } = require('electron');
const diag = require('./diag');

const MODES = new Set(['auto', 'default']);
const FILE_V = 2; // 2.1.0 və əvvəl fayl versiyasız idi
const st = { file: null, mode: 'default', blocked: null, active: false, crashes: 0 };

function save() {
  if (!st.file) return;
  try { fs.writeFileSync(st.file, JSON.stringify({ v: FILE_V, mode: st.mode, blocked: st.blocked })); } catch (e) { diag.log('M', 'gpu.json yazılmadı:', e.code || e.message); }
}
// app 'ready' olmamışdan əvvəl çağırılmalıdır (Chromium açarı)
function init(dir = app.getPath('userData'), platform = process.platform) {
  Object.assign(st, { file: path.join(dir, 'gpu.json'), mode: 'default', blocked: null, crashes: 0 });
  try {
    const j = JSON.parse(fs.readFileSync(st.file, 'utf8'));
    if (MODES.has(j?.mode)) st.mode = j.mode;
    if (typeof j?.blocked === 'string') st.blocked = j.blocked.slice(0, 40);
    // Köhnə versiyanın yoxlaması Windows-da H.264 kodlayıcısını heç vaxt görmürdü, "auto" isə istifadəçinin seçimi
    // deyil, standart idi: belə faylın nəticəsi etibarsızdır
    if (!(j?.v >= FILE_V) && /^no-/.test(st.blocked || '')) Object.assign(st, { mode: 'default', blocked: null });
  } catch {} // fayl yoxdur və ya korlanıb → standart
  st.active = platform === 'win32' && st.mode === 'auto' && !st.blocked;
  if (st.active) app.commandLine.appendSwitch('force_high_performance_gpu');
  app.on('child-process-gone', (_e, d) => {
    if (d?.type !== 'GPU' || d.reason === 'clean-exit' || d.reason === 'killed') return;
    if (++st.crashes >= 2) block('crash');
  });
}
function block(why) {
  if (!st.active || st.blocked) return;
  st.blocked = why;
  save();
  diag.event('M', 'gpu-fallback', { why });
}
// Pəncərə aparat H.264 dəstəyini yoxladı: güclü kartda yoxdursa, növbəti açılışda adi seçim
function report({ enc, dec }) {
  diag.event('M', 'gpu-codec', { enc, dec, highPerf: st.active });
  if (!enc || !dec) block(enc ? 'no-decoder' : 'no-encoder');
  return state();
}
function setMode(mode) {
  if (!MODES.has(mode)) throw new Error('bad mode');
  st.mode = mode;
  if (mode === 'auto') st.blocked = null; // istifadəçi yenidən yandırırsa, bir də yoxlanılsın
  save();
  return state();
}
// Film adi kartda donanda (main/media.js) təklif olunacaq güclü kart: işlək və yaddaşı aktiv kartınkından ən azı 2 dəfə çox.
// Batareyada təklif yoxdur (güclü kart onu tez bitirir); əvvəl problem çıxıbsa və ya seçim onsuz da edilibsə — null.
function suggest(gpus, onBattery = powerMonitor.isOnBatteryPower(), platform = process.platform) {
  if (platform !== 'win32' || st.mode !== 'default' || st.blocked || onBattery || !Array.isArray(gpus)) return null;
  const cur = gpus.find((g) => g.chromiumActive);
  if (!cur) return null;
  const min = Math.max(2048, 2 * (cur.vramMB || 0));
  const best = gpus.filter((g) => g !== cur && g.status === 'OK' && !g.errCode && g.vramMB >= min).sort((a, b) => b.vramMB - a.vramMB)[0];
  return best ? String(best.name).slice(0, 60) : null;
}
// restart: seçim indi işləyəndən fərqlidir — yenidən açandan sonra tətbiq olunacaq
const state = () => ({ mode: st.mode, active: st.active, blocked: st.blocked, crashes: st.crashes, restart: process.platform === 'win32' && (st.mode === 'auto' && !st.blocked) !== st.active });

module.exports = { init, report, setMode, suggest, state };
