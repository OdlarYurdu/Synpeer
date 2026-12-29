// Kino brauzeri üçün reklam bloklayıcı.
// uBlock Origin + EasyList/EasyPrivacy filtrləri, Ghostery adblocker mühərriki ilə (MPL-2.0).
// Yalnız Kino sessiyasına qoşulur; tətbiqin öz pəncərəsinə toxunmur.
'use strict';

const { app, net } = require('electron');
const fs = require('fs/promises');
const path = require('path');
const { ElectronBlocker, adsAndTrackingLists } = require('@ghostery/adblocker-electron');
const diag = require('./diag');

// uBO siyahılarında "!#if env_firefox ... !#else ... !#endif" blokları var. Bunlar emal olunmasa,
// HƏR İKİ budaq (Firefox/Safari üçün olanlar da) Chromium-da işə düşür və saytları gözlənilmədən
// poza bilir. Ona görə mühit Chromium kimi elan olunur (uBO-nun Chromium-dakı davranışı kimi).
const ENV = new Map([ // Ghostery-nin Env sinfi sadəcə Map-dır
  ['env_chromium', true], ['env_firefox', false], ['env_safari', false], ['env_edge', false],
  ['env_mobile', false], ['env_mv3', false], ['ext_ublock', true], ['ext_devbuild', false],
  ['cap_html_filtering', false], ['cap_user_stylesheet', true], ['cap_ipaddress', false],
  ['adguard', false], ['adguard_ext_chromium', false],
]);

const MAX_AGE_MS = 24 * 3600 * 1000; // siyahılar gündə bir dəfə yenilənir
const FETCH_TIMEOUT_MS = 20000;

let filmSession = null;
let blocker = null; // aktiv mühərrik
let enabled = true;
let blockedCount = 0;
let onChange = () => {};
let readyResolve;
const ready = new Promise((r) => { readyResolve = r; });

const cacheFile = () => path.join(app.getPath('userData'), 'adblock-engine-v2.bin'); // v2: preprosessorlarla
const prefsFile = () => path.join(app.getPath('userData'), 'adblock.json');

// Electron-un şəbəkəsi ilə (sistem proksisi də işləyir); 200 olmayan cavab xəta sayılır
async function fetchText(url) {
  const res = await net.fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
  const text = await res.text();
  return { text: () => text };
}

// Skriptlet (uBO scriptlets) inyeksiyası — Ghostery-nin iki xətası düzəldilir:
//  1) Hər skriptlet ayrıca, qlobal skript kimi icra olunurdu. İçindəki köməkçi funksiyalar (proxyApplyFn,
//     safeSelf) qlobal olur və növbəti skriptlet əvvəlkinin funksiyasını əvəz edir — nəticədə
//     Function.prototype.toString sonsuz rekursiyaya düşür ("Maximum call stack size exceeded"). YouTube-un
//     robot yoxlaması funksiyaların mətnini oxuyur, xəta alır və video ilk dəqiqədə dayanır.
//     uBO-da olduğu kimi, hər skriptlet öz funksiya sahəsində (IIFE) icra olunur.
//  2) Hər çərçivənin (iframe-lər daxil) sorğusu event.sender.executeJavaScript ilə ƏSAS səhifədə icra olunurdu.
//     İndi skript məhz sorğu göndərən çərçivədə, bir sənəddə bir dəfə; CSS yalnız əsas səhifəyə.
const isolate = (code) => `(function () {\n${code}\n})();`;
const injected = new Set();
function frameTarget(event, url, firstRun) {
  const frame = event.senderFrame;
  if (!frame) return null;
  const key = `${event.processId}:${event.frameId}:${url}`;
  if (firstRun) {
    if (injected.has(key)) return null; // eyni sənəd ikinci dəfə soruşur — təkrar inyeksiya yox
    injected.add(key);
    if (injected.size > 500) injected.delete(injected.values().next().value);
  }
  const isMain = !frame.parent;
  const target = {
    isMain,
    count: 0,
    frameId: event.frameId,
    processId: event.processId,
    sender: {
      insertCSS: (css, opts) => { if (isMain) event.sender.insertCSS(css, opts).catch(() => {}); },
      executeJavaScript: (code, gesture) => { target.count++; return frame.executeJavaScript(isolate(code), gesture).catch(() => {}); },
    },
  };
  return target;
}

