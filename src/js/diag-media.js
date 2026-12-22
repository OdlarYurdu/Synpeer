// Synpeer — Diaqnostika (pəncərə): saniyəlik WebRTC statistikası (göndərən/qəbul edən ayrıca), paylaşımın
// tutulması (track.stats), ekrana çıxan kadrlar (requestVideoFrameCallback), kamera, səs, bağlantı
// vəziyyətləri, renderer sağlamlığı (event-loop gecikməsi, uzun tapşırıqlar), data kanalı RTT + saat fərqi.
// Nəticə hər saniyə main-ə gedir (perfmon snapshot-una birləşir); brauzer versiyasında yaddaşda qalır.
// Bağlantı keyfiyyəti göstəricisi (stats.js) də buradakı eyni getStats nəticəsini istifadə edir — iki dəfə sorğu yoxdur.
'use strict';

const DM = {
  prev: new WeakMap(), // pc → əvvəlki saniyənin statistikası
  pcInfo: new WeakMap(), // pc → { kind, createdAt, connectedAt, last }
  pcCount: { cam: 0, screen: 0, failed: 0 },
  msgIn: {}, msgOut: {},
  last: null, local: [], tick: 0,
  render: new Map(), // video elementi → kadr sayğacı
  lagMax: 0, longTasks: [], glLost: 0, offline: 0,
  pings: new Map(), clock: [], dataRttMs: null,
  capture: null, // { source, film, settings, caps, startedAt, prevStats }
  camPrev: null,
  info: null, // rendererInfo() keşi
  captureStart(stream, film) {
    const v = stream?.getVideoTracks()[0];
    if (!v) return;
    let settings = {}, caps = {};
    try { settings = v.getSettings(); } catch {}
    try { caps = v.getCapabilities?.() || {}; } catch {}
    const pickS = (o) => ({ w: o.width, h: o.height, fps: o.frameRate, surface: o.displaySurface, cursor: o.cursor, resizeMode: o.resizeMode });
    this.capture = {
      source: film ? 'Kino (tab capture)' : settings.displaySurface === 'monitor' ? 'Ekran' : settings.displaySurface === 'window' ? 'Pəncərə' : settings.displaySurface === 'browser' ? 'Tab' : settings.displaySurface || 'naməlum',
      film: !!film, targetFps: captureFps(film), settings: pickS(settings),
      caps: { maxW: caps.width?.max, maxH: caps.height?.max, maxFps: caps.frameRate?.max },
      contentHint: v.contentHint || null, startedAt: Date.now(), restarts: (this.capture?.restarts || 0) + 1,
    };
    dEvent('share-start', { source: this.capture.source, settings: this.capture.settings, caps: this.capture.caps });
    v.addEventListener('ended', () => dEvent('capture-ended'), { once: true });
    v.addEventListener('mute', () => dEvent('capture-muted'));
    v.addEventListener('unmute', () => dEvent('capture-unmuted'));
  },
};

// ---- Bağlantı vəziyyətləri (hər dəyişiklik hadisə kimi) ----
function trackPc(kind, pc) {
  if (DM.pcInfo.has(pc)) return;
  const info = { kind, createdAt: Date.now(), connectedAt: 0 };
  DM.pcInfo.set(pc, info);
  DM.pcCount[kind]++;
  dEvent(`pc-${kind}-new`, { n: DM.pcCount[kind] });
  const ev = () => {
    const s = { conn: pc.connectionState, ice: pc.iceConnectionState, gather: pc.iceGatheringState, sig: pc.signalingState };
    if (s.conn === 'connected' && !info.connectedAt) { info.connectedAt = Date.now(); s.establishMs = info.connectedAt - info.createdAt; }
    if (s.conn === 'failed') DM.pcCount.failed++;
    const key = JSON.stringify(s);
    if (key !== info.last) { info.last = key; dEvent(`pc-${kind}`, s); }
  };
  for (const e of ['connectionstatechange', 'iceconnectionstatechange', 'icegatheringstatechange', 'signalingstatechange']) pc.addEventListener(e, ev);
  ev();
}

