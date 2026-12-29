// Synpeer — PeerJS: host/qonaq rolu, serverə qoşulma, yenidən cəhd (backoff)
'use strict';

// =====================================================================
// PeerJS: host / guest + bərpa
// =====================================================================
function backoff() {
  const d = Math.min(15000, 1000 * 2 ** S.retryN);
  S.retryN = Math.min(S.retryN + 1, 10);
  return d + Math.random() * 500;
}

// Bu açılışdakı bütün bağlantıların bir sertifikatı: partnyor zəngin çatdakı adamdan gəldiyini barmaq izindən bilir
let dtlsCert = null; // null — hələ hazır deyil, false — alınmadı
const certReady = Promise.resolve(window.RTCPeerConnection?.generateCertificate?.({ name: 'ECDSA', namedCurve: 'P-256', expires: 300 * 864e5 }))
  .then((c) => { dtlsCert = c || false; }).catch((e) => { dtlsCert = false; console.warn('sertifikat', e); });

function newPeer(id) {
  // signal.js: PeerJS serveri + ehtiyat Nostr relay-ləri birlikdə (biri çöksə, digəri işləyir)
  const opts = { debug: 0, ...(window.WPSignal ? window.WPSignal.peerOptions() : {}) };
  window.WPSignal?.setRoom(S.room);
  // Qonaq da öz ID-sini özü seçir (ehtiyat kanalda serverdən ID almaq mümkün deyil)
  const createdAt = Date.now();
  const p = new Peer(id || `${ID_PREFIX}${S.room}-g${Math.random().toString(36).slice(2, 10).replace(/[^a-z0-9]/g, '') || 'x'}`, opts);
  p._opened = false;
  p._oneCert = !!dtlsCert;
  if (dtlsCert) p.options.config = { ...p.options.config, certificates: [dtlsCert] };
  // Zəif Wi-Fi / IPv6 problemində WebSocket nə açılır, nə xəta verir — "ilişib qalmasın"
  p._openTimer = setTimeout(() => {
    if (p !== S.peer || p._opened || p.destroyed || S.leaving) return;
    console.warn('peer open timeout');
    dEvent('signal-timeout');
    setStatus('Server cavab vermir, yenidən cəhd…', 'warn');
    teardownPeer();
    scheduleRetry(backoff());
  }, PEER_OPEN_TIMEOUT);
  p.on('open', () => { clearTimeout(p._openTimer); dEvent('signal-open', { ms: Date.now() - createdAt, host: !!id }); });
  p.on('close', () => clearTimeout(p._openTimer));
  p.on('call', (c) => p === S.peer && onIncomingCall(c));
  p.on('disconnected', () => {
    if (p !== S.peer || p.destroyed || S.leaving) return;
    dEvent('signal-disconnected', { p2p: !!S.conn?.open });
    if (S.conn?.open) {
      // Film davam edir — yalnız signaling serverə yenidən qoşuluruq (geri çəkilmə ilə)
      clearTimeout(S.reconnectTimer);
      S.reconnectTimer = setTimeout(() => {
        if (p === S.peer && !p.destroyed && p.disconnected) { try { p.reconnect(); } catch (e) { console.warn(e); } }
      }, backoff());
    } else {
      setStatus('Serverə qoşulmaq olmur, yenidən cəhd…', 'warn');
      scheduleRetry(backoff());
    }
  });
  return p;
}

function startPeer() {
  if (S.leaving || S.conn?.open) return;
  if (dtlsCert === null) { certReady.then(startPeer); return; }
  clearTimeout(S.retryTimer);
  clearTimeout(S.reconnectTimer);
  teardownPeer();
  S.role = null;
  setStatus('Serverə qoşulur…', 'warn');

  const p = newPeer(ID_PREFIX + S.room);
  S.peer = p;
  p.on('open', () => {
    if (p !== S.peer) return;
    p._opened = true;
    S.retryN = 0;
    S.fullTries = 0; // otaq indi mənimdir: "Otaq doludur" yazısı kodu gizlətməsin
    S.role = 'host';
    if (!S.conn) setStatus('Partnyor gözlənilir', 'warn');
    render();
  });
  p.on('connection', (c) => p === S.peer && onIncomingConn(c));
  p.on('error', (err) => {
    if (p !== S.peer) return;
    if (err.type === 'unavailable-id') {
      // Yalnız ilk qeydiyyatda "otaqda host var" deməkdir; reconnect zamanı isə yarışdır — 'disconnected' təkrar edəcək
      if (!p._opened) becomeGuest();
      return;
    }
    onPeerError(err);
  });
}

