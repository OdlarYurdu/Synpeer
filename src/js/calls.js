// Synpeer — Media zəngləri: kamera və ekran zəngləri, kodek seçimi, bitrate/keyfiyyət tənzimləməsi
'use strict';

// =====================================================================
// Media zəngləri
// =====================================================================
// Opus stereo + yüksək bitrate (film səsi üçün). Hər iki tərəfin SDP-sində olmalıdır.
function stereoOpus(sdp) {
  const m = sdp.match(/a=rtpmap:(\d+) opus\/48000\/2/i);
  if (!m) return sdp;
  const pt = m[1];
  const extra = ['stereo=1', 'sprop-stereo=1', 'maxaveragebitrate=256000'];
  const re = new RegExp(`a=fmtp:${pt} ([^\\r\\n]*)`);
  if (re.test(sdp)) {
    return sdp.replace(re, (_all, p) => {
      const kept = p.split(';').map((x) => x.trim()).filter((x) => x && !/^(stereo|sprop-stereo|maxaveragebitrate)=/.test(x));
      return `a=fmtp:${pt} ${kept.concat(extra).join(';')}`;
    });
  }
  return sdp.replace(m[0], `${m[0]}\r\na=fmtp:${pt} ${extra.join(';')}`);
}

// Ekran zəngi: film başlanğıcda bulanıq olmasın deyə bant genişliyi təxmini ~2.5 Mbps-dən başlasın
// (standart ~300 kbps-dən 1080p-yə çatmaq 15-20 san çəkir). Zəif şəbəkədə WebRTC özü aşağı düşür.
const START_KBPS = 2500;
function screenSdp(sdp) {
  sdp = stereoOpus(sdp);
  const params = `x-google-start-bitrate=${START_KBPS};x-google-min-bitrate=500`;
  for (const [line, pt] of sdp.matchAll(/a=rtpmap:(\d+) (?:VP8|VP9|H264|AV1)\/90000/gi)) {
    const re = new RegExp(`a=fmtp:${pt} ([^\\r\\n]*)`);
    if (re.test(sdp)) {
      sdp = sdp.replace(re, (_all, p) => `a=fmtp:${pt} ${p.split(';').filter((x) => x && !/^x-google-(start|min)-bitrate=/.test(x.trim())).concat(params).join(';')}`);
    } else {
      sdp = sdp.replace(line, `${line}\r\na=fmtp:${pt} ${params}`);
    }
  }
  return sdp;
}

// Ekran üçün aparat (GPU) kodlayıcısı: varsa H.264 seçilir — prosessoru yükləmir, keyfiyyət düşmür.
// Yoxdursa VP8 (proqram) qalır. Əl ilə: localStorage 'wp-codec' = 'h264' | 'vp8'.
// Kino keyfiyyəti: aparat kodlayıcısı 1080p-ni rahat çəkirsə 1920×1080, yoxsa 1600×900.
// Əl ilə: localStorage 'wp-film-q' = '1080' | '900'.
let preferH264 = false;
let h264Hw = null; // aparatda işləyən H.264 profili (məs. '42001f'); yoxdursa null
let filmHD = false;
const hwVideo = (dir, contentType, width, height, bitrate, framerate = 30) => navigator.mediaCapabilities[`${dir}codingInfo`]({
  type: 'webrtc', video: { contentType, width, height, bitrate, framerate },
}).then((i) => !!(i.supported && i.powerEfficient)).catch(() => false);
const h264Enc = (w, h, bitrate, fps) => QualityLib.h264Profile((type) => hwVideo('en', type, w, h, bitrate, fps));
(async () => {
  const mc = !!navigator.mediaCapabilities;
  const hw1080 = mc ? await h264Enc(1920, 1080, 8_000_000) : null;
  if (window.desktop?.diag.gpuReport && mc) reportGpu().catch((e) => console.warn('gpu', e));
  const q = localStorage.getItem('wp-film-q');
  filmHD = q === '1080' || (q !== '900' && !!hw1080);
  h264Hw = hw1080 || (mc ? await h264Enc(1600, 900, 5_000_000) : null);
  const force = localStorage.getItem('wp-codec');
  preferH264 = force === 'h264' || (force !== 'vp8' && !!h264Hw);
})();
// Seçilmiş videokartda aparat kodlayıcı/dekoder yoxdursa, main növbəti açılışda adi karta qayıdır (main/gpu.js).
// GPU prosesi hələ hazırlaşırsa cavab müvəqqəti "yox" ola bilər — ona görə mənfi nəticə bir dəfə təkrar yoxlanılır
async function reportGpu() {
  let enc = false, dec = false;
  for (const wait of [0, 10000]) {
    if (wait) await new Promise((r) => setTimeout(r, wait));
    enc = !!(await h264Enc(1920, 1080, 8_000_000));
    dec = !!(await QualityLib.h264Profile((type) => hwVideo('de', type, 1920, 1080, 8_000_000)));
    if (enc && dec) break;
  }
  await window.desktop.diag.gpuReport(enc, dec);
}
const preferH264Sdp = (sdp) => (preferH264 ? QualityLib.h264First(sdp, h264Hw) : sdp);
const screenSdpOut = (sdp) => preferH264Sdp(screenSdp(sdp));

