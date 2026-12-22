// Synpeer — Data bağlantısı: hello/welcome, təsdiq (admission), mesaj protokolu, heartbeat
'use strict';

// =====================================================================
// Data bağlantısı
// =====================================================================
function onIncomingConn(conn) {
  if (S.conn) {
    const stale = !S.conn.open && Date.now() - S.connStartedAt > 20000;
    if (!stale) {
      conn.on('open', () => { conn.send({ type: 'full' }); setTimeout(() => conn.close(), 800); });
      return;
    }
    closeConn();
  }
  setupConn(conn);
}

function setupConn(conn) {
  S.conn = conn;
  S.connStartedAt = Date.now();
  S.admitted = S.helloSeen = S.pendingAdmit = false;
  clearTimeout(S.connectTimer);
  S.connectTimer = setTimeout(() => {
    if (S.conn !== conn || conn.open) return;
    if (S.role === 'guest') {
      if (S.failMsgs++ < 2) sys('Otağa qoşulmaq alınmadı, yenidən cəhd edilir…', 'warn');
      scheduleRetry(backoff());
    } else {
      closeConn();
    }
  }, 12000);

  // Sadə rate limit: saniyədə 40 mesajdan çoxu atılır
  let win = 0, count = 0;
  conn.on('open', () => {
    if (S.conn !== conn) return;
    clearTimeout(S.connectTimer);
    S.lastSeen = Date.now();
    dEvent('conn-open', { role: S.role, ms: Date.now() - S.connStartedAt });
    startHeartbeat(conn);
    if (S.role === 'guest') {
      send({ type: 'hello', name: S.name, av: myAv, video: S.camOn, mic: micLive(), token: getToken() });
      setStatus('Otaq sahibinin təsdiqi gözlənilir…', 'warn');
    } else {
      setStatus('Biri qoşulur…', 'warn');
    }
    render();
  });
  conn.on('data', (d) => {
    if (S.conn !== conn) return;
    const now = Date.now();
    S.lastSeen = now;
    if (now - win > 1000) { win = now; count = 0; }
    if (++count > 40) return;
    onData(d);
  });
  conn.on('close', () => onConnClosed(conn));
  conn.on('error', (e) => console.warn('conn error:', e));
}

// Ölü bağlantını tez aşkarla (Wi-Fi düşdü, proqram çökdü): 15 san səs yoxdursa bağla
function startHeartbeat(conn) {
  clearInterval(S.hbTimer);
  S.hbTimer = setInterval(() => {
    if (S.conn !== conn) return clearInterval(S.hbTimer);
    if (Date.now() - S.lastSeen > 15000) {
      console.warn('partner cavab vermir — bağlantı bağlanır');
      onConnClosed(conn);
      conn.close();
      return;
    }
    send({ type: 'ping' });
  }, 5000);
}

function onConnClosed(conn) {
  if (S.conn !== conn) return;
  const wasAdmitted = S.admitted;
  dEvent('peer-left', { admitted: wasAdmitted, sec: S.peerJoinedAt ? Math.round((Date.now() - S.peerJoinedAt) / 1000) : null });
  if (wasAdmitted) S.peerLeftAt = Date.now();
  closeConn();
  if (S.leaving) return;
  if (wasAdmitted) { sys(`${S.peerName} otaqdan çıxdı.`); Sound.play('leave'); }
  if (S.role === 'guest') {
    setStatus('Bağlantı kəsildi, yenidən qoşulur…', 'warn');
    scheduleRetry(800 + Math.random() * 1500);
  } else {
    setStatus('Partner gözlənilir', 'warn');
  }
}

function closeConn() {
  syncPeerGone();
  diagPeerGone(); // razılıq və gözləyən sorğular bu partnyora aid idi
  clearTimeout(S.connectTimer);
  clearInterval(S.hbTimer);
  const c = S.conn;
  const calls = [S.camCall, S.screenIn, S.screenOut];
  S.conn = S.camCall = S.screenIn = S.screenOut = null; // handler-lər təkrar zəng etməsin
  for (const call of calls) if (call) call.close();
  S.remoteCam = S.remoteScreen = null;
  S.remoteVideoOn = false;
  S.remoteMicOn = true;
  S.admitted = S.helloSeen = false;
  if (S.pendingAdmit) { S.pendingAdmit = false; hideModal(el.admit); }
  Meters.setRemote(null);
  if (c) c.close();
  render();
}