// Yeni axın (təkrar paylaşım): presentedFrames sıfırdan başlayır — köhnə sayğacla fərq mənfi FPS verərdi
function renderSource(r, video) {
  if (r.src === video.srcObject) return;
  Object.assign(r, { src: video.srcObject, pres: 0, prevPres: 0, prevAt: 0, lastAt: 0, maxGap: 0 });
}
// ---- Ekrana çıxan kadrlar: hər <video> üçün requestVideoFrameCallback ----
function watchRender(video, name) {
  if (!video || !video.requestVideoFrameCallback) return;
  let r = DM.render.get(video);
  if (!r) {
    r = { name, src: null, pres: 0, lastAt: 0, maxGap: 0, prevPres: 0, prevAt: 0, running: false };
    DM.render.set(video, r);
  }
  if (r.running) return;
  r.running = true;
  const f = (now, meta) => {
    renderSource(r, video);
    if (r.lastAt) r.maxGap = Math.max(r.maxGap, now - r.lastAt);
    r.lastAt = now;
    r.pres = meta.presentedFrames;
    if (video.srcObject) video.requestVideoFrameCallback(f); else r.running = false;
  };
  video.requestVideoFrameCallback(f);
}
function renderStats(video) {
  const r = DM.render.get(video);
  if (!r) return null;
  renderSource(r, video);
  if (!video.srcObject) return null;
  const now = performance.now();
  const out = {
    stream: video.srcObject === S.remoteScreen ? 'partnyorun ekranı' : video.srcObject === S.screenStream ? 'öz paylaşımım' : video.srcObject === S.remoteCam ? 'partnyorun kamerası' : 'başqa',
    w: video.videoWidth, h: video.videoHeight,
    fps: r.prevAt && r.pres >= r.prevPres ? DiagLib.round(((r.pres - r.prevPres) * 1000) / (now - r.prevAt), 1) : null,
    maxGapMs: Math.round(r.maxGap), sinceFrameMs: r.lastAt ? Math.round(now - r.lastAt) : null,
  };
  r.prevPres = r.pres; r.prevAt = now; r.maxGap = 0;
  return out;
}

// ---- Track statistikası (Chromium MediaStreamTrack.stats: çatdırılan/atılan kadrlar) ----
function trackFps(track, prevKey) {
  const s = track?.stats;
  if (!s || typeof s.deliveredFrames !== 'number') return { na: DiagLib.NA('unsupported', 'track.stats bu Chromium-da yoxdur') };
  const now = performance.now();
  const prev = DM[prevKey]?.id === track.id ? DM[prevKey] : null; // yeni track sayğacı sıfırdan başlayır
  const out = { delivered: s.deliveredFrames, discarded: s.discardedFrames, total: s.totalFrames };
  if (prev && now > prev.at) {
    out.fps = DiagLib.round(((s.deliveredFrames - prev.delivered) * 1000) / (now - prev.at), 1);
    out.discardedDelta = s.discardedFrames - prev.discarded;
  }
  DM[prevKey] = { id: track.id, at: now, delivered: s.deliveredFrames, discarded: s.discardedFrames };
  return out;
}
function cameraNow() {
  const t = realTrack('video');
  if (!t || !S.camOn) return { state: S.camOn ? 'track yoxdur' : 'söndürülüb' };
  let st = {};
  try { st = t.getSettings(); } catch {}
  const f = trackFps(t, 'camPrev');
  return { w: st.width, h: st.height, fps: st.frameRate, actualFps: f.fps ?? f.na, discarded: f.discardedDelta, exposure: st.exposureMode, focus: st.focusMode, state: t.readyState, muted: t.muted };
}

// ---- Renderer sağlamlığı ----
(() => {
  let last = performance.now();
  setInterval(() => {
    const now = performance.now();
    DM.lagMax = Math.max(DM.lagMax, now - last - 250);
    last = now;
  }, 250);
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) DM.longTasks.push([Date.now(), Math.round(e.duration)]);
      if (DM.longTasks.length > 500) DM.longTasks.splice(0, DM.longTasks.length - 500);
    }).observe({ entryTypes: ['longtask'] });
  } catch {}
  window.addEventListener('webglcontextlost', () => { DM.glLost++; dEvent('webgl-context-lost'); }, true);
  window.addEventListener('offline', () => { DM.offline++; dEvent('net-offline'); });
  window.addEventListener('online', () => dEvent('net-online'));
  document.addEventListener('visibilitychange', () => dEvent('app-visibility', document.visibilityState));
  window.addEventListener('focus', () => dEvent('app-focus'));
  window.addEventListener('blur', () => dEvent('app-blur'));
  navigator.connection?.addEventListener?.('change', () => dEvent('net-info', netInfo()));
})();
const netInfo = () => { const c = navigator.connection; return c ? { type: c.type, effectiveType: c.effectiveType, downlinkMbps: c.downlink, rttMs: c.rtt, saveData: c.saveData } : DiagLib.NA('unsupported', 'navigator.connection yoxdur'); };

