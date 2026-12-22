// Ehtiyat siqnal kanalı (signaling).
//
// PeerJS bağlantı qurmaq üçün bir serverdən (0.peerjs.com) istifadə edir: iki tərəf bir-birini orada
// tapır, sonra video/çat birbaşa P2P gedir. O server çökəndə və ya şəbəkə onu bloklayanda heç kim
// qoşula bilmir. Bu fayl PeerJS-ə "server" kimi görünən saxta WebSocket verir və hər mesajı EYNİ ANDA
// iki yoldan göndərir:
//   1) adi PeerJS serveri (köhnə versiyalarla da uyğun),
//   2) pulsuz, dünyada paylanmış Nostr relay-ləri (bir neçəsi birdən; biri düşsə, digərləri işləyir).
// Gələn mesajlar hansı yoldan birinci gəlirsə, o qəbul olunur, təkrarı atılır. Nostr-dakı mesajlar otaq
// kodundan alınan açarla şifrələnir (AES-GCM) — relay-lər məzmunu görmür.
// Kitabxana yüklənməsə (WPNostrCrypto yoxdur), hər şey əvvəlki kimi yalnız PeerJS serveri ilə işləyir.
'use strict';

(() => {
  const HOST = 'wp-signal.invalid'; // PeerJS bu "host"a qoşulmaq istəyəndə bizim sinif işə düşür
  const REAL = 'wss://0.peerjs.com:443/peerjs?key=peerjs';
  const RELAYS = [
    'wss://relay.damus.io',
    'wss://nos.lol',
    'wss://relay.primal.net',
    'wss://nostr.mom',
    'wss://relay.snort.social',
    'wss://offchain.pub',
  ];
  const KIND = 25050; // "ephemeral" hadisə: relay-lər saxlamır, yalnız onlayn abunəçilərə ötürür
  const CLAIM_MS = 2000; // ID-ni (otaq hostunu) Nostr-da kimsə tutubmu — son açılan relay-dən sonra bu qədər cavab gözlənilir
  const CLAIM_MAX_MS = 5000; // ...amma ilk relay-dən sayaraq bundan uzun yox
  const NOSTR_WAIT_MS = 5000; // heç bir relay açılmasa, yalnız PeerJS serverinə güvənilir
  const DEAD_MS = 8000; // hər iki yol bu qədər ölü qalsa — PeerJS-ə "bağlandı" deyilir
  const PEER_CHECK_MS = 3000;
  const FLUSH_MS = 120; // ICE namizədləri bir hadisədə toplanır (relay limitlərinə düşməmək üçün)

  const NativeWS = window.WebSocket;
  const C = window.WPNostrCrypto || null;
  const subtle = window.crypto && window.crypto.subtle;
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  const cfg = { real: REAL, relays: RELAYS.slice(), delay: {} }; // testlər dəyişə bilir (WPSignal._test)

  let room = '';
  const EVENT_CACHE_MAX = 2000;
  // Qəbul edilən/atılan Nostr hadisələri (diaqnostika və testlər üçün; məzmun saxlanmır)
  const rx = { ok: 0, dup: 0, old: 0, bad: 0, cache: 0 };
  const statusCbs = new Set();
  const status = { server: false, relays: 0, total: RELAYS.length };
  function setStatus(patch) {
    let changed = false;
    for (const k of Object.keys(patch)) if (status[k] !== patch[k]) { status[k] = patch[k]; changed = true; }
    if (changed) for (const cb of statusCbs) { try { cb({ ...status }); } catch {} }
  }

  const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
  const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  // Açar sırası fərqli olsa da eyni mesaj eyni sətir versin (təkrarları tanımaq üçün)
  const stable = (v) => (v === null || typeof v !== 'object') ? JSON.stringify(v)
    : Array.isArray(v) ? `[${v.map(stable).join(',')}]`
    : `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}`;
  const randId = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(16).padStart(2, '0')).join('');

  const keyCache = new Map();
  function roomKeys(r) {
    if (!keyCache.has(r)) {
      keyCache.set(r, (async () => {
        const topic = C.sha256hex(`watchparty-signal-v1|${r}`);
        const raw = await subtle.digest('SHA-256', enc.encode(`watchparty-key-v1|${r}`));
        const key = await subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
        return { topic, key };
      })());
    }
    return keyCache.get(r);
  }

  // ---------------------------------------------------------------- Nostr relay
  class Relay {
    constructor(url, owner) {
      this.url = url;
      this.owner = owner;
      this.ws = null;
      this.open = false;
      this.retry = 0;
      this.timer = null;
      this.sub = `wp${randId()}`;
      const d = cfg.delay[url]; // yalnız testlər: bu relay gec açılsın
      if (d > 0) this.timer = setTimeout(() => this.connect(), Math.min(d, 30000));
      else this.connect();
    }
    connect() {
      if (this.owner.closed) return;
      let ws;
      try { ws = new NativeWS(this.url); } catch { this.again(); return; }
      this.ws = ws;
      ws.onopen = () => {
        if (this.owner.closed) { ws.close(); return; }
        // −30 san: partnyorun kompüter saatı geridirsə, relay onun mesajlarını atmasın (aşağıdakı yoxlama ilə eyni ehtiyat)
        ws.send(JSON.stringify(['REQ', this.sub, { kinds: [KIND], '#t': [this.owner.keys.topic], since: Math.floor(Date.now() / 1000) - 30, limit: 0 }]));
      };
      ws.onmessage = (e) => {
        let m;
        try { m = JSON.parse(e.data); } catch { return; }
        if (!Array.isArray(m) || m[1] !== this.sub) return;
        if (m[0] === 'EVENT' && m[2]) this.owner.onEvent(m[2]);
        else if (m[0] === 'EOSE' && !this.open) {
          // Relay abunəliyi təsdiqlədi — yalnız indi "işləyir" sayılır (açılıb susan bağlantılar sayılmır)
          this.open = true;
          this.retry = 0;
          this.owner.relayUp(this);
        } else if (m[0] === 'CLOSED') { try { ws.close(); } catch {} }
      };
      ws.onclose = () => {
        const was = this.open;
        this.open = false;
        this.ws = null;
        if (was) this.owner.relayDown(this);
        this.again();
      };
      ws.onerror = () => {};
    }
    again() {
      if (this.owner.closed) return;
      clearTimeout(this.timer);
      const d = Math.min(30000, 1500 * 2 ** this.retry) + Math.random() * 1000;
      this.retry = Math.min(this.retry + 1, 6);
      this.timer = setTimeout(() => this.connect(), d);
    }
    send(text) { if (this.open && this.ws) { try { this.ws.send(text); } catch {} } }
    close() {
      clearTimeout(this.timer);
      this.open = false;
      if (this.ws) {
        const ws = this.ws;
        this.ws = null;
        ws.onopen = ws.onmessage = ws.onclose = null;
        try { if (ws.readyState === 1) ws.send(JSON.stringify(['CLOSE', this.sub])); ws.close(); } catch {}
      }
    }
  }

  // ---------------------------------------------------------------- PeerJS üçün saxta WebSocket
  class SignalSocket {
    constructor(url) {
      const u = new URL(url);
      this.url = url;
      this.protocol = '';
      this.extensions = '';
      this.binaryType = 'blob';
      this.bufferedAmount = 0;
      this.readyState = 0;
      this.onopen = this.onmessage = this.onclose = this.onerror = null;
      this.id = u.searchParams.get('id') || '';
      this.token = u.searchParams.get('token') || '';
      this.version = u.searchParams.get('version') || '';
      this.closed = false;
      this.opened = false; // PeerJS-ə OPEN göndərilib
      this.decided = false; // OPEN və ya ID-TAKEN artıq göndərilib
      this.real = null;
      this.realOpen = false;
      this.realRetry = 0;
      this.realTimer = null;
      this.relays = [];
      this.keys = null;
      this.me = null;
      this.nostr = !!(C && subtle && room && cfg.relays.length);
      this.nostrUp = false;
      this.claimTimer = null;
      this.claimDone = !this.nostr;
      this.seen = new Map(); // təkrarlanan mesajlar (iki yoldan gələn)
      this.events = new Map(); // eyni Nostr hadisəsi bir neçə relay-dən
      this.startedAt = Date.now();
      this.claimNonce = '';
      this.claimAt = 0;
      this.claimUntil = 0;
      this.checks = new Map(); // "bu peer varmı?" yoxlamaları
      this.outbox = [];
      this.flushTimer = null;
      this.deadSince = 0;
      this.health = null;
      setTimeout(() => this.start(), 0);
    }

    emit(type, data) {
      const fn = this[`on${type}`];
      if (typeof fn !== 'function') return;
      const ev = type === 'message' ? { data: JSON.stringify(data) } : type === 'close' ? { code: 1006, reason: '', wasClean: false } : { type };
      try { fn.call(this, ev); } catch (e) { console.warn(e); }
    }

    start() {
      if (this.closed) return;
      this.readyState = 1;
      this.emit('open');
      this.connectReal();
      if (this.nostr) {
        this.startNostr().catch((e) => { console.warn('nostr:', e); this.nostr = false; this.claimDone = true; this.maybeOpen(); });
        setTimeout(() => { if (!this.nostrUp && !this.closed) { this.claimDone = true; this.maybeOpen(); } }, NOSTR_WAIT_MS);
      }
      this.health = setInterval(() => this.checkHealth(), 2000);
    }

    // ---- 1) adi PeerJS serveri
    connectReal() {
      if (this.closed || !cfg.real) return;
      let ws;
      try { ws = new NativeWS(`${cfg.real}&id=${encodeURIComponent(this.id)}&token=${encodeURIComponent(this.token)}&version=${encodeURIComponent(this.version)}`); } catch { this.realAgain(); return; }
      this.real = ws;
      ws.onopen = () => { this.realRetry = 0; };
      ws.onmessage = (e) => {
        let m;
        try { m = JSON.parse(e.data); } catch { return; }
        this.onReal(m);
      };
      ws.onclose = () => {
        this.real = null;
        if (this.realOpen) { this.realOpen = false; this.updateStatus(); }
        this.realAgain();
      };
      ws.onerror = () => {};
    }
    realAgain() {
      if (this.closed) return;
      clearTimeout(this.realTimer);
      const d = Math.min(30000, 2000 * 2 ** this.realRetry) + Math.random() * 1000;
      this.realRetry = Math.min(this.realRetry + 1, 5);
      this.realTimer = setTimeout(() => this.connectReal(), d);
    }
    dropReal() {
      if (!this.real) return;
      const ws = this.real;
      this.real = null;
      ws.onopen = ws.onmessage = ws.onclose = null;
      try { ws.close(); } catch {}
      if (this.realOpen) { this.realOpen = false; this.updateStatus(); }
    }
    onReal(m) {
      if (!m || typeof m.type !== 'string') return;
      switch (m.type) {
        case 'OPEN':
          this.realOpen = true;
          this.updateStatus();
          this.maybeOpen();
          break;
        case 'ID-TAKEN':
          if (!this.decided) this.taken();
          else { this.dropReal(); this.realAgain(); } // yenidən qoşulma yarışı — sonra yenə cəhd
          break;
        case 'ERROR':
        case 'INVALID-KEY':
          if (!this.decided && !this.nostr) { this.decided = true; this.emit('message', m); }
          else { this.dropReal(); this.realAgain(); }
          break;
        case 'EXPIRE':
          if (typeof m.src === 'string') this.checkPeer(m.src, true);
          break;
        case 'HEARTBEAT':
          break;
        default:
          this.deliver(m);
      }
    }

    // ---- 2) Nostr relay-ləri
    async startNostr() {
      this.keys = await roomKeys(room);
      this.me = C.keygen();
      if (this.closed) return;
      this.relays = cfg.relays.map((url) => new Relay(url, this));
    }
    relayUp() {
      const first = !this.nostrUp;
      this.nostrUp = true;
      this.updateStatus();
      if (this.decided || this.claimDone) return;
      // Bu ID-ni (məs. otaq hostunu) kimsə tutubmu? Cavab gəlməsə — bizimdir.
      // Cavab yalnız bu sorğunun nömrəsi (n) ilə qəbul olunur: bəzi relay-lər köhnə hadisələri
      // saxlayıb təkrar göndərir, çıxmış peer-in köhnə "buradayam"ı bizi aldatmasın.
      if (first) { this.claimNonce = randId(); this.claimAt = Date.now(); }
      // Sorğu hər yeni açılan relay-də təkrarlanır: partnyor bizim ilk relay-imizə qoşula bilməmiş ola bilər
      // (məs. relay 503 qaytarır) — yoxsa hər ikimiz "host" olub bir-birimizi tapmırıq.
      this.post({ k: 'probe', id: this.id, tok: this.token, n: this.claimNonce });
      const until = Math.min(this.claimAt + CLAIM_MAX_MS, Date.now() + CLAIM_MS);
      if (until > this.claimUntil) {
        this.claimUntil = until;
        clearTimeout(this.claimTimer);
        this.claimTimer = setTimeout(() => { this.claimDone = true; this.maybeOpen(); }, until - Date.now());
      }
    }
    relayDown() {
      this.nostrUp = this.relays.some((r) => r.open);
      this.updateStatus();
    }
    async onEvent(ev) {
      if (!ev || typeof ev.id !== 'string' || ev.id.length > 128 || ev.kind !== KIND || typeof ev.content !== 'string' || ev.content.length > 65536 || !this.keys) { rx.bad++; return; }
      if (this.me && ev.pubkey === this.me.pk) return; // öz hadisəmiz relay-dən geri gəldi
      if (this.events.has(ev.id)) { rx.dup++; return; }
      const now = Date.now();
      this.events.set(ev.id, now);
      if (this.events.size > 500) for (const [k, t] of this.events) if (now - t > 120000) this.events.delete(k);
      // Relay spam göndərsə belə yaddaş məhduddur: ən köhnələr silinir
      if (this.events.size > EVENT_CACHE_MAX) for (const k of this.events.keys()) { this.events.delete(k); if (this.events.size <= EVENT_CACHE_MAX) break; }
      rx.cache = this.events.size;
      // Köhnə/təkrar hadisələr atılır (saat fərqi üçün 30 san ehtiyat)
      if (!Number.isFinite(ev.created_at) || ev.created_at > now / 1000 + 120 || ev.created_at < this.startedAt / 1000 - 30) { rx.old++; return; }
      let items;
      try {
        const [iv, ct] = ev.content.split('.');
        const plain = await subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, this.keys.key, unb64(ct));
        items = JSON.parse(dec.decode(plain));
      } catch { rx.bad++; return; } // başqa otaq / saxtalaşdırılmış
      if (!Array.isArray(items) || this.closed) { rx.bad++; return; }
      rx.ok++;
      for (const it of items.slice(0, 64)) this.onItem(it, ev.created_at);
    }
    onItem(it, at) {
      if (!it || typeof it !== 'object' || typeof it.k !== 'string') return;
      const str = (x) => typeof x === 'string' && x.length > 0 && x.length < 200;
      if (it.k === 'probe' && str(it.id) && str(it.tok)) {
        if (it.id !== this.id || it.tok === this.token) return;
        if (this.opened) this.post({ k: 'here', id: this.id, tok: this.token, re: str(it.n) ? it.n : '' });
        else if (!this.decided && this.claimAt && at >= this.claimAt / 1000 - 3) {
          // Eyni anda ikimiz də bu ID-ni istəyirik: kiçik token qalib gəlir; o bizim sorğunu görməyibsə, təkrarla
          if (it.tok < this.token) this.taken();
          else this.post({ k: 'probe', id: this.id, tok: this.token, n: this.claimNonce });
        }
      } else if (it.k === 'here' && str(it.id) && str(it.tok) && str(it.re)) {
        if (it.id === this.id && it.re === this.claimNonce && it.tok !== this.token && !this.decided) this.taken();
        const c = this.checks.get(it.id);
        if (c && c.n === it.re) c.ok = true;
      } else if (it.k === 'who' && it.id === this.id && this.opened) {
        this.post({ k: 'here', id: this.id, tok: this.token, re: str(it.n) ? it.n : '' });
      } else if (it.k === 'm' && it.dst === this.id && str(it.src) && it.m && typeof it.m.type === 'string') {
        this.deliver({ type: it.m.type, src: it.src, payload: it.m.payload });
      }
    }
    post(item) {
      if (!this.nostr || !this.keys || this.closed) return;
      this.outbox.push(item);
      if (!this.flushTimer) this.flushTimer = setTimeout(() => { this.flushTimer = null; this.flush().catch(() => {}); }, FLUSH_MS);
    }
    async flush() {
      if (this.closed || !this.outbox.length || !this.me) return;
      const items = this.outbox.splice(0, this.outbox.length);
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, this.keys.key, enc.encode(JSON.stringify(items))));
      const content = `${b64(iv)}.${b64(ct)}`;
      const created_at = Math.floor(Date.now() / 1000);
      const tags = [['t', this.keys.topic]];
      const id = C.sha256hex(JSON.stringify([0, this.me.pk, created_at, KIND, tags, content]));
      const ev = { id, pubkey: this.me.pk, created_at, kind: KIND, tags, content, sig: C.sign(id, this.me.sk) };
      const text = JSON.stringify(['EVENT', ev]);
      for (const r of this.relays) r.send(text);
    }

    // ---- ümumi məntiq
    maybeOpen() {
      if (this.decided || this.closed) return;
      if (!this.claimDone || !(this.realOpen || this.nostrUp)) return;
      this.decided = true;
      this.opened = true;
      this.emit('message', { type: 'OPEN' });
    }
    taken() {
      if (this.decided || this.closed) return;
      this.decided = true;
      clearTimeout(this.claimTimer);
      this.emit('message', { type: 'ID-TAKEN', payload: { msg: 'ID is taken' } });
    }
    deliver(m) {
      const now = Date.now();
      const key = `${m.type}|${m.src}|${stable(m.payload)}`;
      if (this.seen.has(key)) return;
      this.seen.set(key, now);
      if (this.seen.size > 400) for (const [k, t] of this.seen) if (now - t > 300000) this.seen.delete(k);
      this.emit('message', m);
    }
    // Peer heç bir yolda yoxdursa PeerJS-ə EXPIRE ("peer-unavailable") verilir. PeerJS serveri EXPIRE
    // desə də, peer Nostr-da ola bilər — əvvəlcə orada soruşuruq (yalnız bu sualın cavabı sayılır).
    checkPeer(dst, fromServer) {
      if (this.checks.has(dst)) return;
      if (!this.nostrUp) { if (fromServer) this.deliverExpire(dst); return; }
      const c = { n: randId(), ok: false, timer: 0 };
      this.post({ k: 'who', id: dst, n: c.n });
      c.timer = setTimeout(() => {
        this.checks.delete(dst);
        if (!c.ok) this.deliverExpire(dst);
      }, PEER_CHECK_MS);
      this.checks.set(dst, c);
    }
    deliverExpire(dst) {
      if (!this.closed) this.emit('message', { type: 'EXPIRE', src: dst });
    }
    checkHealth() {
      if (this.closed || !this.opened) return; // açılmamışdan əvvəl tətbiqin öz gözləmə vaxtı işləyir
      if (this.realOpen || this.nostrUp) { this.deadSince = 0; return; }
      if (!this.deadSince) this.deadSince = Date.now();
      else if (Date.now() - this.deadSince > DEAD_MS) this.fail();
    }
    updateStatus() {
      if (!this.closed) setStatus({ server: this.realOpen, relays: this.relays.filter((r) => r.open).length });
    }
    fail() {
      if (this.closed) return;
      this.shutdown();
      this.emit('close');
    }

    // ---- PeerJS-in istifadə etdiyi WebSocket API-si
    send(text) {
      if (this.closed || this.readyState !== 1) return;
      let m;
      try { m = JSON.parse(text); } catch { return; }
      if (this.real && this.real.readyState === 1) { try { this.real.send(text); } catch {} }
      if (!m || m.type === 'HEARTBEAT' || typeof m.dst !== 'string') return;
      this.post({ k: 'm', src: this.id, dst: m.dst, m: { type: m.type, payload: m.payload } });
      // Server yoxdursa, "host varmı?" sualına Nostr cavab versin (yoxsa qoşulma sonsuz gözləyər)
      if (m.type === 'OFFER' && !this.realOpen) this.checkPeer(m.dst, false);
    }
    close() {
      if (!this.closed) this.shutdown();
    }
    shutdown() {
      this.closed = true;
      this.readyState = 3;
      clearTimeout(this.realTimer);
      clearTimeout(this.claimTimer);
      clearTimeout(this.flushTimer);
      clearInterval(this.health);
      for (const c of this.checks.values()) clearTimeout(c.timer);
      this.checks.clear();
      this.dropReal();
      for (const r of this.relays) r.close();
      this.relays = [];
      setStatus({ server: false, relays: 0 });
    }
  }

  // Yalnız bizim saxta host-a gedən qoşulmalar dəyişdirilir; qalan hər şey adi WebSocket-dir
  function PatchedWS(url, protocols) {
    try {
      if (new URL(String(url), location.href).hostname === HOST) return new SignalSocket(String(url));
    } catch {}
    return protocols === undefined ? new NativeWS(url) : new NativeWS(url, protocols);
  }
  PatchedWS.prototype = NativeWS.prototype;
  for (const k of ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED']) PatchedWS[k] = NativeWS[k];
  window.WebSocket = PatchedWS;

  window.WPSignal = Object.freeze({
    peerOptions: () => ({ host: HOST, port: 443, secure: true, path: '/', key: 'peerjs' }),
    setRoom: (r) => { room = typeof r === 'string' ? r : ''; },
    status: () => ({ ...status, nostr: !!(C && subtle) }),
    counters: () => ({ ...rx }),
    onStatus: (cb) => { statusCbs.add(cb); return () => statusCbs.delete(cb); },
    // Yalnız avtomatik testlər üçün: serveri "söndürmək" və ya relay siyahısını dəyişmək
    _test: (o) => { if (o && 'real' in o) cfg.real = o.real; if (o && Array.isArray(o.relays)) cfg.relays = o.relays.slice(); if (o && o.delay && typeof o.delay === 'object') cfg.delay = { ...o.delay }; },
  });
})();