function becomeGuest() {
  teardownPeer();
  S.role = 'guest';
  setStatus('Otağa qoşulur…', 'warn');
  const p = newPeer();
  S.peer = p;
  p.on('open', () => {
    if (p !== S.peer || S.conn) return;
    p._opened = true;
    S.retryN = 0;
    setupConn(p.connect(ID_PREFIX + S.room, { reliable: true }));
  });
  p.on('connection', (c) => c.close()); // qonaq gələn data bağlantısı qəbul etmir
  p.on('error', (err) => {
    if (p !== S.peer) return;
    if (err.type === 'peer-unavailable') {
      if (!S.conn?.open) scheduleRetry(800 + Math.random() * 1500); // host yoxdur → host ol
      return;
    }
    onPeerError(err);
  });
}

function onPeerError(err) {
  console.warn('peer error:', err.type, err.message);
  dEvent('signal-error', err.type);
  if (err.type === 'browser-incompatible') return setStatus('Bu brauzer WebRTC dəstəkləmir', 'err');
  if (S.conn?.open) return; // P2P işləyir — toxunmuruq
  setStatus('Serverə qoşulmaq olmur, yenidən cəhd…', 'warn');
  scheduleRetry(backoff());
}

function scheduleRetry(ms) {
  if (S.leaving) return;
  clearTimeout(S.retryTimer);
  S.retryAt = Date.now() + ms;
  S.retryTimer = setTimeout(() => { S.retryAt = 0; startPeer(); }, ms);
  showRetryCountdown();
}

// Status-a klik etdikdə və ya şəbəkə dəyişəndə (Wi-Fi zolağı, 5G/2.4G) gözləmədən yenidən cəhd
function retryNow() {
  if (S.leaving || !S.inRoom) return;
  if (S.conn?.open) {
    if (S.peer?.disconnected && !S.peer.destroyed) { try { S.peer.reconnect(); } catch {} }
    return;
  }
  S.retryN = 0;
  scheduleRetry(150);
}
window.addEventListener('online', () => { diag('şəbəkə: online → yenidən qoşulma'); retryNow(); });
// Brauzer "şəbəkə dəyişdi" siqnalını internet sürətinin təxmini dəyişəndə də göndərir (YouTube oynayanda
// hər dəqiqə). Sağlam bağlantını qırıb yenidən qurmuruq — yalnız bağlantı artıq düşübsə dərhal cəhd edirik.
// Asılı qalan bağlantını (5 GHz Wi-Fi) onsuz da 10 san-lik nəzarətçi tutur.
navigator.connection?.addEventListener?.('change', () => {
  if (S.peer && S.peer.open && !S.peer.disconnected && !S.peer.destroyed) return;
  diag('şəbəkə dəyişdi → yenidən qoşulma');
  retryNow();
});

function showRetryCountdown() {
  const left = Math.ceil((S.retryAt - Date.now()) / 1000);
  const waiting = S.retryAt && left >= 2 && !S.conn?.open;
  el.statusText.textContent = waiting ? `${S.statusBase} · ${left} san` : S.statusBase;
  el.status.classList.toggle('retry', !!waiting);
  el.status.title = waiting ? 'İndi yenidən yoxla' : S.sigTitle;
}
setInterval(() => { if (S.retryAt) showRetryCountdown(); }, 1000);

function teardownPeer() {
  closeConn();
  const p = S.peer;
  S.peer = null;
  if (p) p.destroy();
}
