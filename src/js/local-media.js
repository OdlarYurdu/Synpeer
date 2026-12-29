// Synpeer — Lokal media: kamera/mikrofon axınları, süni (səssiz/qara) track-lər
'use strict';

// =====================================================================
// Lokal media
// =====================================================================
const AUDIO_C = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
const VIDEO_C = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 } };

// Cihaz niyə açılmadı: istifadəçiyə nə etməli olduğu deyilir
const mediaErr = { audio: '', video: '' };
function deviceError(kind) {
  const e = mediaErr[kind], cam = kind === 'video', what = cam ? 'Kamera' : 'Mikrofon';
  if (e === 'NotAllowedError') return `${what} üçün icazə yoxdur — Windows Parametrləri → Məxfilik → ${what}`;
  if (e === 'NotReadableError' || e === 'AbortError') return `${what} açılmır — başqa proqram istifadə edir`;
  return `${what} tapılmadı`;
}
async function acquire(audio, video) {
  const md = navigator.mediaDevices;
  if (!md?.getUserMedia || (!audio && !video)) return null;
  const tries = [{ audio: audio && AUDIO_C, video: video && VIDEO_C }];
  if (audio && video) tries.push({ audio: AUDIO_C, video: false }, { audio: false, video: VIDEO_C });
  for (const c of tries) {
    const t0 = performance.now();
    try {
      const s = await md.getUserMedia(c);
      const v = s.getVideoTracks()[0];
      dEvent('media-acquired', { ms: Math.round(performance.now() - t0), audio: !!s.getAudioTracks().length, video: !!v, settings: v ? (({ width, height, frameRate }) => ({ width, height, frameRate }))(v.getSettings()) : undefined });
      if (v) S.camInitMs = Math.round(performance.now() - t0);
      if (c.audio) mediaErr.audio = '';
      if (c.video) mediaErr.video = '';
      return s;
    } catch (e) {
      if (c.audio) mediaErr.audio = e.name;
      if (c.video) mediaErr.video = e.name;
      console.warn('getUserMedia', c, e.name); dEvent('media-error', { name: e.name, audio: !!c.audio, video: !!c.video }); }
  }
  return null;
}

function silentAudioTrack() {
  const ctx = audioCtx();
  const dst = ctx.createMediaStreamDestination();
  const g = ctx.createGain();
  g.gain.value = 0;
  const o = ctx.createOscillator();
  o.connect(g).connect(dst);
  o.start();
  const t = dst.stream.getAudioTracks()[0];
  SYNTH.add(t);
  return t;
}
let blackTrackCache = null;
function blackVideoTrack() {
  if (blackTrackCache && blackTrackCache.readyState === 'live') return blackTrackCache;
  const c = Object.assign(document.createElement('canvas'), { width: 320, height: 180 });
  const g = c.getContext('2d');
  g.fillRect(0, 0, 320, 180);
  const t = c.captureStream(1).getVideoTracks()[0];
  setInterval(() => g.fillRect(0, 0, 1, 1), 1000); // kadr axını dayanmasın
  SYNTH.add(t);
  blackTrackCache = t;
  return t;
}
const realTrack = (kind) => S.localStream.getTracks().find((t) => t.kind === kind && !SYNTH.has(t)) || null;

// Cihaz zəng ortasında çıxarıldı (USB qulaqlıq, Bluetooth, kamera): partnyor səssizlik/donmuş kadr almasın
const deviceLost = []; // ardıcıl itirmələr: dərhal bağlanan cihaz sonsuz dövrə salmasın
function watchDevice(track) {
  track.addEventListener('ended', async () => {
    if (!S.localStream.getTracks().includes(track)) return;
    const audio = track.kind === 'audio';
    dEvent('device-lost', { kind: track.kind });
    if (audio) S.hasMicDevice = false; else S.camOn = false;
    if (S.inRoom) swapLocalTrack(track.kind, audio ? silentAudioTrack() : blackVideoTrack());
    else { S.localStream.removeTrack(track); if (audio) Meters.setLocal(null); }
    mediaChanged();
    if (!audio) { if (S.inRoom) sys('📷 Kamera ayrıldı.', 'warn'); return; }
    // Sistem başqa mikrofona keçirsə (noutbukun öz mikrofonu), söhbət onunla davam etsin; söndürülmüş mikrofon sönülü qalır
    await new Promise((r) => setTimeout(r, 1000));
    if (S.hasMicDevice || S.leaving) return;
    const now = Date.now();
    while (deviceLost.length && now - deviceLost[0] > 60000) deviceLost.shift();
    deviceLost.push(now);
    const t = deviceLost.length <= 3 ? (await acquire(true, false))?.getAudioTracks()[0] : null;
    if (t && (S.hasMicDevice || S.leaving)) { t.stop(); return; }
    if (t) { S.hasMicDevice = true; swapLocalTrack('audio', t); applyMicEnabled(); mediaChanged(); }
    if (S.inRoom) sys(t ? '🎙️ Mikrofon ayrıldı — indi kompüterin digər mikrofonu işləyir.' : '🎙️ Mikrofon ayrıldı — partnyor səni eşitmir. Yenisini qoşub mikrofon düyməsini bas.', t ? '' : 'warn');
  });
}
function mediaChanged() {
  send({ type: 'media', video: S.camOn, mic: micLive() });
  renderPreview();
  render();
}

// Lokal stream-də track-i dəyiş və artıq gedən zəngdə də yerinə qoy (replaceTrack — yenidən danışıq yoxdur)
function swapLocalTrack(kind, track) {
  const old = S.localStream.getTracks().find((t) => t.kind === kind);
  if (old === track) return;
  if (old) {
    S.localStream.removeTrack(old);
    if (!SYNTH.has(old)) old.stop();
  }
  S.localStream.addTrack(track);
  if (!SYNTH.has(track)) watchDevice(track);
  const pc = S.camCall?.peerConnection;
  const sender = pc?.getSenders().find((s) => s.track?.kind === kind);
  if (sender) sender.replaceTrack(track).catch((e) => console.warn('replaceTrack', e));
  el.localCam.srcObject = null;
  el.localCam.srcObject = S.localStream;
  if (kind === 'audio') Meters.setLocal(SYNTH.has(track) ? null : track);
}
