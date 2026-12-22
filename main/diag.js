// Diaqnostika jurnalı: mətn sətirləri + strukturlu hadisələr (vaxt damğası ilə), saniyəlik ölçmələr.
// Hamısı yaddaşda saxlanılır və cari sessiya faylına (userData/diagnostics/session-*.jsonl) yazılır —
// tətbiq bağlansa/çöksə də son sessiya qalır (son 5 sessiya saxlanılır). Heç yerə göndərilmir:
// yalnız istifadəçi hesabatı saxlayanda/kopyalayanda və ya partnyorun istəyini TƏSDİQLƏYƏNDƏ verilir.
// Şəxsi məlumat yazılmır: saytların yalnız domeni; çat mesajları, otaq kodu, IP və tokenlər yox.
'use strict';
const fs = require('fs');
const path = require('path');
const { sanitize } = require('../src/lib/diag-lib');
const { performance } = require('perf_hooks');

const MAX_LINES = 500;
const MAX_LEN = 400;
const MAX_EVENTS = 5000;
const KEEP_SESSIONS = 5;
const MAX_FILE_BYTES = 60e6; // bu həddən sonra fayla yalnız hadisələr yazılır (saniyəlik ölçmələr yox)
const lines = [];
const events = [];

function fmt(x) {
  if (x instanceof Error) return `${x.name}: ${x.message}`;
  if (typeof x === 'string') return x;
  try { return JSON.stringify(x); } catch { return String(x); }
}

// ---- Sessiya faylı ----
const file = { dir: '', path: '', buf: [], bytes: 0, timer: null, started: Date.now(), skipped: 0, errors: 0, lastError: null };
const fileErr = (e) => { if (e) { file.errors++; file.lastError = e.code || e.message; } };
const fileStatus = () => ({ active: !!file.path, bytes: file.bytes, skippedSnapshots: file.skipped, writeErrors: file.errors, lastError: file.lastError });
function startSession(dir) {
  if (file.path) return file.path;
  try {
    fs.mkdirSync(dir, { recursive: true });
    const old = fs.readdirSync(dir).filter((f) => /^session-.*\.jsonl$/.test(f)).sort();
    for (const f of old.slice(0, Math.max(0, old.length - (KEEP_SESSIONS - 1)))) fs.rmSync(path.join(dir, f), { force: true });
    file.dir = dir;
    file.path = path.join(dir, `session-${new Date().toISOString().replace(/[:.]/g, '-')}.jsonl`);
    // Sessiya başlamazdan əvvəlki hadisələr də fayla düşsün
    for (const e of events) write({ k: 'ev', e });
    file.timer = setInterval(flush, 2000);
    file.timer.unref?.();
  } catch (e) {
    file.path = '';
    fileErr(e);
    console.warn('diag session:', e.message);
  }
  return file.path;
}
function write(rec) {
  if (!file.path) return;
  let s;
  try { s = JSON.stringify(rec) + '\n'; } catch { return; }
  if (file.bytes > (rec.k === 'snap' ? MAX_FILE_BYTES : MAX_FILE_BYTES * 1.5)) { file.skipped++; return; }
  file.bytes += s.length;
  file.buf.push(s);
}
function flush(sync = false) {
  if (!file.path || !file.buf.length) return;
  const data = file.buf.join('');
  file.buf = [];
  if (sync === true) { try { fs.appendFileSync(file.path, data); } catch (e) { fileErr(e); } return; }
  fs.appendFile(file.path, data, fileErr);
}
function endSession(reason = 'quit') {
  event('M', 'app-closed', { reason, uptimeSec: Math.round((Date.now() - file.started) / 1000) });
  flush(true);
  clearInterval(file.timer);
}
// Əvvəlki sessiyanın xülasəsi: düzgün bağlanıbmı (çökmə?), son hadisələr və son ölçmə
function previousSession() {
  try {
    if (!file.dir) return null;
    const list = fs.readdirSync(file.dir).filter((f) => /^session-.*\.jsonl$/.test(f) && path.join(file.dir, f) !== file.path).sort();
    const f = list.at(-1);
    if (!f) return null;
    const p = path.join(file.dir, f);
    const st = fs.statSync(p);
    const size = Math.min(st.size, 2e6);
    const buf = Buffer.alloc(size);
    const fd = fs.openSync(p, 'r');
    try { fs.readSync(fd, buf, 0, size, st.size - size); } finally { fs.closeSync(fd); }
    const raw = buf.toString('utf8').split('\n');
    if (size < st.size) raw.shift(); // yarımçıq ilk sətir
    const recs = raw.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    const ev = recs.filter((r) => r.k === 'ev').map((r) => r.e);
    const closed = ev.find((e) => e.type === 'app-closed');
    return {
      file: f, bytes: st.size,
      endedCleanly: !!closed, closeReason: closed?.data?.reason || null,
      lastEventAt: ev.at(-1)?.t || null,
      events: ev.filter((e) => e.type !== 'log').slice(-200).concat(ev.filter((e) => e.type === 'log').slice(-100)).sort((a, b) => a.t - b.t),
      lastSnapshot: recs.filter((r) => r.k === 'snap').at(-1)?.s || null,
    };
  } catch (e) {
    return { error: e.message };
  }
}

// ---- Hadisələr ----
// src: 'M' (main), 'R' (pəncərə), 'K' (Kino);  type: qısa ad (məs. 'share-start');  data: kiçik obyekt
function event(src, type, data) {
  const e = { t: Date.now(), mono: Math.round(performance.now()), src, type: String(type).slice(0, 60) };
  if (data !== undefined) e.data = sanitize(data); // fayla da təmiz yazılır (IP, tam URL, istifadəçi qovluğu yoxdur)
  events.push(e);
  if (events.length > MAX_EVENTS) events.splice(0, events.length - MAX_EVENTS);
  write({ k: 'ev', e });
  return e;
}
function snapshot(s) { write({ k: 'snap', s }); }

// Mətn sətri (köhnə jurnal) — eyni zamanda 'log' hadisəsi kimi də saxlanılır
function log(src, ...parts) {
  const text = parts.map(fmt).join(' ').replace(/\s+/g, ' ').slice(0, MAX_LEN);
  lines.push(`${new Date().toISOString().slice(11, 23)} ${src} ${text}`);
  if (lines.length > MAX_LINES) lines.splice(0, lines.length - MAX_LINES);
  event(src, 'log', text);
}

// console.warn/error main-də də jurnala düşsün
function hookConsole() {
  for (const k of ['warn', 'error']) {
    const orig = console[k].bind(console);
    console[k] = (...a) => {
      // Node-un rədd edilmiş promise xəbərdarlıqları ayrıca, qısa şəkildə yazılır (main.js) — təkrarlamırıq
      if (!/^\(node:\d+\) UnhandledPromiseRejectionWarning/.test(String(a[0]))) log('M', `[${k}]`, ...a);
      orig(...a);
    };
  }
}

const hostOf = (u) => { try { return new URL(u).host || String(u).slice(0, 40); } catch { return '?'; } };

module.exports = { fileStatus,
  log, event, snapshot, hookConsole, hostOf, startSession, endSession, previousSession, flush,
  lines: () => lines.slice(), events: (n = MAX_EVENTS) => events.slice(-n), sessionFile: () => file.path,
};