// Zəngi göndərənin adı (peer) saxta ola bilər: otaq kodunu bilən adam ehtiyat kanala istənilən adla yazır. Barmaq izi isə
// partnyorun çat bağlantısındakı ilə eyni olmalıdır. Köhnə Synpeer-də (peerFp boşdur) bu yoxlama mümkün deyil
const callTrusted = (sdp) => !S.peerFp || TrustLib.samePrint(sdp, S.peerFp);
function guardCall(call) {
  const pc = call.peerConnection;
  if (!pc || !S.peerFp) return;
  const check = () => {
    if (!pc.remoteDescription || !S.peerFp || callTrusted(pc.remoteDescription.sdp)) return;
    dEvent('call-foreign', { out: true });
    call.close();
  };
  pc.addEventListener('signalingstatechange', check);
  check();
}

function onIncomingCall(call) {
  if (!S.conn || call.peer !== S.conn.peer || !S.admitted) return call.close(); // yalnız təsdiqlənmiş partnyordan
  if (!callTrusted(call.options?._payload?.sdp?.sdp)) { dEvent('call-foreign'); return call.close(); }
  const kind = call.metadata?.kind;

  if (kind === 'screen') {
    syncClose(true, true); // partnyor ekranını paylaşır
    if (S.screenStream) {
      // Eyni anda paylaşma — host qalib. Bağlanan zəngdən qonağın xəbəri olmur: bildirilməsə, o, heç kimə paylaşmağa davam edərdi
      if (!yieldShareTo()) { send({ type: 'screen-start' }); return call.close(); }
      stopShare();
    }
    if (S.screenIn) { const old = S.screenIn; S.screenIn = null; old.close(); }
    S.screenIn = call;
    call.on('stream', (s) => {
      if (S.screenIn !== call) return;
      S.remoteScreen = s;
      render();
    });
    call.on('close', () => {
      if (S.screenIn !== call) return;
      S.screenIn = null;
      S.remoteScreen = null;
      render();
    });
    call.on('error', (e) => console.warn('screen in:', e));
    call.answer(undefined, { sdpTransform: screenSdp });
    guardCall(call);
    dEvent('screen-in-start');
    sys(`${S.peerName} ekranını paylaşır 🎬`);
  } else {
    if (S.camCall) { const old = S.camCall; S.camCall = null; old.close(); }
    S.camCall = call;
    wireCam(call);
    call.answer(S.localStream);
    guardCall(call);
    hookCamPc(call);
  }
}

// Siqnal serveri ilə əlaqə kəsikdirsə PeerJS zəng əvəzinə undefined qaytarır (P2P çat isə hələ işləyir) — bir az sonra yenidən
function signalDown(again) {
  if (!S.peer.disconnected) return false;
  setTimeout(again, 2000);
  return true;
}
// Siqnal mesajı yolda itə bilər: belə zəng nə qurulur, nə də bağlanır — bu müddətdən sonra yenidən zəng edilir
const CALL_WAIT_MS = 30000;
function callTimeout(call, again) {
  setTimeout(() => { if (call.peerConnection && call.peerConnection.connectionState !== 'connected') again(); }, CALL_WAIT_MS);
}
function callCam() {
  if (!S.peer || !S.conn?.open || !S.admitted || S.leaving) return;
  if (signalDown(() => { if (!S.camCall) callCam(); })) return;
  // Kamera da aparat kodlayıcısı ilə (varsa): zəif kompüter filmi açarkən öz kamerasını prosessorda kodlamasın
  const call = S.peer.call(S.conn.peer, S.localStream, { metadata: { kind: 'cam' }, sdpTransform: preferH264Sdp });
  S.camCall = call;
  guardCall(call);
  wireCam(call);
  hookCamPc(call);
  callTimeout(call, () => { if (S.camCall !== call) return; S.camCall = null; call.close(); callCam(); });
}

