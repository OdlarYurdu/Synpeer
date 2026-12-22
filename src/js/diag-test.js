// Synpeer — Sürət testi: bu kompüter 1080p videonu nə qədər sürətli kodlayıb aça bilir? Partnyor və internet lazım
// deyil: iki RTCPeerConnection eyni pəncərədə bir-birinə bağlanır, süni (hərəkətli) görüntü kodlanıb açılır.
// Kamera, ekran və şəbəkə istifadə olunmur; nəticə yalnız bu kompüterin kodlayıcı/dekoder imkanıdır.
'use strict';

const TEST_RUNS = [
  { name: '1080p 30 fps', w: 1920, h: 1080, fps: 30, kbps: 8000 },
  { name: '1080p 60 fps', w: 1920, h: 1080, fps: 60, kbps: 12000 },
  { name: '720p 30 fps', w: 1280, h: 720, fps: 30, kbps: 4000 },
];
const TEST_WARM_MS = 2500; // kodlayıcı və bant təxmini oturuşsun
const TEST_MS = 4000;
const T1 = { running: false, last: null };
const testWait = (ms) => new Promise((r) => setTimeout(r, ms));

async function testRun(run) {
  const c = Object.assign(document.createElement('canvas'), { width: run.w, height: run.h });
  const g = c.getContext('2d', { alpha: false });
  let n = 0;
  const draw = () => {
    n++;
    g.fillStyle = `hsl(${n % 360} 45% 30%)`;
    g.fillRect(0, 0, run.w, run.h);
    for (let i = 0; i < 60; i++) {
      g.fillStyle = `hsl(${(i * 37 + n * 3) % 360} 70% 55%)`;
      g.fillRect((i * 131 + n * (3 + (i % 9))) % run.w, (i * 97 + n * (2 + (i % 5))) % run.h, 90, 60);
    }
  };
  draw();
  const stream = c.captureStream(run.fps);
  const track = stream.getVideoTracks()[0];
  track.contentHint = 'motion';
  const timer = setInterval(draw, 1000 / run.fps);
  const a = new RTCPeerConnection(), b = new RTCPeerConnection();
  const video = Object.assign(document.createElement('video'), { muted: true, autoplay: true });
  try {
    a.onicecandidate = (e) => { b.addIceCandidate(e.candidate).catch(() => {}); };
    b.onicecandidate = (e) => { a.addIceCandidate(e.candidate).catch(() => {}); };
    b.ontrack = (e) => { video.srcObject = new MediaStream([e.track]); video.play().catch(() => {}); };
    const sender = a.addTrack(track, stream);
    const offer = await a.createOffer();
    await a.setLocalDescription({ type: 'offer', sdp: screenSdpOut(offer.sdp) });
    await b.setRemoteDescription(a.localDescription);
    const answer = await b.createAnswer();
    await b.setLocalDescription({ type: 'answer', sdp: screenSdp(answer.sdp) });
    await a.setRemoteDescription(b.localDescription);
    const p = sender.getParameters();
    if (p.encodings?.length) {
      Object.assign(p.encodings[0], { maxBitrate: run.kbps * 1000, maxFramerate: run.fps });
      p.degradationPreference = 'maintain-resolution';
      await sender.setParameters(p);
    }
    await testWait(TEST_WARM_MS);
    const take = async () => [DiagLib.extractStats((await statsOf(a)).values()), DiagLib.extractStats((await statsOf(b)).values())];
    const [a0, b0] = await take();
    await testWait(TEST_MS);
    const [a1, b1] = await take();
    const o = DiagLib.summarize(a1, a0), i = DiagLib.summarize(b1, b0);
    const ov = o.out?.video, iv = i.in?.video;
    if (!ov || !(ov.encFps > 0)) throw new Error('kodlayıcı kadr vermədi');
    return {
      name: run.name, target: run.fps, fps: ov.encFps, srcFps: o.capture?.capFps ?? null, encMs: ov.encMs, size: `${ov.frameWidth}x${ov.frameHeight}`,
      enc: `${ov.codec || '?'} ${ov.encoderImplementation || ''}`.trim(), encHw: ov.powerEfficientEncoder,
      decFps: iv?.decFps, decMs: iv?.decMs, dec: iv?.decoderImplementation, decHw: iv?.powerEfficientDecoder,
    };
  } finally {
    clearInterval(timer);
    track.stop();
    video.srcObject = null;
    a.close();
    b.close();
  }
}

async function selfTest(progress) {
  if (T1.running) return T1.last;
  if (S.screenStream || S.remoteScreen) throw new Error('əvvəlcə paylaşımı dayandır — test filmi yavaşladar və nəticə səhv çıxar');
  T1.running = true;
  dEvent('self-test-start');
  try {
    const runs = [];
    for (const run of TEST_RUNS) {
      progress?.(`Sürət testi: ${run.name}…`);
      runs.push(await testRun(run).catch((e) => ({ name: run.name, error: String(e.message).slice(0, 120) })));
    }
    T1.last = { at: Date.now(), runs };
    dEvent('self-test', runs.map(({ name, fps, encMs, enc, error }) => ({ name, fps, encMs, enc, error })));
    return T1.last;
  } finally { T1.running = false; }
}
