// Synpeer — Bağlantı keyfiyyəti: ping, bitrate, fps, paket itkisi
'use strict';

// Bağlantı keyfiyyəti
// =====================================================================
const prevStats = new Map();
// diag-media.js hər saniyə bütün bağlantıların getStats nəticəsini toplayır və 2 saniyədən bir bura verir
let lastReports = null;
function pollStats(reports = lastReports) { // arqumentsiz (popover açılanda): son nəticə dərhal göstərilir
  lastReports = reports;
  if (!S.inRoom || document.hidden) return;
  const call = S.screenIn || S.screenOut || S.camCall;
  const pc = call?.peerConnection;
  if (!S.admitted || !pc || pc.connectionState === 'closed') return setQuality(null);
  const report = reports?.get(call);
  if (!report) return;

  let pair = null;
  report.forEach((r) => { if (r.type === 'transport' && r.selectedCandidatePairId) pair = report.get(r.selectedCandidatePairId); });
  if (!pair) report.forEach((r) => { if (!pair && r.type === 'candidate-pair' && r.state === 'succeeded' && r.nominated) pair = r; });
  const local = pair && report.get(pair.localCandidateId);
  const remote = pair && report.get(pair.remoteCandidateId);

  // İstiqamət qarışmasın: paylaşanda göndərilən, qalan hallarda (partnyorun ekranı/kamerası) gələn video
  let v = null;
  const bytesOf = (x) => x?.bytesReceived ?? x?.bytesSent ?? 0;
  const pickDir = (type) => report.forEach((r) => {
    if (r.type === type && r.kind === 'video' && bytesOf(r) > 0 && (!v || bytesOf(r) > bytesOf(v))) v = r;
  });
  pickDir(call === S.screenOut ? 'outbound-rtp' : 'inbound-rtp');
  if (!v && call === S.camCall) pickDir('outbound-rtp'); // partnyordan görüntü gəlmirsə — öz kameram

  let kbps = null, loss = null;
  if (v) {
    const key = `${call.connectionId}:${v.id}`;
    const bytes = bytesOf(v);
    const prev = prevStats.get(key);
    if (prev && v.timestamp === prev.ts) ({ kbps, loss } = prev); // eyni ölçmə (popover açıldı): hesablanmış dəyər qalır
    else if (prev && v.timestamp > prev.ts) {
      kbps = ((bytes - prev.bytes) * 8) / ((v.timestamp - prev.ts) / 1000) / 1000;
      if (v.type === 'inbound-rtp') {
        const lost = (v.packetsLost ?? 0) - prev.lost;
        const got = (v.packetsReceived ?? 0) - prev.got;
        loss = lost + got > 0 ? (100 * Math.max(0, lost)) / (lost + got) : 0;
      }
    }
    prevStats.set(key, { bytes, ts: v.timestamp, lost: v.packetsLost ?? 0, got: v.packetsReceived ?? 0, kbps, loss });
    if (prevStats.size > 20) prevStats.delete(prevStats.keys().next().value);
  }

  const codec = v?.codecId && report.get(v.codecId)?.mimeType?.split('/')[1];
  const hw = v?.powerEfficientEncoder ?? v?.powerEfficientDecoder;
  if (v?.type === 'outbound-rtp' && call === S.screenOut) watchShareQuality(v);
  const rtt = pair?.currentRoundTripTime != null ? Math.round(pair.currentRoundTripTime * 1000) : null;
  let level = 'none';
  if (rtt != null) {
    const l = loss ?? 0;
    level = rtt < 120 && l < 1 ? 'good' : rtt < 300 && l < 4 ? 'ok' : 'poor';
  }
  setQuality({
    level, rtt, kbps, loss,
    relay: [local, remote].some((c) => c?.candidateType === 'relay'),
    fps: v?.framesPerSecond, w: v?.frameWidth, h: v?.frameHeight,
    dir: v?.type === 'outbound-rtp' ? 'out' : 'in',
    limit: v?.qualityLimitationReason && v.qualityLimitationReason !== 'none' ? v.qualityLimitationReason : null,
    codec: codec ? `${codec}${hw === true ? ' · aparat (GPU)' : hw === false ? ' · proqram' : ''}` : null,
  });
}