function hookCamPc(call) {
  const pc = call.peerConnection;
  pc?.addEventListener('connectionstatechange', () => {
    if (pc.connectionState === 'connected' && S.camCall === call) { camTuneKey = ''; tuneCamSender(); }
  });
}

// Kamera: heç nə paylaşılmayanda 720p/30 (~2 Mbps); film gedəndə 360p/20 (~350 kbps) — film axıcı qalsın.
// Partnyor kameramı böyük ekrana çəkibsə (pin), film zamanı da yüksək keyfiyyət.
let camTuneKey = '';
async function tuneCamSender() {
  const call = S.camCall;
  const sender = call?.peerConnection?.getSenders().find((x) => x.track?.kind === 'video');
  if (!sender) return;
  const hq = !(S.screenStream || S.remoteScreen) || S.peerPinned;
  const key = `${call.connectionId}:${hq}`;
  if (key === camTuneKey) return;
  camTuneKey = key;
  try {
    const p = sender.getParameters();
    if (!p.encodings?.length) { camTuneKey = ''; return; }
    Object.assign(p.encodings[0], hq
      ? { maxBitrate: 2_000_000, maxFramerate: 30, scaleResolutionDownBy: 1 }
      : { maxBitrate: 350_000, maxFramerate: 20, scaleResolutionDownBy: 2 });
    p.degradationPreference = 'maintain-framerate'; // üz: kəskinlikdən çox axıcılıq
    await sender.setParameters(p);
  } catch (e) {
    camTuneKey = '';
    console.warn('cam tune:', e);
  }
}

function wireCam(call) {
  call.on('stream', (s) => {
    if (S.camCall !== call) return;
    S.remoteCam = s;
    Meters.setRemote(s.getAudioTracks()[0] || null);
    render();
  });
  call.on('close', () => {
    if (S.camCall !== call) return;
    S.camCall = null;
    S.remoteCam = null;
    Meters.setRemote(null);
    render();
    // ICE düşdü, amma data bağlantısı sağdır → qonaq yenidən zəng edir
    if (S.role === 'guest') {
      setTimeout(() => { if (!S.camCall && S.conn?.open && S.admitted && !S.leaving) callCam(); }, 1500);
    }
  });
  call.on('error', (e) => console.warn('cam call:', e));
}

// Ekran zəngi alınmadı: yenidən zəng, dalbadal alınmayanda isə istifadəçiyə səbəb və getdikcə seyrək cəhd
let screenFails = 0;
function screenAgain() {
  if (!S.screenStream || !S.conn?.open) return;
  if (++screenFails === 3) sys(`⚠️ Görüntü hələ ${S.peerName} tərəfə çatmır — şəbəkə (VPN, firewall) video bağlantısını buraxmır. Cəhd davam edir…`, 'warn');
  dEvent('screen-retry', { n: screenFails });
  setTimeout(() => {
    if (!S.screenOut && S.screenStream && S.conn?.open && S.admitted && !S.leaving) callScreen();
  }, Math.min(15000, 1500 * 2 ** Math.max(0, screenFails - 3)));
}

function callScreen() {
  if (!S.peer || !S.conn?.open || !S.admitted || !S.screenStream || S.leaving) return;
  if (signalDown(() => { if (!S.screenOut) callScreen(); })) return;
  if (S.screenOut) { const o = S.screenOut; S.screenOut = null; o.close(); }
  send({ type: 'screen-start' });
  const call = S.peer.call(S.conn.peer, S.screenStream, { metadata: { kind: 'screen' }, sdpTransform: screenSdpOut });
  S.screenOut = call;
  call.on('close', () => {
    if (S.screenOut !== call) return;
    S.screenOut = null;
    screenAgain(); // yalnız bu zəng düşübsə (ICE) və paylaşım davam edirsə
  });
  guardCall(call);
  callTimeout(call, () => { if (S.screenOut !== call) return; S.screenOut = null; call.close(); screenAgain(); });
  call.on('error', (e) => console.warn('screen out:', e));
  const pc = call.peerConnection;
  pc?.addEventListener('connectionstatechange', () => {
    if (pc.connectionState === 'connected') { screenFails = 0; qualityStart(pc); }
  });
}
