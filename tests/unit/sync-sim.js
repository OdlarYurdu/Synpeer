// Birgə izləmənin simulyasiyası: iki tərəfin əsl kodu (sync.js, sync-lib.js, film-sync.js), saxta video, şəbəkə (75 ms) və
// saxta saat — dəqiqələrlə film bir neçə millisaniyəyə yoxlanılır. Electron lazım deyil.
'use strict';
const vm = require('vm'), fs = require('fs');
const { cleanTarget, cleanState, cleanAct } = require('../../main/watch-clean'); // mesajlar main-in əsl süzgəcindən keçir
const R = process.env.SYNC_ROOT || require('path').join(__dirname, '../../') ;
const src = (f) => fs.readFileSync(R + f, 'utf8');
let T = 0, seq = 0, q = [];
const at = (ms, f) => { const e = { t: T + Math.max(0, ms), n: ++seq, f }; q.push(e); return e; };
const timers = () => ({
  setTimeout: (f, ms = 0) => at(ms, f), clearTimeout: (e) => { if (e) e.dead = true; },
  setInterval: (f, ms) => { const h = {}; const go = () => { if (h.dead) return; f(); if (!h.dead) at(ms, go); }; at(ms, go); return h; },
  clearInterval: (h) => { if (h) h.dead = true; },
});
const flush = () => new Promise((r) => setImmediate(r));
async function run(ms) { const end = T + ms; for (;;) { q.sort((a, b) => a.t - b.t || a.n - b.n); if (!q.length || q[0].t > end) break; const e = q.shift(); T = e.t; if (!e.dead) { e.f(); await flush(); } } T = end; }

