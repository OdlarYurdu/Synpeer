// Synpeer — Videokart seçimi: iki GPU-lu noutbukda (inteqrasiya olunmuş + NVIDIA/AMD) Chromium adətən zəif olanı
// seçir. Film dekodu, tutma, kiçiltmə və kodlama hamısı onun üzərinə düşür. 'auto' — güclü videokart istənilir.
// Bəzi zəif diskret kartlarda (məs. NVIDIA MX) video kodlayıcı/dekoder yoxdur, bəzi sürücülər isə qeyri-sabitdir:
// belə olsa növbəti açılışda adi seçimə qayıdılır. Seçim yalnız proqram açılanda tətbiq oluna bilər.
'use strict';
const fs = require('fs');
const path = require('path');
const { app } = require('electron');
const diag = require('./diag');

const MODES = new Set(['auto', 'default']);
const st = { file: null, mode: 'auto', blocked: null, active: false, crashes: 0 };

function save() {
  if (!st.file) return;
  try { fs.writeFileSync(st.file, JSON.stringify({ mode: st.mode, blocked: st.blocked })); } catch (e) { diag.log('M', 'gpu.json yazılmadı:', e.code || e.message); }
}
// app 'ready' olmamışdan əvvəl çağırılmalıdır (Chromium açarı)
function init(dir = app.getPath('userData'), platform = process.platform) {
  Object.assign(st, { file: path.join(dir, 'gpu.json'), mode: 'auto', blocked: null, crashes: 0 });
  try {
    const j = JSON.parse(fs.readFileSync(st.file, 'utf8'));
    if (MODES.has(j?.mode)) st.mode = j.mode;
    if (typeof j?.blocked === 'string') st.blocked = j.blocked.slice(0, 40);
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
  st.blocked = null; // istifadəçi yenidən yandırırsa, bir də yoxlanılsın
  save();
  return state();
}
// restart: seçim indi işləyəndən fərqlidir — yenidən açandan sonra tətbiq olunacaq
const state = () => ({ mode: st.mode, active: st.active, blocked: st.blocked, crashes: st.crashes, restart: process.platform === 'win32' && (st.mode === 'auto' && !st.blocked) !== st.active });

module.exports = { init, report, setMode, state };
