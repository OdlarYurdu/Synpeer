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
let filmHD = false;
(async () => {
  const h264 = (width, height, bitrate) => navigator.mediaCapabilities.encodingInfo({
    type: 'webrtc',
    video: { contentType: 'video/H264;level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f', width, height, bitrate, framerate: 30 },
  }).then((i) => !!(i.supported && i.powerEfficient)).catch(() => false);
  const hw1080 = navigator.mediaCapabilities ? await h264(1920, 1080, 8_000_000) : false;
  if (window.desktop?.diag.gpuReport && navigator.mediaCapabilities) reportGpu(h264).catch((e) => console.warn('gpu', e));
  const q = localStorage.getItem('wp-film-q');
  filmHD = q === '1080' || (q !== '900' && hw1080);
  const force = localStorage.getItem('wp-codec');
  if (force === 'h264' || force === 'vp8') { preferH264 = force === 'h264'; return; }
  preferH264 = hw1080 || (navigator.mediaCapabilities ? await h264(1600, 900, 5_000_000) : false);
})();
// Seçilmiş videokartda aparat kodlayıcı/dekoder yoxdursa, main növbəti açılışda adi karta qayıdır (main/gpu.js).
// GPU prosesi hələ hazırlaşırsa cavab müvəqqəti "yox" ola bilər — ona görə mənfi nəticə bir dəfə təkrar yoxlanılır
async function reportGpu(h264) {
  const decode = () => navigator.mediaCapabilities.decodingInfo({
    type: 'webrtc',
    video: { contentType: 'video/H264;level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f', width: 1920, height: 1080, bitrate: 8_000_000, framerate: 30 },
  }).then((i) => !!(i.supported && i.powerEfficient)).catch(() => false);
  let enc = false, dec = false;
  for (const wait of [0, 10000]) {
    if (wait) await new Promise((r) => setTimeout(r, wait));
    enc = await h264(1920, 1080, 8_000_000);
    dec = await decode();
    if (enc && dec) break;
  }
  await window.desktop.diag.gpuReport(enc, dec);
}
// m=video sətrində H.264 (packetization-mode=1 əvvəl) birinci yerə keçir; cavab verən tərəf bu sıranı saxlayır
function preferH264Sdp(sdp) {
  if (!preferH264) return sdp;
  return sdp.replace(/^(m=video \d+ [^ ]+ )([\d ]+)$/m, (all, head, list) => {
    const pts = list.trim().split(' ');
    const isH264 = (pt) => new RegExp(`^a=rtpmap:${pt} H264/90000`, 'mi').test(sdp);
    const pm1 = (pt) => new RegExp(`^a=fmtp:${pt} .*packetization-mode=1`, 'mi').test(sdp);
    // Aparat dəstəyi 42e0 (Constrained Baseline) profili ilə yoxlanılıb — birinci o olmalıdır. Chromium-un siyahısında
    // əvvəl 4200 gəlir; onu aparat kodlayıcısı tanımasa, kodlama səssizcə prosessora düşərdi
    const cbp = (pt) => new RegExp(`^a=fmtp:${pt} .*profile-level-id=42e0`, 'mi').test(sdp);
    const h = pts.filter(isH264).sort((a, b) => pm1(b) - pm1(a) || cbp(b) - cbp(a));
    return h.length ? head + [...h, ...pts.filter((pt) => !h.includes(pt))].join(' ') : all;
  });
}
const screenSdpOut = (sdp) => preferH264Sdp(screenSdp(sdp));

function onIncomingCall(call) {
  if (!S.conn || call.peer !== S.conn.peer || !S.admitted) return call.close(); // yalnız təsdiqlənmiş partnyordan
  const kind = call.metadata?.kind;

  if (kind === 'screen') {
    if (S.screenStream) {
      if (!yieldShareTo()) return call.close(); // eyni anda paylaşma — host qalib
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
    dEvent('screen-in-start');
    sys(`${S.peerName} ekranını paylaşır 🎬`);
  } else {
    if (S.camCall) { const old = S.camCall; S.camCall = null; old.close(); }
    S.camCall = call;
    wireCam(call);
    call.answer(S.localStream);
    hookCamPc(call);
  }
}

// Siqnal serveri ilə əlaqə kəsikdirsə PeerJS zəng əvəzinə undefined qaytarır (P2P çat isə hələ işləyir) — bir az sonra yenidən
function signalDown(again) {
  if (!S.peer.disconnected) return false;
  setTimeout(again, 2000);
  return true;
}
function callCam() {
  if (!S.peer || !S.conn?.open || !S.admitted || S.leaving) return;
  if (signalDown(() => { if (!S.camCall) callCam(); })) return;
  // Kamera da aparat kodlayıcısı ilə (varsa): zəif kompüter filmi açarkən öz kamerasını prosessorda kodlamasın
  const call = S.peer.call(S.conn.peer, S.localStream, { metadata: { kind: 'cam' }, sdpTransform: preferH264Sdp });
  S.camCall = call;
  wireCam(call);
  hookCamPc(call);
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
    // Yalnız bu zəng düşübsə (ICE), paylaşım davam edirsə yenidən zəng et
    setTimeout(() => {
      if (!S.screenOut && S.screenStream && S.conn?.open && S.admitted && !S.leaving) callScreen();
    }, 1500);
  });
  call.on('error', (e) => console.warn('screen out:', e));
  const pc = call.peerConnection;
  pc?.addEventListener('connectionstatechange', () => {
    if (pc.connectionState === 'connected') qualityStart(pc);
  });
}