// ---- Data kanalı ping: RTT və saat fərqi (iki tərəfin zaman xəttini birləşdirmək üçün) ----
function diagPing() {
  if (!S.admitted || !S.conn?.open) return;
  const t0 = Date.now();
  DM.pings.set(t0, true);
  if (DM.pings.size > 20) DM.pings.delete(DM.pings.keys().next().value);
  send({ type: 'diag-ping', t0 });
}
function onDiagPong(t0, t1) {
  if (!DM.pings.delete(t0)) return;
  const t3 = Date.now();
  DM.dataRttMs = t3 - t0;
  DM.clock.push({ t0, t1, t3 });
  if (DM.clock.length > 20) DM.clock.shift();
}

// ---- Saniyəlik toplama ----
// getStats cavab verməsə toplama donub qalmasın
function statsOf(pc) {
  let timer;
  const late = new Promise((_r, rej) => { timer = setTimeout(() => rej(new Error('getStats 3 san cavab vermədi')), 3000); });
  return Promise.race([pc.getStats(), late]).finally(() => clearTimeout(timer));
}
async function diagCollect() {
  DM.tick++;
  const media = {};
  const reports = new Map();
  try { await collectMedia(media, reports); } catch (e) {
    media.error = DiagLib.NA('failed', e.message);
    if (DM.lastErr !== e.message) { DM.lastErr = e.message; dEvent('diag-collect-error', String(e.message).slice(0, 200)); }
  }
  try { qualityTick(media); } catch (e) { console.warn('quality tick', e); }
  collectRest(media);
  // Bağlantı keyfiyyəti göstəricisi (2 saniyədən bir) — eyni statistika ilə
  if (DM.tick % 2 === 0) pollStats(reports);
}
async function collectMedia(media, reports) {
  if (S.inRoom) {
    // Göstərici (stats.js) gələn paylaşımı üstün tutur — burada da eyni sıra
    for (const [kind, call] of [['cam', S.camCall], ['screen', S.screenIn || S.screenOut]]) {
      const pc = call?.peerConnection;
      if (!pc || pc.connectionState === 'closed') continue;
      trackPc(kind, pc);
      let report;
      try { report = await statsOf(pc); } catch (e) { media[kind] = DiagLib.NA('failed', e.message); continue; }
      reports.set(call, report);
      const cur = DiagLib.extractStats(report.values());
      media[kind] = { dir: kind === 'screen' ? (call === S.screenOut ? 'out' : 'in') : 'both', ...DiagLib.summarize(cur, DM.prev.get(pc)) };
      DM.prev.set(pc, cur);
    }
    if (S.screenStream && DM.capture) {
      const v = S.screenStream.getVideoTracks()[0];
      let settings = {};
      try { settings = v.getSettings(); } catch {}
      const f = trackFps(v, 'capPrev');
      media.capture = { source: DM.capture.source, targetFps: DM.capture.targetFps, settings: { w: settings.width, h: settings.height, fps: settings.frameRate }, caps: DM.capture.caps,
        trackFps: f.fps ?? f.na, discarded: f.discardedDelta, durationSec: Math.round((Date.now() - DM.capture.startedAt) / 1000), restarts: DM.capture.restarts, state: v?.readyState, muted: v?.muted };
    }
    watchRender(el.stageVideo, 'stage');
    watchRender(el.remoteCam, 'remoteCam');
    media.render = { stage: renderStats(el.stageVideo), remoteCam: renderStats(el.remoteCam) };
    media.camera = cameraNow();
    media.dataRttMs = DM.dataRttMs;
    if (DM.tick % 30 === 1) diagPing();
  }
}
function collectRest(media) {
  const cutoff = Date.now() - 60000;
  const lt = DM.longTasks.filter(([t]) => t > cutoff);
  const rnd = {
    lagMs: Math.round(DM.lagMax), longTasks: lt.length, longTaskMs: lt.reduce((a, [, d]) => a + d, 0),
    heapMB: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null, vis: document.visibilityState, focused: document.hasFocus(),
  };
  DM.lagMax = 0;
  const part = { media, rnd, sharing: !!S.screenStream };
  DM.last = { t: Date.now(), ...part };
  if (isDesktop) window.desktop.diag.snap?.(part);
  else { DM.local.push(DM.last); if (DM.local.length > 600) DM.local.shift(); }
}
let diagBusy = false;
setInterval(async () => {
  if (diagBusy) return;
  diagBusy = true;
  try { await diagCollect(); } catch (e) { console.warn('diag collect', e); } finally { diagBusy = false; }
}, 1000);