// Paylaşan tərəfə: keyfiyyət 10+ san aşağı qalırsa, səbəbi və nə etmək lazım olduğu bir dəfə yazılır
function watchShareQuality(v) {
  const src = S.screenStream?.getVideoTracks()[0]?.getSettings();
  const reason = v.qualityLimitationReason;
  const low = src?.height && v.frameHeight && v.frameHeight < src.height * 0.6 && (reason === 'cpu' || reason === 'bandwidth');
  S.lowQ = low ? (S.lowQ || 0) + 1 : 0;
  if (S.lowQ < 5 || S.lowQWarned) return;
  S.lowQWarned = true;
  const size = `${v.frameWidth}×${v.frameHeight}`;
  sys(reason === 'cpu'
    ? `⚠️ Film partnyora ${size} gedir: kompüter görüntünü kodlamağa çatdırmır. Ağır proqramları bağla, noutbuku elektrikə qoş.`
    : `⚠️ Film partnyora ${size} gedir: internet sürəti çatmır. 5 GHz Wi-Fi və ya kabel daha yaxşıdır, başqa yükləmələri dayandır.`, 'warn');
}

let lastQualityLog = 'yoxdur'; // başlanğıcda "yoxdur" yazılmasın
function setQuality(q) {
  const labels = { good: 'Əla', ok: 'Orta', poor: 'Zəif', none: '—' };
  const level = q?.level || 'none';
  // Jurnala yalnız dəyişiklik yazılır (səviyyə, birbaşa/relay, kodek, məhdudiyyət)
  const qlog = q ? `${level} ${q.relay ? 'relay' : 'p2p'} ${q.dir === 'out' ? 'göndərilən' : 'gələn'} ${q.codec || ''} ${q.limit || ''}`.trim() : 'yoxdur';
  if (qlog !== lastQualityLog) {
    lastQualityLog = qlog;
    diag('keyfiyyət:', qlog, q ? `${q.rtt ?? '?'} ms, ${q.w || 0}x${q.h || 0}@${Math.round(q.fps || 0)}, ${Math.round(q.kbps || 0)} kbps, itki ${q.loss != null ? q.loss.toFixed(1) : '?'}%` : '');
  }
  el.qualityBars.className = `bars q-${level}`;
  el.qualityLabel.textContent = q?.rtt != null ? `${q.rtt} ms` : '—';
  el.qualityBtn.title = `Bağlantı keyfiyyəti: ${labels[level]}`;
  const rows = q ? [
    ['Keyfiyyət', labels[level]],
    ['Bağlantı', q.relay ? 'Relay (TURN)' : 'Birbaşa (P2P)'],
    ['Ping', q.rtt != null ? `${q.rtt} ms` : '—'],
    [q.dir === 'out' ? 'Göndərilir' : 'Qəbul edilir', q.w ? `${q.w}×${q.h}${q.fps ? ` · ${Math.round(q.fps)} fps` : ''}` : '—'],
    ['Bitrate', q.kbps != null ? (q.kbps >= 1000 ? `${(q.kbps / 1000).toFixed(1)} Mbps` : `${Math.round(q.kbps)} kbps`) : '—'],
  ] : [['Vəziyyət', 'Partner bağlı deyil']];
  if (q?.loss != null) rows.push(['Paket itkisi', `${q.loss.toFixed(1)}%`]);
  if (q?.codec) rows.push(['Kodek', q.codec]);
  if (q?.limit) rows.push(['Məhdudiyyət', { bandwidth: 'İnternet sürəti', cpu: 'Prosessor', other: 'Digər' }[q.limit] || q.limit]);
  el.qualityList.replaceChildren(...rows.flatMap(([k, v]) => [
    Object.assign(document.createElement('dt'), { textContent: k }),
    Object.assign(document.createElement('dd'), { textContent: v }),
  ]));
}
