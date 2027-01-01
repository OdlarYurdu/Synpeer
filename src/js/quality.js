// Synpeer — Paylaşımın keyfiyyət tənzimləyicisi: saniyəlik statistikaya baxıb ölçünü pillə-pillə dəyişir
// (məntiq: lib/quality-lib.js). FPS qorunur; ölçü 540p-dən aşağı yalnız internet çox zəif olanda düşür.
// Partnyorun dekoderi çatdırmırsa, o tərəf bunu 'vq' mesajı ilə bildirir (yalnız iki ədəd: alınan və açılan fps).
'use strict';

const Q = { ctl: null, pc: null, base: null, key: '', film: false, rx: null, rxAt: 0, why: null, lowSince: 0, soft: false, warned: false, changes: 0, busy: false, filmFps: 30, native: null, fpsBusy: false, rate: null };
const shareFps = () => (store.get('wp-fps') === '60' ? 60 : 30); // istifadəçinin icazə verdiyi ən çox
const captureFps = (film = S.filmShare) => (film ? Q.filmFps : shareFps());

// Kino 30 FPS ilə tutulur; 60 yalnız istifadəçi icazə veribsə və videonun özü 60 FPS-dirsə (main/media.js ölçür).
// Tutmanın sürəti paylaşım dayanmadan dəyişir.
async function filmFpsSync(videoFps, rate) {
  Q.native = rate > 0 ? rate : null; // filmin öz kadr sürəti (24, 25, 30…); bilinmirsə, tutma sürətinə baxılır
  const track = S.filmShare && S.screenStream?.getVideoTracks()[0];
  const want = videoFps === 60 ? shareFps() : 30;
  if (!track || Q.fpsBusy || want === Q.filmFps) return;
  Q.fpsBusy = true;
  try {
    await track.applyConstraints({ ...track.getConstraints(), frameRate: { ideal: want, max: want } });
    if (S.screenStream?.getVideoTracks()[0] !== track) return; // bu arada paylaşım dəyişib
    Q.filmFps = want;
    if (DM.capture) DM.capture.targetFps = want;
    dEvent('film-fps', { fps: want });
    if (Q.pc && Q.base) qualityLadder(Q.base.w, Q.base.h, true);
  } catch (e) { dEvent('film-fps', { failed: e.name }); } finally { Q.fpsBusy = false; }
}

function qualityStart(pc) {
  if (Q.pc === pc) return;
  const s = S.screenStream?.getVideoTracks()[0]?.getSettings() || {};
  Object.assign(Q, { pc, film: S.filmShare, base: null, key: '', rx: null, rxAt: 0, why: null, lowSince: 0, soft: false, changes: 0, rate: QualityLib.bitrate() });
  qualityLadder(s.width || (filmHD ? 1920 : 1600), s.height || (filmHD ? 1080 : 900));
}
function qualityStop() { Q.ctl = Q.pc = Q.base = null; Q.key = ''; }

function qualityLadder(w, h, fpsOnly = false) {
  const cur = Q.ctl?.rung, index = Q.ctl?.index;
  Q.base = { w, h };
  Q.key = `${w}x${h}`;
  const rungs = QualityLib.ladder(w, h, captureFps());
  const first = QualityLib.startIndex(rungs, { hw: preferH264, cores: navigator.hardwareConcurrency });
  let i = first;
  // Paylaşılan pəncərə ölçüsünü və ya film kadr sürətini dəyişib: tapılmış pillə (hündürlük) saxlanılır
  if (cur) i = QualityLib.reindex(rungs, cur, { index, start: i, hw: preferH264, fpsOnly });
  Q.ctl = QualityLib.controller(rungs, i, Q.ctl?.goalIn(rungs, first) ?? null);
  qualityRate();
  qualityApply();
}

// 1080p-nin bitrate həddi 8 Mbit/s-dir; aparat H.264-də ölçülmüş internetə görə 11, sonra 14-ə qalxır (lib/quality-lib.js). true — hədd dəyişib
const qualityRate = (avail) => Q.rate.tick(Q.ctl.rung, { hw: preferH264 && !!h264Hw, avail }, performance.now()) !== null;