// ---- Bir dəfəlik məlumat: WebGL renderer, aparat kodlama/dekod imkanları, IPC gecikməsi ----
function rendererInfo() { // eyni anda bir neçə çağırış bir ölçməni gözləyir
  return (DM.info ||= probeRenderer().catch((e) => { DM.info = null; return { webgl: DiagLib.NA('failed', e.message) }; }));
}
async function probeRenderer() {
  const out = {};
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2') || c.getContext('webgl');
    const ext = gl && gl.getExtension('WEBGL_debug_renderer_info');
    out.webgl = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl ? gl.getParameter(gl.RENDERER) : DiagLib.NA('failed', 'WebGL konteksti yaradılmadı');
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch (e) { out.webgl = DiagLib.NA('failed', e.message); }
  const mc = navigator.mediaCapabilities;
  if (mc) {
    const enc = [];
    for (const [name, type] of [['H.264', null], ['VP8', 'video/VP8'], ['VP9', 'video/VP9'], ['AV1', 'video/AV1']]) {
      for (const [w, h, fps] of [[1920, 1080, 30], [1920, 1080, 60]]) {
        try {
          // H.264 profilləri ayrıca yoxlanılır: profilsiz sorğu Windows-da həmişə "proqram" deyir (lib/quality-lib.js)
          const hw = type ? null : await h264Enc(w, h, 8e6, fps);
          if (hw) { enc.push(`${name} ${h}p${fps}: aparat (${hw})`); continue; }
          const r = await mc.encodingInfo({ type: 'webrtc', video: { contentType: type || QualityLib.h264Type(QualityLib.H264_PROFILES[0]), width: w, height: h, bitrate: 8e6, framerate: fps } });
          enc.push(`${name} ${h}p${fps}: ${r.supported ? (r.powerEfficient ? 'aparat' : 'proqram') : 'yox'}`);
        } catch { enc.push(`${name} ${h}p${fps}: ?`); }
      }
    }
    out.encodeCaps = enc.join(' · ');
    const dec = [];
    for (const [name, type] of [['H.264', 'video/mp4; codecs="avc1.640028"'], ['VP9', 'video/webm; codecs="vp09.00.40.08"'], ['AV1', 'video/mp4; codecs="av01.0.08M.08"'], ['HEVC', 'video/mp4; codecs="hvc1.1.6.L120.90"']]) {
      for (const [w, h] of [[1920, 1080], [3840, 2160]]) {
        try {
          const r = await mc.decodingInfo({ type: 'media-source', video: { contentType: type, width: w, height: h, bitrate: 1e7, framerate: 30 } });
          dec.push(`${name} ${h}p: ${r.supported ? (r.powerEfficient ? 'aparat' : 'proqram') : 'yox'}`);
        } catch { dec.push(`${name} ${h}p: ?`); }
      }
    }
    out.decodeCaps = dec.join(' · ');
  } else out.encodeCaps = out.decodeCaps = DiagLib.NA('unsupported', 'mediaCapabilities yoxdur');
  out.netInfo = netInfo();
  if (isDesktop && window.desktop.diag.ping) {
    const t0 = performance.now();
    try { await window.desktop.diag.ping(); out.ipcMs = DiagLib.round(performance.now() - t0, 2); } catch (e) { out.ipcMs = DiagLib.NA('failed', e.message); }
  } else out.ipcMs = DiagLib.NA('unsupported', 'brauzer versiyası');
  out.userAgent = navigator.userAgent;
  out.screen = `${screen.width}x${screen.height} @${devicePixelRatio}x · pəncərə ${innerWidth}x${innerHeight}`;
  return out;
}