function mkVideo(o) { // o: {d, loadMs, seekMs}
  const L = {}; let base = 0, bt = T, paused = true, rate = 1, seeking = false, rs = 0, sk = null;
  const v = {
    get currentTime() { return Math.min(o.d, paused || seeking || rs < 3 ? base : base + (T - bt) / 1000 * rate); },
    set currentTime(x) { base = Math.max(0, Math.min(x, o.d)); bt = T; seeking = true; if (sk) sk.dead = true; at(0, () => fire('seeking')); sk = at(o.seekMs, () => { bt = T; seeking = false; }); },
    get paused() { return paused; }, get seeking() { return seeking; }, get readyState() { return rs; }, get duration() { return rs ? o.d : NaN; },
    get ended() { return v.currentTime >= o.d; }, get playbackRate() { return rate; }, set playbackRate(r) { base = v.currentTime; bt = T; rate = r; },
    volume: 1, isConnected: true, get videoWidth() { return rs ? 1920 : 0; }, buffered: { get length() { return rs >= 3 ? 1 : 0; }, start: () => 0, end: () => o.buf ?? o.d },
    play() { if (paused) { base = v.currentTime; paused = false; bt = T; at(0, () => fire('play')); } return Promise.resolve(); },
    pause() { if (!paused) { base = v.currentTime; paused = true; at(0, () => fire('pause')); } },
    getBoundingClientRect: () => ({ width: 100, height: 100 }),
    addEventListener: (e, f) => (L[e] ||= []).push(f), removeEventListener: (e, f) => { L[e] = (L[e] || []).filter((x) => x !== f); },
    setD(d) { base = 0; bt = T; o.d = d; },
    load(d) { base = 0; bt = T; paused = true; o.d = d; rs = 0; fire('emptied'); at(300, () => { rs = 4; bt = T; }); }, // həmin pleyerdə başqa film
    setBuf(x) { o.buf = x; }, // yalnız bu saniyəyə qədər yüklənib
    setRs(x) { base = v.currentTime; bt = T; rs = x; }, // bufer bitdi / doldu
  };
  const fire = (e) => (L[e] || []).forEach((f) => f());
  at(o.loadMs, () => { rs = 4; bt = T; });
  return v;
}
function side(name, off, films) {
  const cb = {}; const me = { name, slept: 0, link: null, log: [], view: null, films, muted: false, media: null };
  let key = 0;
  // Electron yeni görünüşün ilk about:blank-ını da keçid kimi bildirir
  const blank = () => cb.nav({ url: 'about:blank', user: false, inPage: false });
  const nav = (url, user = false) => {
    const pg = { url, key: 'k' + (++key), video: null, on: {}, active: false, found: false };
    me.view = pg; me.muted = true;
    at(100, () => {
      if (me.view !== pg) return;
      cb.nav({ url, user });
      if (me.redirect?.[url]) { nav(me.redirect[url]); return; } // sayt öz-özünə başqa ünvana keçirir
      const film = me.films[url.replace(/[?&]t=.*/, '')];
      if (!film) return;
      pg.video = mkVideo({ seekMs: 60, loadMs: 300, ...film });
      const ctx = { console, module: undefined, performance: { now: () => T + Number(pg.key.slice(1)) * 1000 }, navigator: { userActivation: { get isActive() { return pg.active; } } },
        document: { querySelector: () => (pg.ad ? {} : null), querySelectorAll: () => (pg.videos || [pg.video]).filter(Boolean), elementsFromPoint: () => (pg.videos || [pg.video]).filter(Boolean).reverse() }, ...timers(),
        require: () => ({ ipcRenderer: { on: (c, f) => { pg.on[c] = f; }, send: (c, x) => at(1, () => { if (me.view !== pg) return; if (c === 'sync-pong') pg.pong?.(x); if (c === 'sync-side') cb.side(cleanState(x)); if (c === 'sync-act') { me.log.push(['act', T, x]); cb.act(cleanAct(x)); } }) } }) };
      pg.timers = ctx; vm.createContext(ctx); vm.runInContext(src('film-sync.js'), ctx);
      const poll = () => { if (me.view !== pg || !pg.video) return; pg.found = pg.video.readyState > 0; cb.media({ ok: pg.found, d: pg.found ? pg.video.duration : null }); at(1000, poll); };
      at(400, poll);
    });
  };
  const watch = {
    open: async (url) => { me.log.push(['open', Math.round(T), url]); const had = !!me.view; me.view ||= { url: '' }; if (!had) at(40, () => { if (me.view) blank(); }); at(had ? 1 : 50, () => { if (me.view) nav(url); }); return had ? 'open' : 'attach'; },
    ping: async () => { const pg = me.view; if (!pg?.found) return null; return new Promise((res) => { at(1000, () => res(null)); pg.pong = (r) => res({ key: pg.key, now: r.now }); at(1, () => pg.on['sync-ping'](null, 1)); }); },
    set: async (k, x, free) => { const t = cleanTarget(x); const pg = me.view; if (pg?.key !== k) return false; if (t || free) me.muted = false; at(1, () => pg.on['sync-set'](null, t)); return true; },
    onSide: (f) => { cb.side = f; }, onAct: (f) => { cb.act = f; }, onNav: (f) => { cb.nav = f; }, onInput() {}, onClosed: (f) => { cb.closed = f; }, onBlocked() {}, onEsc() {},
  };
  const els = {}; const el = new Proxy({}, { get: (_, k) => (els[k] ||= { classList: { s: new Set(['hidden']), contains(x) { return this.s.has(x); }, add(x) { this.s.add(x); }, remove(x) { this.s.delete(x); }, toggle(x, on) { if (on) this.s.add(x); else this.s.delete(x); } }, replaceChildren() {}, volume: 1, textContent: '' }) });
  const S = { role: name === 'HOST' ? 'host' : 'guest', admitted: false, peerName: name === 'HOST' ? 'Guest' : 'Host', screenStream: null, remoteScreen: null };
  const ctx = { console, URL, Set, Map, S, el, window: { desktop: { watch, film: { nav: async (a) => { if (a === 'close' && me.view) { me.view = null; at(1, () => cb.closed()); } } } } }, fmtTime: (x) => String(Math.round(x)), document: { createElement: () => ({ setAttribute() {} }) },
    performance: { now: () => T + off + me.slept }, Date: { now: () => T }, ...timers(), render() {}, dEvent() {}, setMedia: (m) => { me.media = m; }, wake() {}, osd() {}, cmdLabel: () => '', stopShare() {},
    sys: (m) => me.log.push(['sys', Math.round(T), m]), showModal: (m) => m.classList.remove('hidden'), hideModal: (m) => m.classList.add('hidden'),
    hostOf: (u) => new URL(u).hostname, send: (m) => { const p = me.link; if (!p || !S.admitted || me.lose?.(m)) return; const m2 = JSON.parse(JSON.stringify(m)); if (!m.type.match(/ping|pong|side|info/)) me.log.push(['tx', Math.round(T), m.type, m.T ? `v${m.T.v} ${m.T.hold} play=${m.T.play} pos=${m.T.pos.toFixed(1)}` : m.url || m.a || '']); at(75, () => { if (me.link === p && !me.dead && p.S.admitted) p.x('onSyncMsg')(m2); }); } };
  vm.createContext(ctx); vm.runInContext(src('src/lib/sync-lib.js'), ctx); vm.runInContext(src('src/js/sync.js'), ctx);
  cb.media = (st) => ctx.pickVideo(st);
  me.x = (c) => vm.runInContext(c, ctx); me.S = S; me.els = els; me.el = el; me.nav = nav;
  me.st = () => { const Y = me.x('Y'), v = me.view?.video; return `${name}: on=${Y.on} T=${Y.T ? `v${Y.T.v} hold=${Y.T.hold} play=${Y.T.play} pos=${Y.T.pos.toFixed(1)}` : null} match=${Y.match} peerOut=${Y.peerOut} | video ${v ? `t=${v.currentTime.toFixed(2)} ${v.paused ? 'PAUSED' : 'playing'}` : 'none'} page=${me.view?.url} | "${me.x('syncText()')}"`; };
  me.navInPage = (url, user = true) => cb.nav({ url, user, inPage: true });
  me.skipShown = () => !els.fbSkip.classList.contains('hidden');
  me.moving = async () => { const a = me.view?.video?.currentTime; await run(2000); const b = me.view?.video?.currentTime; return b - a > 1; };
  return me;
}
module.exports = (films = {}) => { T = 0; q = []; seq = 0;
  const A = side('HOST', 5000, films), B = side('GUEST', 900000, films);
  const connect = () => { A.link = B; B.link = A; A.S.admitted = B.S.admitted = true; A.x('syncJoined()'); B.x('syncJoined()'); };
  const drop = () => { for (const x of [A, B]) { x.x('syncPeerGone()'); x.S.admitted = false; x.link = null; } };
  const show = (t) => console.log(`  [${(T / 1000).toFixed(1)}s] ${t}\n     ${A.st()}\n     ${B.st()}`);
  return { A, B, run, connect, drop, show, now: () => T };
};
