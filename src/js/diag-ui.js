// Synpeer — Diaqnostika paneli: canlı göstəricilər (Aparat, Media, Şəbəkə, YouTube, Electron, Partnyor),
// hesabatın JSON/TXT kimi saxlanması/kopyalanması və partnyorla birləşmiş hesabat (partnyorun razılığı ilə).
// Protokol (data kanalı, yalnız təsdiqli partnyor): diag-sid, diag-ping/pong (saat fərqi), diag-req → diag-ack/diag-deny
// → diag-part (gzip+base64 hissələr). Partnyor cavab verməsə yerli hesabat yenə də hazırlanır.
'use strict';

const DG = {
  open: false, timer: null, tab: 'sum',
  remote: null, remoteStatus: 'istənilməyib', // son alınmış partnyor hesabatı
  req: null, // { id, resolve, parts:[], n, timer }
  incoming: null, // partnyorun sorğusu (razılıq gözləyir)
  allowSession: false, askedAt: 0, // "bu sessiyada həmişə icazə ver"
  sending: false,
  opts: { deep: store.get('wp-diag-deep') !== '0', signIn: store.get('wp-diag-signin') === '1' },
  info: null,
};
const PART = 32000;
const MAX_PARTS = 400; // ~12 MB gzip+base64
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- Hesabatın yığılması ----------
function roomInfo() {
  const sg = window.WPSignal?.status();
  return {
    role: S.role || (S.inRoom ? 'qoşulur' : 'lobby'),
    partner: S.conn?.open ? (S.admitted ? 'bağlı, təsdiqli' : 'bağlı') : 'yox',
    sessionSec: S.peerJoinedAt ? Math.round((Date.now() - S.peerJoinedAt) / 1000) : null,
    signal: { peerjs: sg ? sg.server : DiagLib.NA('unsupported', 'siqnal statusu yoxdur'), relays: sg ? `${sg.relays}/${sg.total}` : null },
    codecPref: preferH264 ? `H.264 (${h264Hw ? `mediaCapabilities: aparat, ${h264Hw}` : 'əl ilə seçilib'})` : 'VP8 (H.264 aparat kimi görünmədi)',
    kinoQuality: filmHD ? '1080p' : '900p',
    share: S.filmShare ? 'Kino' : S.screenStream ? 'ekran' : S.remoteScreen ? 'partnyordan' : 'yox',
    cam: S.camOn, mic: S.micOn, camInitMs: S.camInitMs ?? null,
    calls: { ...DM.pcCount }, msgIn: DM.msgIn, msgOut: DM.msgOut, dataRttMs: DM.dataRttMs,
  };
}
function devLabels() {
  const lab = (kind) => { const t = S.localStream?.getTracks().find((x) => x.kind === kind && x.readyState === 'live' && x.label); return t ? DiagLib.deviceName(t.label) : null; };
  return { camera: lab('video'), mic: lab('audio') };
}
async function localReport(maxSnapshots) {
  DG.info ||= await rendererInfo();
  const base = isDesktop
    ? await window.desktop.diag.report(maxSnapshots).catch((e) => ({ error: DiagLib.NA('failed', e.message) }))
    : { app: { version: 'brauzer', chrome: (navigator.userAgent.match(/Chrome\/([\d.]+)/) || [])[1] }, system: DiagLib.NA('unsupported', 'brauzer versiyası: sistem məlumatı yoxdur'),
      snapshots: DM.local.slice(-(maxSnapshots ?? 600)), latest: DM.local.at(-1) || null, events: DEVENTS.slice(), lines: DIAG.slice() };
  const labels = devLabels();
  const rep = {
    ...base,
    role: S.role || 'lobby',
    renderer: DG.info,
    selfTest: T1.last, // sürət testi (istifadəçi işə salıbsa)
    roomState: roomInfo(), // 'room' açarı təmizləyicidə qadağandır (otaq kodu)
    log: base.log,
    camera: { device: labels.camera, settings: DM.last?.media?.camera, initMs: S.camInitMs ?? null },
    audio: { mic: labels.mic, output: el.stageVideo?.sinkId || 'standart', film: Vol.muted ? 'səssiz' : `${Math.round(volLevel() * 100)}%` },
    counters: { ...(base.counters || {}), glLost: DM.glLost, pc: { ...DM.pcCount }, offline: DM.offline },
  };
  return DiagLib.sanitize(rep, { secrets: diagSecrets() });
}
const diagSecrets = () => { noNames(''); return [S.room, ...seenNames].filter(Boolean); };
async function fullReport() {
  const local = await localReport();
  const clock = DiagLib.clockOffset(DM.clock);
  return { schema: DiagLib.SCHEMA, generatedAt: Date.now(), sessionId: S.diagSid || null, remoteStatus: DG.remoteStatus, clock, local, remote: DG.remote };
}

