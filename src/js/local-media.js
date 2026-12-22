// Synpeer — Lokal media: kamera/mikrofon axınları, süni (səssiz/qara) track-lər
'use strict';

// =====================================================================
// Lokal media
// =====================================================================
const AUDIO_C = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
const VIDEO_C = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 } };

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
      return s;
    } catch (e) { console.warn('getUserMedia', c, e.name); dEvent('media-error', { name: e.name, audio: !!c.audio, video: !!c.video }); }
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

// Lokal stream-də track-i dəyiş və artıq gedən zəngdə də yerinə qoy (replaceTrack — yenidən danışıq yoxdur)
function swapLocalTrack(kind, track) {
  const old = S.localStream.getTracks().find((t) => t.kind === kind);
  if (old === track) return;
  if (old) {
    S.localStream.removeTrack(old);
    if (!SYNTH.has(old)) old.stop();
  }
  S.localStream.addTrack(track);
  const pc = S.camCall?.peerConnection;
  const sender = pc?.getSenders().find((s) => s.track?.kind === kind);
  if (sender) sender.replaceTrack(track).catch((e) => console.warn('replaceTrack', e));
  el.localCam.srcObject = null;
  el.localCam.srcObject = S.localStream;
  if (kind === 'audio') Meters.setLocal(SYNTH.has(track) ? null : track);
}