function send(msg) {
  if (!S.conn?.open) return;
  S.conn.send(msg);
  if (msg?.type) DM.msgOut[msg.type] = (DM.msgOut[msg.type] || 0) + 1;
}
const micLive = () => S.micOn && S.hasMicDevice;

function onData(d) {
  if (!d || typeof d !== 'object' || typeof d.type !== 'string') return;
  if (/^[\w-]{1,20}$/.test(d.type) && (Object.hasOwn(DM.msgIn, d.type) || Object.keys(DM.msgIn).length < 60)) DM.msgIn[d.type] = (DM.msgIn[d.type] || 0) + 1;
  switch (d.type) {
    case 'ping':
      return;

    case 'hello': // host ← qonaq
      if (S.role !== 'host' || S.helloSeen) return;
      S.helloSeen = true;
      S.peerName = cleanName(d.name);
      S.peerAv = cleanAv(d.av);
      S.remoteVideoOn = !!d.video;
      S.remoteMicOn = d.mic !== false;
      updatePeerLabels();
      if (typeof d.token === 'string' && d.token && d.token === getToken()) admit();
      else askAdmit();
      return;

    case 'welcome': // qonaq ← host
      if (S.role !== 'guest' || S.admitted) return;
      S.admitted = true;
      S.fullTries = 0;
      S.failMsgs = 0;
      S.peerName = cleanName(d.name);
      S.peerAv = cleanAv(d.av);
      S.remoteVideoOn = !!d.video;
      S.remoteMicOn = d.mic !== false;
      if (typeof d.token === 'string' && /^[a-f0-9]{32}$/.test(d.token)) { if (d.token !== getToken()) syncNewPeer(); setToken(d.token); }
      updatePeerLabels();
      onPartnerJoined();
      send({ type: 'ready' });
      callCam();
      // Qonaq paylaşırdısa, yenidən qoşulandan sonra davam etsin. Fasilə: qopma vaxtı hər ikisi paylaşmağa başlayıbsa,
      // host-un 'screen-start'-ı bu müddətdə çatır və qonaq güzəştə gedir — eyni anda çağırsalar, ikisi də dayanardı
      const link = S.conn;
      setTimeout(() => { if (S.conn === link && S.screenStream && !S.screenOut && !S.screenIn) callScreen(); }, 1500);
      return;

    case 'av': // partnyor avatarını dəyişdi
      if (!S.admitted) return;
      S.peerAv = cleanAv(d.av);
      paintPeer();
      addRecent(S.room, S.peerName);
      return;

    case 'ready': // host ← qonaq (welcome emal olunub, ekran zəngini qəbul etməyə hazırdır)
      if (S.role === 'host' && S.admitted && S.screenStream) callScreen();
      return;

    case 'denied':
      if (S.role !== 'guest') return;
      S.denied = true;
      S.leaving = true;
      clearTimeout(S.retryTimer);
      teardownPeer();
      setStatus('Qoşulma rədd edildi', 'err');
      sys('Otaq sahibi qoşulmanı rədd etdi.', 'warn');
      render();
      return;

    case 'full':
      if (S.role !== 'guest') return;
      closeConn();
      if (++S.fullTries > 6) {
        S.leaving = true;
        teardownPeer();
        setStatus('Otaq doludur', 'err');
        sys('Bu otaqda artıq 2 nəfər var. Çıx və başqa kod seç.', 'warn');
      } else {
        setStatus('Otaq doludur, yenidən yoxlanılır…', 'warn');
        scheduleRetry(5000);
      }
      return;
  }

  if (!S.admitted) return; // aşağıdakılar yalnız təsdiqlənmiş partnyordan
  if (d.type.startsWith('diag-')) return onDiagMsg(d);
  if (d.type.startsWith('sy-')) return onSyncMsg(d);
  switch (d.type) {
    case 'chat':
      if (typeof d.text !== 'string') return;
      onChat(d.text.slice(0, 2000), d.id);
      break;
    case 'read':
      if (typeof d.id === 'string') onRead(d.id);
      break;
    case 'typing':
      onTyping();
      break;
    case 'fx':
      if (typeof d.k === 'string') onPeerFx(d.k);
      break;
    case 'nudge':
      onNudge();
      break;
    case 'heart':
      if (!limited(heartInTimes, 6, 2000)) onHeart();
      break;
    case 'media':
      S.remoteVideoOn = !!d.video;
      S.remoteMicOn = d.mic !== false;
      render();
      break;
    case 'react': {
      const i = Number.isInteger(d.i) ? d.i : -1;
      if (i >= 0 && i < REACTIONS.length) showReaction(REACTIONS[i], S.peerName);
      break;
    }
    case 'fm': // paylaşan tərəfdən pleyer vəziyyəti
      if (!S.remoteScreen) return;
      setMedia({ ok: !!d.ok, t: Number(d.t), d: Number(d.d), paused: !!d.p });
      break;
    case 'heal': // paylaşan tərəfdə (birgə izləyəndə — partnyorda) video avtomatik bərpa olunur
      if (!(S.remoteScreen || syncOn()) || !['reload', 'ok', 'fail'].includes(d.p)) return;
      sys(d.p === 'reload' ? `🔄 Video ilişdi (${S.peerName} tərəfdə) — avtomatik yenilənir…`
        : d.p === 'ok' ? '✅ Video bərpa olundu' : `⚠️ Video yenə də ilişir (${S.peerName} tərəfdə)`, d.p === 'fail' ? 'warn' : '');
      break;
    case 'fmc': // partnyor filmi idarə edir
      if (typeof d.a === 'string') onPeerMediaCmd(d);
      break;
    case 'vq': // qəbul edən tərəf: alınan/açılan fps (paylaşan ölçünü buna görə seçir)
      onPeerVq(d);
      break;
    case 'cd':
      startCountdown();
      break;
    case 'pin': // partnyor kameramı böyük ekrana çəkdi → paylaşım zamanı da yüksək keyfiyyət göndər
      S.peerPinned = !!d.on;
      tuneCamSender();
      break;
    case 'screen-start':
      if (S.screenStream && yieldShareTo()) {
        stopShare(); // 'screen-stop' getsin: yoxsa partnyorda mənim son kadrım onun öz paylaşımının üstündə donub qalır
        sys(`${S.peerName} paylaşımı öz üzərinə götürdü.`);
      }
      break;
    case 'screen-stop':
      if (S.screenIn && (!d.id || S.screenIn.connectionId === d.id)) {
        const c = S.screenIn;
        S.screenIn = null;
        S.remoteScreen = null;
        c.close();
        render();
      }
      break;
  }
}