// ---------- Protokol ----------
// İmtina ilə texniki uğursuzluq ayrılır
const DENY = { no: 'partnyor imtina etdi', busy: 'partnyor hazırda məşğuldur (başqa sorğu)', error: 'partnyorda hesabat hazırlanmadı (xəta)' };
const okId = (x) => typeof x === 'string' && /^[0-9a-f]{8,32}$/.test(x);
function onDiagMsg(d) {
  switch (d.type) {
    case 'diag-sid': if (S.role === 'guest' && okId(d.sid)) S.diagSid = d.sid; break;
    case 'diag-ping': if (Number.isFinite(d.t0)) send({ type: 'diag-pong', t0: d.t0, t1: Date.now() }); break;
    case 'diag-pong': if (Number.isFinite(d.t0) && Number.isFinite(d.t1)) onDiagPong(d.t0, d.t1); break;
    case 'diag-req': if (okId(d.id)) onDiagRequest(d.id); break;
    case 'diag-ack': if (DG.req && d.id === DG.req.id && !DG.req.acked) { DG.req.acked = true; clearTimeout(DG.req.timer); DG.req.timer = setTimeout(() => finishReq('vaxt bitdi (hissələr gəlmədi)'), 120000); setDiagStatus('Partnyor razılaşdı — hesabat göndərilir…'); } break;
    case 'diag-deny': if (DG.req && d.id === DG.req.id) finishReq(['busy', 'error'].includes(d.why) ? DENY[d.why] : DENY.no, ['busy', 'error'].includes(d.why) ? 'failed' : 'inactive'); break;
    case 'diag-part': onDiagPart(d); break;
    default:
  }
}
function onDiagPart(d) {
  const r = DG.req;
  if (!r || !r.acked || d.id !== r.id || (r.n && d.n !== r.n) || !Number.isInteger(d.i) || !Number.isInteger(d.n) || d.n < 1 || d.n > MAX_PARTS || d.i < 0 || d.i >= d.n || typeof d.data !== 'string' || d.data.length > PART + 16) return;
  r.n = d.n;
  if (r.parts[d.i] === undefined) r.got = (r.got || 0) + 1;
  r.parts[d.i] = d.data;
  setDiagStatus(`Partnyorun hesabatı: ${r.got}/${r.n}`);
  if (r.got === r.n) {
    DiagLib.gunzipB64(r.parts.join('')).then((txt) => {
      const rep = JSON.parse(txt);
      if (!rep || typeof rep !== 'object' || Array.isArray(rep)) throw new Error('hesabat formatı yanlışdır');
      const clean = DiagLib.sanitize(rep, { secrets: diagSecrets(), maxLen: 1000, budget: { left: 1500000 } });
      if (DG.req !== r) return; // bu arada bağlantı kəsilib
      DG.remote = clean;
      finishReq('alındı', 'ok');
    }).catch((e) => { if (DG.req === r) finishReq(`xəta: ${e.message}`); });
  }
}
function finishReq(status, kind = 'failed') {
  const ok = kind === 'ok';
  const r = DG.req;
  if (!r) return;
  clearTimeout(r.timer);
  DG.req = null;
  DG.remoteStatus = status;
  if (!ok) DG.remote = DiagLib.NA(kind, status);
  dEvent('diag-remote', status);
  r.resolve(ok);
}
function requestPartner() {
  if (!S.admitted || !S.conn?.open) { DG.remoteStatus = 'partnyor yoxdur'; DG.remote = DiagLib.NA('inactive', 'partnyor bağlı deyil'); return Promise.resolve(false); }
  if (DG.req) return Promise.resolve(false);
  return new Promise((resolve) => {
    const id = randomHex(8);
    DG.req = { id, resolve, parts: [], got: 0, n: 0, acked: false };
    DG.req.timer = setTimeout(() => finishReq('partnyor cavab vermədi'), 65000);
    for (let i = 0; i < 4; i++) setTimeout(diagPing, i * 150); // bir neçə ölçmə — ən kiçik RTT seçilir
    send({ type: 'diag-req', id });
    setDiagStatus('Partnyordan razılıq gözlənilir…');
  });
}
// Partnyor tərəfi: razılıq pəncərəsi (60 san), sonra hesabatı hissələrlə göndər
function onDiagRequest(id) {
  // Eyni anda bir sorğu; təkrar sorğular ən tez 5 saniyədən bir
  if (DG.sending || DG.incoming || Date.now() - DG.askedAt < 5000) return send({ type: 'diag-deny', id, why: 'busy' });
  if (DG.allowSession) return sendMyReport(id);
  DG.incoming = { id, timer: setTimeout(() => answerConsent(false), 60000) };
  el.diagConsentText.textContent = `${S.peerName || 'Partnyor'} diaqnostika hesabatı istəyir: sistem/GPU, media FPS, şəbəkə, YouTube pleyeri göstəriciləri, kamera/mikrofon modelinin adı və Kino-da açdığın saytların domenləri (əvvəlki sessiya daxil). IP, otaq kodu, mesajlar, səhifələrin tam ünvanları, görüntü və səs göndərilmir.`;
  showModal(el.diagConsent);
}
function answerConsent(yes, always = false) {
  const inc = DG.incoming;
  if (!inc) return;
  clearTimeout(inc.timer);
  DG.incoming = null;
  hideModal(el.diagConsent);
  if (always) DG.allowSession = true;
  dEvent('diag-consent', { yes, always });
  DG.askedAt = Date.now(); // imtinadan sonra da 5 san: pəncərə dalbadal açdırıla bilməsin
  if (!yes) return send({ type: 'diag-deny', id: inc.id });
  sendMyReport(inc.id);
}
async function sendMyReport(id) {
  const conn = S.conn; // hesabat yalnız razılıq verilən partnyora gedir
  DG.sending = true;
  DG.askedAt = Date.now();
  send({ type: 'diag-ack', id });
  try {
    const rep = await localReport(900);
    const b64 = await DiagLib.gzipB64(JSON.stringify(rep));
    const parts = DiagLib.chunk(b64, PART);
    if (parts.length > MAX_PARTS) throw new Error('hesabat çox böyükdür');
    for (let i = 0; i < parts.length; i++) {
      if (S.conn !== conn || !conn?.open || !S.admitted) break;
      send({ type: 'diag-part', id, i, n: parts.length, data: parts[i] });
      await sleepMs(110); // data kanalı limiti 40 mesaj/san — digər mesajlara yer qalsın
    }
  } catch (e) { console.warn('diag send', e); if (S.conn === conn) send({ type: 'diag-deny', id, why: 'error' }); }
  DG.sending = false;
}

