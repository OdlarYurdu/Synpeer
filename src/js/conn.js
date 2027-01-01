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
      sendHello(conn);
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

const oneCert = () => !!S.peer?._oneCert;
const myPrint = (conn) => TrustLib.print(conn.peerConnection?.localDescription?.sdp);
const peerPrint = (conn) => TrustLib.print(conn.peerConnection?.remoteDescription?.sdp);
async function sendHello(conn) {
  const token = getToken(), safe = tokenSafe();
  const proof = token ? await TrustLib.proof(token, 'guest', myPrint(conn), peerPrint(conn)).catch(() => '') : '';
  if (S.conn !== conn) return;
  // Açarın özü yalnız köhnə Synpeer-lə alınmış otaqda gedir (o, sübutu tanımır)
  send({ type: 'hello', name: S.name, av: myAv, video: S.camOn, mic: micLive(), token: safe ? null : token, proof, fp: oneCert() });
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
    setStatus('Partnyor gözlənilir', 'warn');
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
  S.pinCam = S.peerPinned = false; // yoxsa öz filmim boş kamera səhnəsinin arxasında qalardı
  S.peerFp = S.hostProof = '';
  screenFails = 0;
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
      S.peerFp = d.fp === true ? peerPrint(S.conn) || 'yoxdur' : '';
      updatePeerLabels();
      if (typeof d.proof === 'string' && d.proof) checkProof(S.conn, d.proof);
      else if (!tokenSafe() && TrustLib.same(d.token, getToken())) admit();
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
      S.peerFp = d.fp === true ? peerPrint(S.conn) || 'yoxdur' : '';
      takeToken(S.conn, d);
      updatePeerLabels();
      onPartnerJoined();
      send({ type: 'ready' });
      // Təsdiq gözləyərkən kamera, mikrofon və ya avatar dəyişmiş ola bilər ('hello'-dakı köhnəlib)
      send({ type: 'media', video: S.camOn, mic: micLive() });
      send({ type: 'av', av: myAv });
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
        render();
      } else {
        setStatus('Otaq doludur, yenidən yoxlanılır…', 'warn');
        scheduleRetry(5000);
        render();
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
    case 'cd': // yalnız film ikimizdə də varsa (çıxmış və ya hələ açmamış tərəfdə saymır)
      if (syncOn() ? peerIn() : mediaLocal() || mediaRemote()) startCountdown();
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
  showModal(el.admit); // fokus düymədə deyil: çatda yazılan Enter/Space yad adamı buraxmasın
  Sound.play('knock');
  setStatus(`${S.peerName} qoşulmaq istəyir`, 'warn');
}
el.admitYes.onclick = () => {
  hideModal(el.admit);
  if (S.pendingAdmit && S.conn?.open) { newPartner(); admit(true); }
  S.pendingAdmit = false;
};
el.admitNo.onclick = () => {
  hideModal(el.admit);
  if (S.pendingAdmit && S.conn) {
    const c = S.conn;
    send({ type: 'denied' });
    setTimeout(() => { if (S.conn === c) { closeConn(); setStatus('Partnyor gözlənilir', 'warn'); } }, 600);
    sys(`${S.peerName} rədd edildi.`);
  }
  S.pendingAdmit = false;
};

// Qonaq açarı göstərmədən sübut göndərib. Sübut məhz bu bağlantının barmaq izlərinə aiddir: araya girən adam onu
// başqa bağlantıda işlədə bilməz. Tanınarsa, mən də eyni açarı bildiyimi sübut edirəm
async function checkProof(conn, got) {
  const token = getToken(), g = peerPrint(conn), h = myPrint(conn);
  let ok = false, mine = '';
  try {
    if (token) [ok, mine] = [TrustLib.same(got, await TrustLib.proof(token, 'guest', g, h)), await TrustLib.proof(token, 'host', g, h)];
  } catch (e) { console.warn('sübut', e); }
  if (S.conn !== conn || S.admitted || S.pendingAdmit) return;
  if (!ok) { askAdmit(); return; }
  S.hostProof = mine;
  admit();
}
// Otaq sahibinin göndərdiyi açar. Yaddakı açarı bildiyini sübut etməyibsə, bu, başqa kompüterdir (otaq kodunu bilən kənar adam da
// ola bilər): xəbərdarlıq çıxır, yaddakı açar isə yalnız adam otaqda qalmağa qərar verəndən sonra əvəz olunur — yoxsa bir saxta
// cavab əsl partnyorun açarını silər və növbəti saxtakar xəbərdarlıqsız keçərdi
const NEW_HOST_MS = 120000;
async function takeToken(conn, d) {
  const old = getToken(), wasSafe = !!old && tokenSafe(), safe = d.fp === true && oneCert();
  const token = typeof d.token === 'string' && /^[a-f0-9]{32}$/.test(d.token) ? d.token : '';
  if (token && token !== old) newPartner();
  if (!wasSafe) { if (token) setToken(token, safe); return; }
  // Sübut hesablana bilmirsə (məs. SDP-də iki fərqli barmaq izi), bu da uğursuzluqdur
  const want = await TrustLib.proof(old, 'host', myPrint(conn), peerPrint(conn)).catch(() => '');
  if (S.conn !== conn) return;
  if (TrustLib.same(d.proof, want)) { if (token) setToken(token, true); return; }
  if (token) setTimeout(() => acceptHost(conn, token, safe), NEW_HOST_MS);
  sys(`⚠️ ${S.peerName} əvvəlki partnyorun kompüterindən qoşulmayıb (və ya Synpeer onda yenidən qurulub). Tanımırsansa, otaqdan çıx.`, 'warn');
}
function acceptHost(conn, token, safe) {
  if (S.conn === conn && S.admitted) setToken(token, safe);
}
// Otağa başqa adam (və ya yenidən təsdiqlənən kompüter) gəlib: əvvəlkinə aid icazələr və oxunma işarələri ona keçmir
function newPartner() {
  syncNewPeer();
  MY_MSGS.length = 0;
  S.lastInId = S.readSent = '';
}

// manual: adam özü "Qəbul et" basıb — köhnə açar kiminsə əlinə keçibsə, bundan sonra işləmir
function admit(manual = false) {
  S.admitted = true;
  S.pendingAdmit = false;
  const safe = (!!S.peerFp && oneCert()) || (!!S.hostProof && tokenSafe()); // sübutla tanınanın açarı çılpaq rejimə qayıtmır
  let token = getToken();
  if (manual || !token || (safe && !tokenSafe())) token = randomHex(16);
  setToken(token, safe);
  send({ type: 'welcome', name: S.name, av: myAv, video: S.camOn, mic: micLive(), token, proof: S.hostProof || '', fp: oneCert() });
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
  wake(); // kimin qoşulduğu görünsün, sonra gizlənsin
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