// Hər ikisi eyni anda paylaşmağa başlasa: host üstünlük qazanır (deterministik)
function yieldShareTo() {
  const fresh = Date.now() - S.shareStartedAt < 2000;
  return !(fresh && S.role === 'host');
}

// ---------- Təsdiq (admission) ----------
function askAdmit() {
  S.pendingAdmit = true;
  el.admitName.textContent = S.peerName;
  showModal(el.admit);
  el.admitYes.focus();
  Sound.play('knock');
  setStatus(`${S.peerName} qoşulmaq istəyir`, 'warn');
}
el.admitYes.onclick = () => {
  hideModal(el.admit);
  if (S.pendingAdmit && S.conn?.open) { syncNewPeer(); admit(); }
  S.pendingAdmit = false;
};
el.admitNo.onclick = () => {
  hideModal(el.admit);
  if (S.pendingAdmit && S.conn) {
    const c = S.conn;
    send({ type: 'denied' });
    setTimeout(() => { if (S.conn === c) { closeConn(); setStatus('Partner gözlənilir', 'warn'); } }, 600);
    sys(`${S.peerName} rədd edildi.`);
  }
  S.pendingAdmit = false;
};

function admit() {
  S.admitted = true;
  S.pendingAdmit = false;
  let token = getToken();
  if (!token) { token = randomHex(16); setToken(token); }
  send({ type: 'welcome', name: S.name, av: myAv, video: S.camOn, mic: micLive(), token });
  // Diaqnostika: iki tərəfin hesabatını birləşdirmək üçün anonim sessiya identifikatoru (otaq kodu deyil)
  S.diagSid = randomHex(8);
  send({ type: 'diag-sid', sid: S.diagSid });
  onPartnerJoined();
}

function onPartnerJoined() {
  diagPeerNew();
  const now = Date.now();
  dEvent('peer-joined', { role: S.role, sinceJoinMs: S.joinAt ? now - S.joinAt : null, recoveryMs: S.peerLeftAt ? now - S.peerLeftAt : null });
  S.peerJoinedAt = now;
  S.peerLeftAt = 0;
  S.joinAt = 0;
  setStatus(`${S.peerName} ilə bağlıdır`, 'ok');
  sys(`${S.peerName} otağa qoşuldu 💜`);
  addRecent(S.room, S.peerName);
  syncJoined();
  Sound.play('join');
  render();
}

function updatePeerLabels() {
  el.remoteLabel.textContent = S.peerName;
  el.stageLabelText.textContent = S.peerName;
  paintPeer();
  renderChatPeer();
}