// Bağlantı bitdi: razılıq, açıq sorğu və razılıq pəncərəsi növbəti partnyora keçmir (alınmış hesabat ixrac üçün qalır)
function diagPeerGone() {
  DG.allowSession = false;
  DG.askedAt = 0;
  DM.pings.clear();
  if (DG.incoming) { clearTimeout(DG.incoming.timer); DG.incoming = null; hideModal(el.diagConsent); }
  if (DG.req) finishReq('partnyorla bağlantı kəsildi');
}
function diagPeerNew() {
  DG.remote = null;
  DG.remoteStatus = 'istənilməyib';
  DM.clock = [];
}

// ---------- Panel ----------
function setDiagStatus(t) { el.diagStatus.textContent = t || ''; }
const fmt = (v, unit = '') => {
  if (v === null || v === undefined || v === '') return '—';
  if (DiagLib.isNA(v)) return `N/A (${v.why || v.na})`;
  if (typeof v === 'object') return Array.isArray(v) ? v.map((x) => fmt(x)).join(', ') : Object.entries(v).filter(([, x]) => x !== undefined && x !== null).map(([k, x]) => `${k}: ${typeof x === 'object' ? JSON.stringify(x) : x}`).join(' · ');
  return `${v}${unit}`;
};
function rows(list) {
  const dl = document.createElement('dl');
  dl.className = 'diag-dl';
  for (const [k, v, unit, warn] of list) {
    const dt = document.createElement('dt'), dd = document.createElement('dd');
    dt.textContent = k; dd.textContent = fmt(v, unit);
    if (warn) dd.classList.add('warn');
    dl.append(dt, dd);
  }
  return dl;
}
const VERDICT_ICON = { bad: '✖', warn: '⚠️', info: 'ℹ️', ok: '✅' };
function sumRows(recent, live) {
  const snaps = Array.isArray(recent) ? recent : [];
  const list = DiagLib.verdict(snaps, { power: live?.system?.power?.source, gpuChoice: live?.gpuChoice })
    .map((r) => [`${VERDICT_ICON[r.level]} ${r.stage}`, `${r.text} (${r.proof})`, '', r.level === 'bad' || r.level === 'warn']);
  for (const [k, x] of Object.entries(DiagLib.fpsTable(snaps))) list.push([`FPS: ${k}`, `orta ${x.med} · ən az ${x.min} · ən çox ${x.max}`]);
  for (const r of T1.last?.runs || []) list.push(['Sürət testi', DiagLib.testLine(r), '', !!r.error || r.fps < r.target * 0.9]);
  if (!T1.last) list.push(['Sürət testi', 'edilməyib — aşağıdakı düymə ilə bu kompüterin video sürətini ölç (~20 san)']);
  const g = live?.gpuChoice;
  if (g && window.desktop?.platform === 'win32') list.push(['Videokart seçimi', `${g.active ? 'güclü videokart istənilib' : 'Windows-un seçimi'}${g.blocked ? ` (${g.blocked})` : ''}${g.restart ? ' — dəyişiklik Synpeer yenidən açılanda işləyəcək' : ''}`]);
  return list;
}
async function renderDiag() {
  if (!DG.open) return;
  let live = null;
  let liveErr = null;
  if (isDesktop) live = await window.desktop.diag.live().catch((e) => { liveErr = DiagLib.NA('failed', e.message); return null; });
  DG.info ||= await rendererInfo();
  const L = live?.latest || DM.last || {};
  const sys = live?.system || {};
  const m = DM.last?.media || {};
  const wh = (x) => (x?.frameWidth ? `${x.frameWidth}x${x.frameHeight}` : '—');
  const yt = L.yt && !L.yt.na ? L.yt : null;
  const clock = DiagLib.clockOffset(DM.clock);
  const so = m.screen?.out?.video, si = m.screen?.in?.video, cap = m.screen?.capture;
  const nv = L.gpu?.nv;
  // Yalnız açıq bölmə qurulur: bir bölmədəki xəta digərlərini dondurmasın
  const tabs = {
    sum: () => sumRows(isDesktop ? live?.recent : DM.local.slice(-30), live),
    hw: () => [
      ['OS', sys.os], ['CPU', sys.cpu?.model], ['CPU yükü / tezlik', `${fmt(L.sys?.cpu)}% · ${fmt(L.win?.mhz)} MHz`], ['RAM', `${fmt(L.sys?.ramUsedPct)}% istifadə · ${fmt(L.sys?.ramFreeMB)} MB boş`],
      ['Qida / enerji', `${fmt(sys.power?.source)} · ${fmt(sys.power?.plan)} · ${fmt(sys.power?.mode)}`], ['ASUS rejimi', `${fmt(sys.asus?.perfMode)} · GPU: ${fmt(sys.asus?.gpuMode)}`],
      ...(Array.isArray(sys.gpus) ? sys.gpus.map((g) => [`GPU${g.chromiumActive ? ' ← Synpeer' : ''}`, `${g.name} · ${g.driver || '?'} · ${g.vramMB ?? '?'} MB`, '', false]) : [['GPU', sys.gpus]]),
      ['ANGLE/GL renderer', sys.chromiumGpu?.glRenderer], ['WebGL', DG.info.webgl], ['Synpeer GPU mühərrikləri', L.gpu?.engines],
      ['NVIDIA (nvidia-smi)', nv && !nv.na ? `GPU ${fmt(nv.util)}% · NVENC ${fmt(nv.enc)}% · NVDEC ${fmt(nv.dec)}% · ${fmt(nv.temp)}°C · ${fmt(nv.powerW)} W · ${fmt(nv.pstate)}` : nv],
      ['WebRTC kodlama (mediaCapabilities)', DG.info.encodeCaps], ['Video dekod', DG.info.decodeCaps], ['Aparat kodlama profilləri (Chromium)', sys.chromiumGpu?.encodeProfiles],
      ['CPU temperaturu', sys.cpuTemp], ['DPC / kəsilmə vaxtı', L.win ? `${fmt(L.win.dpcPct)}% / ${fmt(L.win.irqPct)}%` : undefined],
    ],
    media: () => [
      ...(m.error ? [['Ölçmə xətası', m.error, '', true]] : []), ...(m.screen?.na ? [['Paylaşım statistikası', m.screen, '', true]] : []),
      ['Paylaşım', cap || m.capture ? `${m.capture?.source || '?'} · ${fmt(m.capture?.settings)}` : 'yoxdur'],
      ['Tutma FPS (track) → kodlayıcıya gələn', m.capture ? `${fmt(m.capture.trackFps)} → ${fmt(cap?.capFps ?? cap?.fps)}` : undefined, '', m.capture && m.capture.trackFps < 24],
      ['Seçilmiş ölçü', m.quality ? `${m.quality.h}p · ${m.quality.fps} fps · pillə ${m.quality.step} · dəyişmə ${m.quality.changes} · ən çox ${m.quality.maxKbps} kbps${m.quality.why ? ` · ${m.quality.why}` : ''}` : undefined, '', m.quality?.step > 0],
      ['Kodlayıcı', so ? `${so.encoderImplementation ?? 'N/A'} · ${so.codec ?? '?'} · ${so.powerEfficientEncoder === true ? 'aparat' : so.powerEfficientEncoder === false ? 'proqram' : '?'}` : undefined, '', so?.powerEfficientEncoder === false],
      ['Kodlama / göndərilən FPS', so ? `${fmt(so.encFps)} / ${fmt(so.sentFps)}` : undefined, '', so && so.encFps < 24],
      ['Kodlanan ölçü · bitrate', so ? `${wh(so)} · ${fmt(so.kbps)} kbps (hədəf ${so.targetBitrate ? Math.round(so.targetBitrate / 1000) : '—'})` : undefined],
      ['Məhdudiyyət səbəbi', so?.qualityLimitationReason, '', so && so.qualityLimitationReason && so.qualityLimitationReason !== 'none'], ['Kodlama vaxtı/kadr', so?.encMs, ' ms'],
      ['Dekoder', si ? `${si.decoderImplementation ?? 'N/A'} · ${si.codec ?? '?'} · ${si.powerEfficientDecoder === true ? 'aparat' : si.powerEfficientDecoder === false ? 'proqram' : '?'}` : undefined],
      ['Alınan → dekod → ekranda FPS', si ? `${fmt(si.recvFps)} → ${fmt(si.decFps)} → ${fmt(m.render?.stage?.fps)}` : undefined, '', si && si.decFps < 24],
      ['Gələn ölçü · atılan · donma', si ? `${wh(si)} · ${fmt(si.dropFps)}/san · ${fmt(si.freezeCount)} (${fmt(si.totalFreezesDuration)} san)` : undefined],
      ['Kamera (mən)', m.camera], ['Partnyorun kamerası', m.cam?.in?.video ? `${wh(m.cam.in.video)} · ${fmt(m.cam.in.video.decFps)} fps · ${m.cam.in.video.codec}` : undefined],
      ['Gedən kamera', m.cam?.out?.video ? `${wh(m.cam.out.video)} · ${fmt(m.cam.out.video.encFps)} fps · ${m.cam.out.video.encoderImplementation ?? 'N/A'} · ${m.cam.out.video.qualityLimitationReason}` : undefined],
      ['Gələn səs', m.cam?.in?.audio ? `${m.cam.in.audio.codec} · itki ${fmt(m.cam.in.audio.loss)}% · gizlədilmiş ${fmt(m.cam.in.audio.concealPct)}%` : undefined],
    ],
    net: () => [
      ...['cam', 'screen'].filter((k) => m[k]?.net).map((k) => [`${k === 'cam' ? 'Kamera' : 'Paylaşım'} bağlantısı`, `${m[k].net.state} · ${m[k].net.local}/${m[k].net.remote} · ${m[k].net.proto || '?'} · RTT ${fmt(m[k].net.rttMs)} ms · çıxış ${fmt(m[k].net.outKbps)} / mövcud ${fmt(m[k].net.availOutKbps)} kbps`]),
      ['Data kanalı RTT', DM.dataRttMs, ' ms'], ['Wi-Fi', L.sys?.wifi || sys.net?.wifi], ['Adapter', sys.net?.adapter], ['navigator.connection', DG.info.netInfo], ['DNS (signal server)', L.sys?.dnsMs, ' ms'],
    ],
    yt: () => (yt ? [
      ['Video', `${L.yt.vw}x${L.yt.vh} · ${L.yt.quality ?? '?'} · ${L.yt.paused ? 'dayanıb' : 'oynayır'} · t=${fmt(L.yt.t)}`],
      ['Bufer irəlidə', L.yt.ahead, ' san', L.yt.ahead !== null && L.yt.ahead < 3], ['Göstərilən FPS (rVFC)', L.yt.presentedFps], ['Kadrlar: cəmi / atılan', `${fmt(L.yt.total)} / ${fmt(L.yt.dropped)}`],
      ['waiting / stalled', `${fmt(L.yt.waiting)} / ${fmt(L.yt.stalled)} · gözləmə ${fmt(L.yt.waitMs)} ms`], ['readyState / networkState', `${L.yt.rs} / ${L.yt.ns}`],
      ['Səhifə görünməsi', `${L.yt.vis} (dəyişmə ${fmt(L.yt.visChanges)})`], ['Pleyer vəziyyəti / xəta', `${fmt(L.yt.ytState)} / ${fmt(L.yt.why)}`], ['Stats for nerds', L.yt.nerds], ['Bərpalar', live?.counters?.heal],
    ] : [['Pleyer', L.yt || 'Kino açıq deyil və ya video tapılmadı'], ['Bərpalar', live?.counters?.heal]]),
    app: () => [
      ...Object.entries(L.proc || {}).map(([k, p]) => [`proses: ${k}`, `CPU ${fmt(p.cpu)}% · RAM ${Math.round((p.memKB || 0) / 1024)} MB`]),
      ['Event-loop gecikməsi', L.rnd?.lagMs ?? DM.last?.rnd?.lagMs, ' ms'], ['Uzun tapşırıqlar (son dəq)', DM.last?.rnd?.longTasks], ['JS heap', DM.last?.rnd?.heapMB, ' MB'],
      ['IPC gecikməsi', DG.info.ipcMs, ' ms'], ['Pəncərələr', live?.windows], ['Çökmələr / GPU prosesi düşməsi', live ? `${live.counters.crashes} / ${live.counters.gpuGone}` : undefined],
    ],
    peer: () => [
      ['Partnyor', roomInfo().partner], ['Anonim sessiya ID', S.diagSid], ['Saat fərqi', clock ? `${clock.offset} ms (RTT ${clock.rtt} ms)` : undefined],
      ['Partnyor hesabatı', DG.remoteStatus], ['Partnyor: kodlayıcı/dekoder (son)', DG.remote && !DG.remote.na ? (() => { const pm = DG.remote.latest?.media?.screen; return pm ? `${pm.out?.video?.encoderImplementation ?? pm.in?.video?.decoderImplementation ?? '?'} · ${pm.out?.video?.encFps ?? pm.in?.video?.decFps ?? '?'} fps` : 'paylaşım yox'; })() : undefined],
      ['Partnyor: GPU-lar', DG.remote && !DG.remote.na && Array.isArray(DG.remote.system?.gpus) ? DG.remote.system.gpus.map((g) => `${g.name}${g.chromiumActive ? ' ←' : ''}`) : undefined],
    ],
  };
  el.diagPeer.disabled = !S.admitted || !!DG.req; // panel açıq ikən partnyor gələ və gedə bilər
  let list;
  try { list = tabs[DG.tab](); } catch (e) { list = [['Bölmə göstərilmədi', DiagLib.NA('failed', e.message), '', true]]; }
  if (!isDesktop && ['hw', 'app', 'yt'].includes(DG.tab)) list.unshift(['Qeyd', 'brauzer versiyası: sistem, proses və Kino ölçmələri yalnız quraşdırılmış tətbiqdə var']);
  if (liveErr) list.unshift(['Sistem ölçmələri', liveErr, '', true]);
  el.diagBody.replaceChildren(rows(list));
  for (const b of el.diagTabs.querySelectorAll('button')) b.setAttribute('aria-selected', String(b.dataset.tab === DG.tab));
}
function openDiag() {
  DG.open = true;
  togglePop(null, null, false);
  el.diagDeep.checked = DG.opts.deep;
  el.diagSignIn.checked = DG.opts.signIn;
  el.diagDeep.disabled = el.diagSignIn.disabled = !isDesktop;
  el.diagPeer.disabled = !S.admitted;
  el.gpuOpt.classList.toggle('hidden', window.desktop?.platform !== 'win32');
  if (isDesktop) window.desktop.diag.live().then((l) => { el.gpuHigh.checked = l?.gpuChoice?.mode === 'auto' && !l.gpuChoice.blocked; }).catch(() => {});
  showModal(el.diagPanel);
  renderDiag();
  clearInterval(DG.timer);
  let busy = false;
  DG.timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try { await renderDiag(); } catch (e) { setDiagStatus(`Panel xətası: ${e.message}`); } finally { busy = false; }
  }, 1000);
}
function closeDiag() {
  DG.open = false;
  clearInterval(DG.timer);
  hideModal(el.diagPanel);
}
async function exportReport(kind, copy = false) {
  setDiagStatus('Hesabat hazırlanır…');
  try {
    const rep = await fullReport();
    // Köhnə jurnal da eyni qaydada təmizlənir (sətir-sətir; xəta mətnlərində IP/ünvan ola bilər)
    const legacy = (await diagReport().catch((e) => `N/A (failed: ${e.message})`)).split('\n').map((l) => DiagLib.scrubString(l, { secrets: diagSecrets() })).join('\n');
    const content = kind === 'json' ? JSON.stringify(rep, null, 1) : `${DiagLib.toText(rep)}\n\n==================== Köhnə qısa hesabat və jurnal ====================\n${legacy}`;
    if (copy) { await navigator.clipboard.writeText(content); setDiagStatus('Kopyalandı ✓ — indi göndər'); return content; }
    if (isDesktop) {
      const name = await window.desktop.diag.save(kind, content);
      setDiagStatus(name ? `Saxlanıldı: ${name}` : 'Ləğv edildi');
    } else {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([content], { type: kind === 'json' ? 'application/json' : 'text/plain' }));
      a.download = `synpeer-diaq.${kind}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      setDiagStatus('Yükləndi');
    }
    return content;
  } catch (e) { setDiagStatus(`Alınmadı: ${e.message}`); return null; }
}

el.diagBtn.onclick = openDiag;
el.diagClose.onclick = closeDiag;
el.diagTabs.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-tab]');
  if (b) { DG.tab = b.dataset.tab; renderDiag(); }
});
el.diagJson.onclick = () => exportReport('json');
el.diagTxt.onclick = () => exportReport('txt');
el.diagCopy.onclick = () => exportReport('txt', true);
el.diagPeer.onclick = async () => {
  el.diagPeer.disabled = true;
  const ok = await requestPartner();
  setDiagStatus(ok ? 'Partnyorun hesabatı alındı — indi saxla və ya kopyala (birləşmiş hesabat)' : `Partnyor: ${DG.remoteStatus} — yerli hesabat yenə də hazırdır`);
  el.diagPeer.disabled = !S.admitted;
  renderDiag();
};
const sendDiagOpts = () => { if (isDesktop) window.desktop.diag.opts(DG.opts).catch((e) => { dEvent('diag-opts-failed', e.message); setDiagStatus(`Ayar tətbiq olunmadı: ${e.message}`); }); };
const applyDiagOpts = () => {
  DG.opts = { deep: el.diagDeep.checked, signIn: el.diagSignIn.checked };
  store.set('wp-diag-deep', DG.opts.deep ? '1' : '0');
  store.set('wp-diag-signin', DG.opts.signIn ? '1' : '0');
  sendDiagOpts();
};
el.gpuHigh.onchange = async () => {
  try {
    const g = await window.desktop.diag.gpuMode(el.gpuHigh.checked ? 'auto' : 'default');
    setDiagStatus(g.restart ? 'Yadda saxlanıldı — Synpeer-i bağlayıb yenidən aç' : 'Yadda saxlanıldı');
  } catch (e) { setDiagStatus(`Alınmadı: ${e.message}`); }
};
el.diagTest.onclick = async () => {
  el.diagTest.disabled = true;
  DG.tab = 'sum';
  try { await selfTest(setDiagStatus); setDiagStatus('Sürət testi bitdi ✓'); } catch (e) { setDiagStatus(`Test alınmadı: ${e.message}`); }
  el.diagTest.disabled = false;
  renderDiag();
};
el.diagDeep.onchange = applyDiagOpts;
el.diagSignIn.onchange = applyDiagOpts;
el.diagConsentYes.onclick = () => answerConsent(true);
el.diagConsentAlways.onclick = () => answerConsent(true, true);
el.diagConsentNo.onclick = () => answerConsent(false);
sendDiagOpts();