async function qualityApply() {
  const pc = Q.pc, r = Q.ctl?.rung;
  const sender = pc?.getSenders().find((x) => x.track?.kind === 'video');
  if (!sender || !r) return;
  try {
    const p = sender.getParameters();
    if (!p.encodings?.length) return;
    p.encodings[0].maxBitrate = Q.rate.kbps * 1000;
    p.encodings[0].maxFramerate = r.fps;
    p.encodings[0].scaleResolutionDownBy = Math.max(1, r.scale);
    // Uyğunlaşmanı yalnız biz edirik: Chromium özü ölçünü 144p-yə qədər, 'maintain-resolution' rejimində isə FPS-i salardı
    p.degradationPreference = 'maintain-framerate-and-resolution';
    await sender.setParameters(p).catch((e) => {
      if (e.name !== 'TypeError') throw e; // köhnə brauzer bu dəyəri tanımır
      return sender.setParameters({ ...p, degradationPreference: 'maintain-resolution' });
    });
  } catch (e) { if (pc.connectionState !== 'closed') console.warn('quality:', e); }
}

// Partnyordan: onun aldığı və aça bildiyi kadr sürəti
function onPeerVq(d) {
  const ok = (x) => Number.isFinite(x) && x >= 0 && x <= 240;
  if (!S.screenOut || !ok(d.r) || !ok(d.d)) return;
  Q.rx = { recv: d.r, dec: d.d };
  Q.rxAt = Date.now();
}

// diag-media.js hər saniyə çağırır (ayrıca getStats sorğusu yoxdur)
function qualityTick(media) {
  const sc = media.screen;
  if (!sc || sc.na) return;
  if (sc.dir === 'in') {
    const v = sc.in?.video;
    if (DM.tick % 2 === 0 && Number.isFinite(v?.recvFps) && Number.isFinite(v?.decFps)) send({ type: 'vq', r: v.recvFps, d: v.decFps });
    return;
  }
  const pc = S.screenOut?.peerConnection;
  if (!Q.ctl || !pc || Q.pc !== pc) return;
  const cap = sc.capture, out = sc.out?.video;
  if (cap?.w > 0 && cap?.h > 0 && `${cap.w}x${cap.h}` !== Q.key) { qualityLadder(cap.w, cap.h); return; }
  const m = {
    cap: cap?.capFps, sent: out?.sentFps, encMs: out?.encMs, limit: out?.qualityLimitationReason, avail: sc.net?.availOutKbps,
    rx: Q.rx && Date.now() - Q.rxAt < 5000 ? Q.rx : null, playing: Q.film && !!M.st && !M.st.paused, film: Q.film ? Q.native : null,
  };
  const now = performance.now();
  const ch = Q.ctl.tick(m, now);
  if (ch) {
    Q.changes++;
    if (ch.why !== 'recovered' && ch.why !== 'no-gain') { Q.why = ch.why; Q.soft = !!ch.soft; } // son həqiqi səbəb qalır
    const r = Q.ctl.rung;
    qualityRate();
    dEvent('quality-step', { h: Math.round(r.h), fps: r.fps, why: ch.why, m });
    qualityApply();
    if (ch.why === 'no-gain' && !Q.warned) {
      Q.warned = true;
      sys('⚠️ Film az kadrla gedir və görüntünü kiçiltmək kömək etmir: videokart və ya prosessor başqa işlə doludur. Ağır proqramları bağla; səbəb Diaqnostika → Nəticə-dədir.', 'warn');
    }
  }
  if (qualityRate(m.avail)) { dEvent('quality-rate', { kbps: Q.rate.kbps, avail: m.avail }); qualityApply(); }
  const r = Q.ctl.rung;
  media.quality = { h: Math.round(r.h), fps: r.fps, maxKbps: Q.rate.kbps, step: Q.ctl.index, why: Q.why, changes: Q.changes, src: Q.key, rx: m.rx };
  // Keyfiyyət 15 san-dən çox aşağıdırsa, səbəb və çarə bir dəfə yazılır. Film yenicə başlayıbsa, internet təxmini
  // düzəlsin deyə 1 dəqiqə gözlənilir: yaxşı internetdə "sürət çatmır" yazılmasın
  const low = Q.ctl.index > 0 && r.h <= 560;
  if (!low) { Q.lowSince = 0; return; }
  Q.lowSince ||= now;
  if (Q.warned || now - Q.lowSince < (Q.soft ? 60000 : 15000)) return;
  Q.warned = true;
  const size = `${Math.round(r.h)}p`;
  sys({
    network: `⚠️ Film ${size} gedir: internet sürəti çatmır. 5 GHz Wi-Fi və ya kabel daha yaxşıdır, başqa yükləmələri dayandır.`,
    receiver: `⚠️ Film ${size} gedir: partnyorun kompüteri daha böyük görüntünü çatdırmır. Orada ağır proqramları bağlamaq kömək edər.`,
  }[Q.why] || `⚠️ Film ${size} gedir: bu kompüter daha böyük görüntünü çatdırmır. Ağır proqramları bağla, noutbuku elektrikə qoş.`, 'warn');
}