// Bloklanan sorğuları saymaq üçün onBeforeRequest-i bükürük; skriptletlər düzgün çərçivəyə gedir
function wrap(engine) {
  const orig = engine.onBeforeRequest;
  engine.onBeforeRequest = (details, cb) => orig(details, (result) => {
    if (result && (result.cancel || result.redirectURL)) { blockedCount += 1; onChange(); }
    cb(result);
  });
  const inject = engine.onInjectCosmeticFilters;
  engine.onInjectCosmeticFilters = async (event, url, msg) => {
    const target = frameTarget(event, url, msg === undefined);
    if (!target) return;
    await inject(target, url, msg);
    if (target.isMain && msg === undefined && target.count) diag.log('K', 'adblock skriptlet:', diag.hostOf(url), target.count);
  };
  return engine;
}

// Electron webRequest bir dinləyici saxlayır — eyni anda yalnız bir mühərrik qoşulu ola bilər
function apply() {
  if (!blocker || !filmSession) return;
  const on = blocker.isBlockingEnabled(filmSession);
  if (enabled && !on) blocker.enableBlockingInSession(filmSession);
  else if (!enabled && on) blocker.disableBlockingInSession(filmSession);
}

function activate(engine) {
  if (blocker && filmSession && blocker.isBlockingEnabled(filmSession)) blocker.disableBlockingInSession(filmSession);
  blocker = wrap(engine);
  apply();
  diag.log('M', 'adblock: mühərrik hazırdır', enabled ? '(açıq)' : '(bağlı)');
  readyResolve();
  onChange();
}

async function loadCached() {
  try {
    const [buf, st] = await Promise.all([fs.readFile(cacheFile()), fs.stat(cacheFile())]);
    const engine = ElectronBlocker.deserialize(new Uint8Array(buf));
    engine.updateEnv(ENV);
    return { engine, fresh: Date.now() - st.mtimeMs < MAX_AGE_MS };
  } catch {
    return null; // yoxdur, köhnə versiyadır və ya pozulub — yenidən yüklənəcək
  }
}

async function refresh() {
  const engine = await ElectronBlocker.fromLists(fetchText, adsAndTrackingLists, { loadCosmeticFilters: true, loadNetworkFilters: true, loadPreprocessors: true });
  engine.updateEnv(ENV);
  try { // keşə yazılmasa da yüklənmiş mühərrik işləsin
    const tmp = `${cacheFile()}.tmp`;
    await fs.writeFile(tmp, engine.serialize());
    await fs.rename(tmp, cacheFile());
  } catch (e) { console.warn('adblock: keş yazılmadı', e?.message || e); }
  return engine;
}

// Alınmasa (məs. ilk açılış offline) alınana qədər təkrar cəhd; növbəti cəhd yalnız əvvəlki bitəndən sonra qurulur
const RETRY_MS = [30e3, 60e3, 2 * 60e3, 5 * 60e3, 10 * 60e3];
let failures = 0;
async function update() {
  try {
    activate(await refresh());
  } catch (e) {
    console.warn('adblock: filtr siyahıları yüklənmədi', e?.message || e);
    setTimeout(update, RETRY_MS[Math.min(failures++, RETRY_MS.length - 1)]).unref?.();
  }
}

async function init(session, changed) {
  filmSession = session;
  if (changed) onChange = changed;
  try { enabled = JSON.parse(await fs.readFile(prefsFile(), 'utf8')).enabled !== false; } catch {}
  const cached = await loadCached();
  if (cached) activate(cached.engine);
  if (!cached || !cached.fresh) {
    await update();
    readyResolve(); // offline: hələlik bloklayıcısız davam
  }
}

function setEnabled(on) {
  enabled = !!on;
  diag.log('M', 'adblock:', enabled ? 'açıldı' : 'söndürüldü');
  apply();
  fs.writeFile(prefsFile(), JSON.stringify({ enabled })).catch(() => {});
  onChange();
}

// Hər yeni səhifədə sayğac sıfırlanır (uBO nişanı kimi)
function resetCount() { blockedCount = 0; onChange(); }

const state = () => ({ enabled, ready: !!blocker, blocked: blockedCount });

// İlk açılışda siyahılar hələ yüklənirsə, Kino bir az gözləsin ki, ilk səhifə də bloklansın
const whenReady = (ms) => Promise.race([ready, new Promise((r) => setTimeout(r, ms))]);

module.exports = { init, setEnabled, resetCount, state, whenReady, _frameTarget: frameTarget, _isolate: isolate };
