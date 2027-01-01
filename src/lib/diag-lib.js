// Synpeer — Diaqnostika kitabxanası (təmiz funksiyalar): həssas məlumatın təmizlənməsi, WebRTC
// statistikasının çıxarılması, saat fərqi, iki tərəfin hesabatının birləşdirilməsi, mətn hesabatı.
// Həm pəncərədə (<script>, window.DiagLib), həm main prosesdə (require) işləyir; Node testləri də bunu yoxlayır.
'use strict';
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DiagLib = api;
})(typeof self !== 'undefined' ? self : this, () => {
  // ---------------------------------------------------------------------------
  // Ölçülə bilməyən göstəricilər: uydurma rəqəm yox, səbəbi ilə "N/A".
  //   unsupported — bu platforma/API bunu vermir;  failed — ölçmə cəhdi xəta verdi;
  //   inactive — hazırda yoxdur (məs. paylaşım getmir)
  // ---------------------------------------------------------------------------
  const NA = (kind, why) => ({ na: kind, why: String(why || '').slice(0, 200) });
  const isNA = (x) => !!x && typeof x === 'object' && typeof x.na === 'string';
  const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
  const round = (x, d = 1) => (num(x) === null ? null : Math.round(x * 10 ** d) / 10 ** d);

  // ---------------------------------------------------------------------------
  // Təmizləmə: IP, e-poçt, tam URL (yalnız domen qalır), MAC, otaq kodu, token/açarlar, istifadəçi qovluğu.
  // Açar adı da yoxlanılır: bu adlı sahələr ümumiyyətlə atılır.
  // ---------------------------------------------------------------------------
  const DENY_KEYS = /^(ip|ips|address|relatedaddress|url|href|ssid|bssid|mac|macaddress|email|token|room|roomcode|candidate|sdp|usernamefragment|password|privatekey|nsec|cookie|clipboard|message|text|msg|body|username|user|hostname)$/i;
  const VERSIONISH = /version|driver|build|chrome|electron|node|release|^os$/i;
  const RE = {
    url: /\b[a-z][a-z0-9+.-]{1,15}:\/\/([^\s/"'<>?#]+)[^\s"'<>]*/gi,
    // sxemsiz ünvan (youtube.com/watch?v=…): yalnız domen qalır
    bareUrl: /\b((?:[a-z0-9-]{1,63}\.){1,6}[a-z]{2,24})\/[^\s"'<>]*/gi,
    v4mapped: /::ffff:(?:\d{1,3}\.){3}\d{1,3}/gi,
    email: /[\w.+-]{1,64}@[\w-]+(?:\.[\w-]+)+/g,
    mac: /\b(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}\b/gi,
    ipv4: /\b(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}\b/g,
    ipv6ish: /(?<![0-9a-f:])[0-9a-f]{0,4}(?::[0-9a-f]{0,4}){2,8}(?:%\w+)?/gi, // sərhədli: xətti vaxt
    room: /wparty-v1-[a-z0-9-]+/g,
    nostr: /\b(?:nsec|npub|note|nprofile|nevent|naddr)1[02-9ac-hj-np-z]{20,}\b/g,
    hex: /\b[a-f0-9]{32,}\b/gi,
    jwt: /\beyJ[\w-]{5,}\.[\w-]{5,}\.[\w-]{5,}/g,
    winUser: /([A-Za-z]:[\\/]+Users[\\/]+)[^\\/"'\r\n]+/gi, // adda boşluq ola bilər
    nixUser: /(\/(?:home|Users)\/)[^/\s"']+/g,
  };
  function isIPv6(s) {
    const core = s.replace(/%\w+$/, '');
    const parts = core.split(':');
    if (!/[0-9a-f]/i.test(core.replace(/:/g, ''))) return false;
    return parts.length === 8 || (core.includes('::') && parts.length >= 3);
  }
  // Adlar/otaq kodu: 3+ simvol — hər yerdə (şəkilçi ilə də: "Ayanın"); daha qısa — yalnız ayrıca söz kimi,
  // yoxsa "Al" adı "Alındı" sözünü də pozardı
  function hideNames(text, names, mark = '…') {
    let out = String(text);
    for (const n of [...(names || [])].filter((x) => typeof x === 'string' && x.trim()).sort((a, b) => b.length - a.length)) {
      out = n.length >= 3 ? out.split(n).join(mark)
        : out.replace(new RegExp(`(?<![\\p{L}\\p{N}])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'gu'), mark);
    }
    return out;
  }
  function scrubString(s, opts = {}) {
    let out = String(s);
    const max = opts.maxLen || 4000;
    if (out.length > max) out = out.slice(0, max) + '…';
    if (opts.secrets?.length) out = hideNames(out, opts.secrets);
    out = out.replace(RE.v4mapped, '[ip]').replace(RE.url, (_m, host) => host.replace(/^[^@]*@/, ''))
      .replace(RE.bareUrl, '$1')
      .replace(RE.email, '[email]')
      .replace(RE.room, 'wparty-v1-…')
      .replace(RE.nostr, '[nostr]')
      .replace(RE.jwt, '[token]')
      .replace(RE.hex, '[hex]')
      .replace(RE.mac, '[mac]')
      .replace(RE.winUser, '$1…')
      .replace(RE.nixUser, '$1…')
      .replace(RE.ipv6ish, (m) => (isIPv6(m) ? '[ip]' : m));
    if (!opts.versionKey) out = out.replace(RE.ipv4, '[ip]');
    return out;
  }
  // Kamera/mikrofonun adı: şəxsi cihazlarda sahibinin adı olur ("Ayanın AirPods-u", "Ayan's iPhone Camera") — yalnız məhsulun
  // adı qalır; tanınmayan Bluetooth cihazının adı ümumiyyətlə yazılmır. Marka tanınırsa, yalnız marka qalır
  const PRODUCT = /AirPods(?: Pro| Max)?|(?:Galaxy |Pixel |Redmi |Mi )?Buds(?: ?(?:Pro|Live|FE|\d\+?))*|iPhone|iPad|MacBook|Galaxy|Pixel|Redmi/i;
  function deviceName(label) {
    const s = String(label || '').replace(/\s+/g, ' ').trim().slice(0, 80);
    const own = PRODUCT.exec(s);
    if (own) return own[0].trim();
    const brand = /\b(?:realtek|usb|logitech|jabra|sony|jbl|bose|hyperx|razer|steelseries|asus|nvidia|intel|amd|high definition)/i.exec(s);
    if (/[’'`]s\b/.test(s)) return brand ? `${brand[0]} (Bluetooth)` : 'Bluetooth cihazı';
    if (/hands-?free|bluetooth|(?:headset|headphones|qulaqlıq) \(/i.test(s) && !brand) return 'Bluetooth cihazı';
    return scrubString(s) || null;
  }
  function sanitize(value, opts = {}, key = '', depth = 0) {
    if (depth > 40) return null;
    // Kənar hesabat üçün hədd: çox sayda sahə pəncərəni dondurmasın
    if (opts.budget && --opts.budget.left < 0) throw new Error('hesabat çox böyükdür');
    if (typeof value === 'string') return scrubString(value, { ...opts, versionKey: VERSIONISH.test(key) });
    if (Array.isArray(value)) return value.slice(0, 20000).map((v) => sanitize(v, opts, key, depth + 1));
    if (value && typeof value === 'object') {
      const out = {};
      for (const [k, v] of Object.entries(value)) {
        if (DENY_KEYS.test(k)) continue;
        out[k] = sanitize(v, opts, k, depth + 1);
      }
      return out;
    }
    return typeof value === 'number' && !Number.isFinite(value) ? null : value;
  }

  // ---------------------------------------------------------------------------
  // WebRTC getStats(): göndərən və qəbul edən statistikası ayrıca. Ünvanlar (IP/port) heç vaxt götürülmür.
  // ---------------------------------------------------------------------------
  const pick = (o, keys) => {
    const r = {};
    for (const k of keys) if (o[k] !== undefined && o[k] !== null) r[k] = o[k];
    return r;
  };
  const OUT_KEYS = ['kind', 'mid', 'rid', 'codecId', 'mediaSourceId', 'encoderImplementation', 'powerEfficientEncoder', 'scalabilityMode',
    'frameWidth', 'frameHeight', 'framesPerSecond', 'framesEncoded', 'framesSent', 'hugeFramesSent', 'keyFramesEncoded', 'totalEncodeTime', 'totalPacketSendDelay',
    'qualityLimitationReason', 'qualityLimitationDurations', 'qualityLimitationResolutionChanges', 'targetBitrate', 'bytesSent', 'headerBytesSent', 'packetsSent',
    'retransmittedPacketsSent', 'retransmittedBytesSent', 'nackCount', 'pliCount', 'firCount', 'qpSum', 'active', 'totalSamplesSent', 'timestamp'];
  const IN_KEYS = ['kind', 'mid', 'codecId', 'decoderImplementation', 'powerEfficientDecoder', 'frameWidth', 'frameHeight', 'framesPerSecond',
    'framesReceived', 'framesDecoded', 'framesDropped', 'framesRendered', 'keyFramesDecoded', 'totalDecodeTime', 'totalProcessingDelay', 'totalAssemblyTime',
    'totalInterFrameDelay', 'totalSquaredInterFrameDelay', 'freezeCount', 'totalFreezesDuration', 'pauseCount', 'totalPausesDuration',
    'jitter', 'jitterBufferDelay', 'jitterBufferTargetDelay', 'jitterBufferMinimumDelay', 'jitterBufferEmittedCount', 'packetsReceived', 'packetsLost', 'packetsDiscarded',
    'bytesReceived', 'headerBytesReceived', 'nackCount', 'pliCount', 'firCount', 'qpSum', 'lastPacketReceivedTimestamp', 'estimatedPlayoutTimestamp',
    'totalSamplesReceived', 'concealedSamples', 'silentConcealedSamples', 'concealmentEvents', 'insertedSamplesForDeceleration', 'removedSamplesForAcceleration',
    'audioLevel', 'totalAudioEnergy', 'totalSamplesDuration', 'fecPacketsReceived', 'fecPacketsDiscarded', 'retransmittedPacketsReceived', 'timestamp'];
  const SRC_KEYS = ['kind', 'width', 'height', 'frames', 'framesPerSecond', 'audioLevel', 'totalAudioEnergy', 'totalSamplesDuration',
    'echoReturnLoss', 'echoReturnLossEnhancement', 'timestamp'];
  const RIN_KEYS = ['kind', 'roundTripTime', 'totalRoundTripTime', 'roundTripTimeMeasurements', 'fractionLost', 'packetsLost', 'jitter', 'timestamp'];
  const PAIR_KEYS = ['state', 'nominated', 'currentRoundTripTime', 'totalRoundTripTime', 'responsesReceived', 'availableOutgoingBitrate', 'availableIncomingBitrate',
    'bytesSent', 'bytesReceived', 'packetsSent', 'packetsReceived', 'requestsSent', 'consentRequestsSent', 'lastPacketReceivedTimestamp', 'lastPacketSentTimestamp', 'timestamp'];
  const CAND_KEYS = ['candidateType', 'protocol', 'relayProtocol', 'networkType'];
  const TRANSPORT_KEYS = ['dtlsState', 'iceState', 'iceRole', 'selectedCandidatePairChanges', 'tlsVersion', 'srtpCipher', 'dtlsCipher', 'bytesSent', 'bytesReceived', 'packetsSent', 'packetsReceived'];
  const bytesOf = (r) => r.bytesSent ?? r.bytesReceived ?? 0;

  function extractStats(entries) {
    const list = Array.isArray(entries) ? entries : [...entries];
    const byId = new Map(list.map((r) => [r.id, r]));
    const out = { out: {}, in: {}, ms: {}, rin: {}, pair: null, local: null, remote: null, transport: null };
    let transport = null;
    for (const r of list) {
      if (r.type === 'transport') transport = r;
      const kind = r.kind || r.mediaType;
      const slot = (bucket, keys) => {
        if (kind !== 'video' && kind !== 'audio') return;
        const prev = out[bucket][kind];
        const better = bucket === 'ms' ? (r.frames || r.totalSamplesDuration || 0) >= (prev?.frames || prev?.totalSamplesDuration || 0) : bytesOf(r) > bytesOf(prev || {});
        if (!prev || better) out[bucket][kind] = { ...pick(r, keys), id: r.id };
      };
      if (r.type === 'outbound-rtp') slot('out', OUT_KEYS);
      else if (r.type === 'inbound-rtp') slot('in', IN_KEYS);
      else if (r.type === 'media-source') slot('ms', SRC_KEYS);
      else if (r.type === 'remote-inbound-rtp') slot('rin', RIN_KEYS);
    }
    for (const bucket of ['out', 'in']) {
      for (const kind of ['video', 'audio']) {
        const s = out[bucket][kind];
        const c = s?.codecId && byId.get(s.codecId);
        if (c) { s.codec = String(c.mimeType || '').split('/')[1] || null; s.clockRate = c.clockRate; s.channels = c.channels; s.fmtp = c.sdpFmtpLine; }
      }
    }
    let pair = transport?.selectedCandidatePairId ? byId.get(transport.selectedCandidatePairId) : null;
    if (!pair) for (const r of list) if (!pair && r.type === 'candidate-pair' && r.nominated && r.state === 'succeeded') pair = r;
    if (pair) {
      out.pair = pick(pair, PAIR_KEYS);
      const l = byId.get(pair.localCandidateId), rm = byId.get(pair.remoteCandidateId);
      if (l) out.local = pick(l, CAND_KEYS);
      if (rm) out.remote = pick(rm, CAND_KEYS);
    }
    if (transport) out.transport = pick(transport, TRANSPORT_KEYS);
    return out;
  }

  // İki ardıcıl ölçmə arasındakı fərqlərdən faktiki dəyərlər (fps, kbps, itki, kodlama/dekod vaxtı)
  function d(cur, prev, k) {
    const a = num(cur?.[k]), b = num(prev?.[k]);
    return a === null || b === null || a < b ? null : a - b;
  }
  const kbpsOf = (bytes, dt) => (bytes === null ? null : round((bytes * 8) / dt / 1000, 0));
  function rates(cur, prev) {
    const r = {};
    const dt = cur?.timestamp && prev?.timestamp ? (cur.timestamp - prev.timestamp) / 1000 : null;
    if (!dt || dt <= 0) return r;
    const per = (k) => { const x = d(cur, prev, k); return x === null ? null : round(x / dt, 1); };
    if ('framesEncoded' in cur || 'bytesSent' in cur) {
      r.encFps = per('framesEncoded');
      r.sentFps = per('framesSent');
      const fe = d(cur, prev, 'framesEncoded'), te = d(cur, prev, 'totalEncodeTime');
      r.encMs = fe && te !== null ? round((te / fe) * 1000, 2) : null;
      r.keyFrames = d(cur, prev, 'keyFramesEncoded');
      r.kbps = kbpsOf(d(cur, prev, 'bytesSent'), dt);
      r.retrans = d(cur, prev, 'retransmittedPacketsSent');
      r.resChanges = d(cur, prev, 'qualityLimitationResolutionChanges');
    }
    if ('framesDecoded' in cur || 'framesReceived' in cur) {
      r.recvFps = per('framesReceived');
      r.decFps = per('framesDecoded');
      r.dropFps = per('framesDropped');
      const fd = d(cur, prev, 'framesDecoded'), td = d(cur, prev, 'totalDecodeTime');
      r.decMs = fd && td !== null ? round((td / fd) * 1000, 2) : null;
      r.freezes = d(cur, prev, 'freezeCount');
      const fz = d(cur, prev, 'totalFreezesDuration');
      r.freezeMs = fz === null ? null : round(fz * 1000, 0);
    }
    if ('bytesReceived' in cur) {
      r.kbps = kbpsOf(d(cur, prev, 'bytesReceived'), dt);
      // packetsLost azala bilər (gec gələn paket) → 0; heç paket gəlməyibsə itki ölçülə bilmir (0% deyil)
      const got = d(cur, prev, 'packetsReceived');
      const lost = num(cur.packetsLost) !== null && num(prev.packetsLost) !== null ? Math.max(0, cur.packetsLost - prev.packetsLost) : null;
      r.loss = got !== null && lost !== null && lost + got > 0 ? round((100 * lost) / (lost + got), 2) : null;
      if (got === 0) r.noPackets = true;
      const je = d(cur, prev, 'jitterBufferEmittedCount'), jd = d(cur, prev, 'jitterBufferDelay');
      r.jbMs = je && jd !== null ? round((jd / je) * 1000, 0) : null;
      if (cur.kind === 'audio') {
        const ts = d(cur, prev, 'totalSamplesReceived'), cs = d(cur, prev, 'concealedSamples');
        r.concealPct = ts && cs !== null ? round((100 * cs) / ts, 2) : null;
        r.concealEvents = d(cur, prev, 'concealmentEvents');
      }
    }
    if ('frames' in cur) r.capFps = per('frames');
    r.nack = d(cur, prev, 'nackCount');
    r.pli = d(cur, prev, 'pliCount');
    r.fir = d(cur, prev, 'firCount');
    for (const k of Object.keys(r)) if (r[k] === null || r[k] === undefined) delete r[k];
    return r;
  }

  // Bir peerConnection üçün saniyəlik xülasə (əvvəlki ölçmə ilə müqayisədə)
  function summarize(cur, prev) {
    const out = {};
    const same = (a, b) => (a && b && a.id === b.id ? b : null);
    for (const dir of ['out', 'in']) {
      for (const kind of ['video', 'audio']) {
        const c = cur[dir][kind];
        if (!c) continue;
        const base = pick(c, ['codec', 'frameWidth', 'frameHeight', 'framesPerSecond', 'encoderImplementation', 'decoderImplementation', 'powerEfficientEncoder',
          'powerEfficientDecoder', 'qualityLimitationReason', 'qualityLimitationDurations', 'targetBitrate', 'jitter', 'audioLevel', 'packetsLost',
          'framesEncoded', 'framesSent', 'framesReceived', 'framesDecoded', 'framesDropped', 'keyFramesEncoded', 'keyFramesDecoded', 'freezeCount',
          'totalFreezesDuration', 'nackCount', 'pliCount', 'firCount', 'concealmentEvents', 'lastPacketReceivedTimestamp']);
        (out[dir] = out[dir] || {})[kind] = { ...base, ...rates(c, same(c, prev?.[dir]?.[kind])) };
      }
    }
    const ms = cur.ms.video;
    if (ms) out.capture = { w: ms.width, h: ms.height, fps: ms.framesPerSecond, frames: ms.frames, ...rates(ms, same(ms, prev?.ms?.video)) };
    const rin = cur.rin.video || cur.rin.audio;
    if (rin) out.remoteView = { rttMs: round((rin.roundTripTime ?? NaN) * 1000, 0), lossPct: round((rin.fractionLost ?? NaN) * 100, 2), jitterMs: round((rin.jitter ?? NaN) * 1000, 1) };
    if (cur.pair) {
      const pp = prev?.pair;
      const dt = cur.pair.timestamp && pp?.timestamp ? (cur.pair.timestamp - pp.timestamp) / 1000 : null;
      out.net = {
        state: cur.pair.state,
        rttMs: round((cur.pair.currentRoundTripTime ?? NaN) * 1000, 0),
        availOutKbps: round((cur.pair.availableOutgoingBitrate ?? NaN) / 1000, 0),
        outKbps: dt ? kbpsOf(d(cur.pair, pp, 'bytesSent'), dt) : null,
        inKbps: dt ? kbpsOf(d(cur.pair, pp, 'bytesReceived'), dt) : null,
        packetsSent: cur.pair.packetsSent, packetsReceived: cur.pair.packetsReceived,
        local: cur.local?.candidateType, remote: cur.remote?.candidateType,
        proto: cur.local?.protocol, relayProto: cur.local?.relayProtocol, netType: cur.local?.networkType,
      };
    }
    if (cur.transport) { out.ice = cur.transport.iceState; out.dtls = cur.transport.dtlsState; }
    // Audio/video sinxronu: gələn video və audionun təxmini oynatma vaxtları arasındakı fərq
    const iv = cur.in.video, ia = cur.in.audio;
    if (num(iv?.estimatedPlayoutTimestamp) && num(ia?.estimatedPlayoutTimestamp)) out.avSyncMs = Math.round(iv.estimatedPlayoutTimestamp - ia.estimatedPlayoutTimestamp);
    return out;
  }

  // ---------------------------------------------------------------------------
  // Saat fərqi (NTP üsulu): t0 göndərdim, partnyor t1-də cavab verdi, t3-də aldım.
  // offset = partnyorun saatı − mənim saatım. Ən kiçik gecikməli ölçmə ən dəqiqdir.
  // ---------------------------------------------------------------------------
  function clockOffset(samples) {
    let best = null;
    for (const s of samples || []) {
      if (![s.t0, s.t1, s.t3].every((x) => num(x) !== null) || s.t3 < s.t0) continue;
      const rtt = s.t3 - s.t0;
      if (!best || rtt < best.rtt) best = { rtt, offset: Math.round(s.t1 - (s.t0 + s.t3) / 2) };
    }
    return best;
  }
  // Partnyorun hadisələri mənim saatıma çevrilir və vaxta görə birləşdirilir
  function mergeTimeline(local, remote, offsetMs = 0) {
    const arr = (x) => (Array.isArray(x) ? x.filter(Boolean) : []);
    const a = arr(local).map((e) => ({ ...e, side: 'L' }));
    const b = arr(remote).map((e) => ({ ...e, side: 'P', t: num(e.t) !== null ? e.t - offsetMs : e.t }));
    return a.concat(b).filter((e) => num(e.t) !== null).sort((x, y) => x.t - y.t);
  }

  // ---------------------------------------------------------------------------
  // Mətn hesabatı (insan oxuya bilən)
  // ---------------------------------------------------------------------------
  const hhmmss = (t) => { const x = new Date(t); return Number.isNaN(x.getTime()) ? '??:??:??.???' : x.toISOString().slice(11, 23); };
  function val(x, unit = '') {
    if (x === null || x === undefined || x === '') return 'N/A';
    if (isNA(x)) return `N/A (${x.na}${x.why ? ': ' + x.why : ''})`;
    if (typeof x === 'boolean') return x ? 'bəli' : 'xeyr';
    if (typeof x === 'number') return Number.isFinite(x) ? `${round(x, 2)}${unit}` : 'N/A';
    if (typeof x === 'object') return JSON.stringify(x).slice(0, 400);
    return `${x}${unit}`;
  }
  function kv(lines, label, x, unit) { lines.push(`  ${label.padEnd(36)} ${val(x, unit)}`); }
  const mb = (kb) => (num(kb) === null ? null : round(kb / 1024, 0));
  const hwSw = (x) => (x === true ? 'aparat' : x === false ? 'proqram' : 'N/A');

  const wh = (w, h) => (num(w) && num(h) ? `${w}x${h}` : 'N/A');
  // Bir bölmədəki gözlənilməz dəyər (məs. partnyorun başqa versiyası) bütün hesabatı pozmasın
  function sideText(rep, title) {
    const L = ['', `==================== ${title} ====================`];
    try { sideLines(L, rep); } catch (e) { L.push(`  N/A (failed: bu tərəfin qalan bölmələri göstərilə bilmədi: ${e.message}) — tam məlumat JSON-dadır`); }
    return L;
  }
  function sideLines(L, rep) {
    if (!rep || isNA(rep)) { L.push(`  ${val(rep)}`); return; }
    const s = rep.system || {};
    try { verdictLines(L, rep); } catch (e) { L.push(`  N/A (failed: nəticə hesablanmadı: ${e.message})`); }
    if (rep.error) kv(L, 'HESABAT XƏTASI', rep.error);
    if (isNA(rep.system)) kv(L, 'Sistem məlumatı', rep.system);
    for (const [k, x] of [['Windows sorğusu', s.winError], ['Təzələmə (köhnə dəyərlər göstərilir)', s.refreshError], ['DXGI', s.dxgiError], ['Chromium GPU məlumatı', s.chromiumGpu?.error]]) if (x) kv(L, k, x);
    L.push('', '[1] Sistem və aparat');
    kv(L, 'Rol', rep.role);
    kv(L, 'Synpeer / Electron / Chrome / Node', [rep.app?.version, rep.app?.electron, rep.app?.chrome, rep.app?.node].map((x) => x || '?').join(' / '));
    kv(L, 'İşləmə müddəti', rep.app?.uptimeSec, ' san');
    kv(L, 'OS', s.os);
    kv(L, 'CPU', s.cpu);
    kv(L, 'RAM', s.ram);
    kv(L, 'Qida (AC/batareya)', s.power?.source);
    kv(L, 'Batareya', s.power?.battery);
    kv(L, 'Windows enerji planı', s.power?.plan);
    kv(L, 'Windows enerji rejimi', s.power?.mode);
    kv(L, 'ASUS əməliyyat rejimi', s.asus?.perfMode);
    kv(L, 'ASUS GPU rejimi (Eco/MUX)', s.asus?.gpuMode);
    kv(L, 'CPU temperaturu', s.cpuTemp);
    kv(L, 'CPU enerji istifadəsi', s.cpuPower);
    kv(L, 'Disk boş yer', s.disk);
    L.push('', '[2] GPU və aparat sürətləndirmə');
    for (const g of (Array.isArray(s.gpus) ? s.gpus : []).filter(Boolean)) kv(L, `GPU${g.chromiumActive ? ' ← Chromium aktiv' : ''}`, `${g.name} · driver ${g.driver || '?'} · ${g.vramMB ?? '?'} MB${g.status && g.status !== 'OK' ? ` · status ${g.status}` : ''}`);
    if (!Array.isArray(s.gpus)) kv(L, 'GPU-lar', s.gpus);
    kv(L, 'ANGLE/GL renderer (Chromium)', s.chromiumGpu?.glRenderer);
    kv(L, 'WebGL renderer (pəncərə)', rep.renderer?.webgl);
    kv(L, 'Chromium funksiya statusu', s.chromiumGpu?.featureStatus);
    kv(L, 'Aparat video dekod profilləri', s.chromiumGpu?.decodeProfiles);
    kv(L, 'Aparat video kodlama profilləri', s.chromiumGpu?.encodeProfiles);
    kv(L, 'mediaCapabilities: WebRTC kodlama', rep.renderer?.encodeCaps);
    kv(L, 'mediaCapabilities: dekod', rep.renderer?.decodeCaps);
    kv(L, 'GPU prosesi düşmə/yenidən başlama', rep.counters?.gpuGone);
    kv(L, 'WebGL kontekst itkisi', rep.counters?.glLost);
    kv(L, 'GPU sürücü sıfırlanmaları (24 saat)', s.gpuEvents);
    const last = rep.latest || {};
    const m = last.media || {};
    kv(L, 'Synpeer GPU mühərrikləri (son)', last.gpu?.engines);
    kv(L, 'NVIDIA (nvidia-smi, son)', last.gpu?.nv);
    L.push('', '[3–5] Media konveyeri (son ölçmə)');
    const so = m.screen?.out, si = m.screen?.in;
    if (so) {
      kv(L, 'Paylaşım mənbəyi', m.capture?.source);
      kv(L, 'Tutma ayarları', m.capture?.settings);
      kv(L, 'Tutma imkanları', m.capture?.caps);
      kv(L, 'Tutma FPS (track.stats)', m.capture?.trackFps);
      kv(L, 'Tutmada atılan kadrlar (track.stats)', m.capture?.discarded);
      kv(L, 'Kodlayıcıya gələn FPS (media-source)', m.screen?.capture?.capFps ?? m.screen?.capture?.fps);
      kv(L, 'Kodlayıcı', so.video && `${so.video.encoderImplementation ?? 'N/A'} · ${so.video.codec ?? '?'} · ${hwSw(so.video.powerEfficientEncoder)}`);
      kv(L, 'Kodlama FPS / göndərilən FPS', so.video && `${val(so.video.encFps)} / ${val(so.video.sentFps)}`);
      kv(L, 'Kodlanan ölçü', so.video && wh(so.video.frameWidth, so.video.frameHeight));
      kv(L, 'Kadr başına kodlama vaxtı', so.video?.encMs, ' ms');
      kv(L, 'Məhdudiyyət səbəbi', so.video?.qualityLimitationReason);
      kv(L, 'Məhdudiyyət müddətləri (san)', so.video?.qualityLimitationDurations);
      kv(L, 'Hədəf / faktiki bitrate', so.video && `${val(num(so.video.targetBitrate) === null ? null : so.video.targetBitrate / 1000)} / ${val(so.video.kbps)} kbps`);
      kv(L, 'Açar kadrlar / NACK / PLI / FIR', so.video && `${val(so.video.keyFramesEncoded)} / ${val(so.video.nackCount)} / ${val(so.video.pliCount)} / ${val(so.video.firCount)}`);
    }
    if (si) {
      kv(L, 'Dekoder', si.video && `${si.video.decoderImplementation ?? 'N/A'} · ${si.video.codec ?? '?'} · ${hwSw(si.video.powerEfficientDecoder)}`);
      kv(L, 'Alınan → dekod → atılan FPS', si.video && `${val(si.video.recvFps)} → ${val(si.video.decFps)} → ${val(si.video.dropFps)}`);
      kv(L, 'Ekranda göstərilən FPS (rVFC)', m.render?.stage?.fps);
      kv(L, 'Ekranda ən uzun kadr boşluğu', m.render?.stage?.maxGapMs, ' ms');
      kv(L, 'Kadr başına dekod vaxtı', si.video?.decMs, ' ms');
      kv(L, 'Gələn ölçü', si.video && wh(si.video.frameWidth, si.video.frameHeight));
      kv(L, 'Donmalar (cəmi / müddət)', si.video && `${val(si.video.freezeCount)} / ${val(si.video.totalFreezesDuration)} san`);
    }
    if (isNA(m.screen)) kv(L, 'Paylaşım statistikası', m.screen);
    else if (!so && !si) L.push('  (hazırda ekran/Kino paylaşımı yoxdur)');
    L.push('', '[6] WebRTC və P2P');
    for (const [k, c] of Object.entries({ kamera: m.cam, paylaşım: m.screen })) {
      if (isNA(c)) kv(L, `${k}: statistika`, c);
      if (!c?.net) continue;
      kv(L, `${k}: bağlantı`, `${c.net.state} · ICE ${c.ice || '?'} · ${c.net.local}/${c.net.remote} · ${c.net.proto || '?'}${c.net.relayProto ? ` (relay ${c.net.relayProto})` : ''} · ${c.net.netType || '?'}`);
      kv(L, `${k}: RTT / mövcud çıxış`, `${val(c.net.rttMs)} ms / ${val(c.net.availOutKbps)} kbps`);
      kv(L, `${k}: çıxış / giriş`, `${val(c.net.outKbps)} / ${val(c.net.inKbps)} kbps`);
      if (c.remoteView) kv(L, `${k}: partnyorun gördüyü (RTCP)`, c.remoteView);
    }
    kv(L, 'Data kanalı RTT', m.dataRttMs, ' ms');
    kv(L, 'Bağlantı sayğacları', rep.counters?.pc);
    L.push('', '[7] Şəbəkə');
    kv(L, 'Adapter', s.net?.adapter);
    kv(L, 'Wi-Fi', s.net?.wifi);
    kv(L, 'navigator.connection', rep.renderer?.netInfo);
    kv(L, 'DNS cavab müddəti (signal server)', last.sys?.dnsMs, ' ms');
    kv(L, 'Şəbəkə dəyişiklikləri / kəsilmələr', rep.counters?.net);
    L.push('', '[8] YouTube / Kino pleyeri');
    const y = last.yt;
    if (y && !isNA(y)) {
      kv(L, 'Video', `${wh(y.vw, y.vh)} · ${y.quality ?? '?'} · sürət ${y.rate ?? '?'} · ${y.paused === null ? '?' : y.paused ? 'dayanıb' : 'oynayır'} · t=${val(y.t)}/${val(y.d)} · readyState ${y.rs} · networkState ${y.ns}`);
      kv(L, 'Bufer irəlidə / aralıq sayı', `${val(y.ahead)} san / ${val(y.ranges)}`);
      kv(L, 'Kadrlar: cəmi / atılan / korlanmış', `${val(y.total)} / ${val(y.dropped)} / ${val(y.corrupted)}`);
      kv(L, 'Göstərilən kadrlar (rVFC) / max boşluq', `${val(y.presented)} / ${val(y.maxGapMs)} ms`);
      kv(L, 'waiting / stalled / seeking hadisələri', `${val(y.waiting)} / ${val(y.stalled)} / ${val(y.seeking)}`);
      kv(L, 'Gözləmə müddəti (cəmi)', y.waitMs, ' ms');
      kv(L, 'Səhifə görünməsi / dəyişmə sayı', `${y.vis} / ${val(y.visChanges)}`);
      kv(L, 'YouTube pleyer vəziyyəti / xəta', `${val(y.ytState)} / ${val(y.why || null)}`);
      kv(L, 'YouTube "Stats for nerds"', y.nerds);
      kv(L, 'Google hesabı', y.signedIn);
    } else kv(L, 'Pleyer', y || NA('inactive', rep.windows?.kino && !isNA(rep.windows.kino) ? 'Kino açıqdır, amma video tapılmadı' : 'Kino açıq deyil'));
    kv(L, 'Kino pəncərəsi', rep.kino);
    kv(L, 'Bərpa sayğacları', rep.counters?.heal);
    L.push('', '[9–10] Kamera və səs');
    kv(L, 'Kamera', rep.camera);
    kv(L, 'Kamera (son ölçmə)', m.camera);
    kv(L, 'Mikrofon / çıxış', rep.audio);
    const ca = m.cam?.in?.audio, sa = m.screen?.in?.audio;
    if (ca) kv(L, 'Gələn səs (kamera zəngi)', `${ca.codec ?? '?'} · ${val(ca.kbps)} kbps · itki ${val(ca.loss)}% · gizlədilmiş ${val(ca.concealPct)}% · jitter buf ${val(ca.jbMs)} ms`);
    if (sa) kv(L, 'Gələn səs (film)', `${sa.codec ?? '?'} · ${val(sa.kbps)} kbps · itki ${val(sa.loss)}% · gizlədilmiş ${val(sa.concealPct)}%`);
    kv(L, 'A/V sinxron fərqi', m.screen?.avSyncMs ?? m.cam?.avSyncMs, ' ms');
    L.push('', '[11] Electron və Chromium');
    for (const [k, p] of Object.entries(last.proc || {})) kv(L, `proses: ${k}`, p && `CPU ${val(p.cpu)}% · RAM ${val(mb(p.memKB))} MB`);
    kv(L, 'Pəncərələr', rep.windows);
    kv(L, 'Event-loop gecikməsi (pəncərə)', last.rnd?.lagMs, ' ms');
    kv(L, 'Uzun tapşırıqlar (son dəq)', last.rnd?.longTasks);
    kv(L, 'JS heap (pəncərə)', last.rnd?.heapMB, ' MB');
    kv(L, 'Çökmələr / xətalar', rep.counters?.crashes);
    kv(L, 'IPC gecikməsi', rep.renderer?.ipcMs, ' ms');
    L.push('', '[12] Otaq və siqnal');
    kv(L, 'Otaq', rep.roomState);
    L.push('', '[14] Əlavə');
    kv(L, 'Sistem sayğacları (son)', last.win);
    kv(L, 'Sürət limiti (termal)', rep.counters?.speedLimit);
    kv(L, 'Termal vəziyyət', rep.counters?.thermalState);
    kv(L, 'Sessiya faylı', rep.log);
    kv(L, 'Əvvəlki sessiya', rep.previousSession);
  }

  // Avtomatik aşkarlanan anomaliyalar: FPS düşməsi, donma, bərpa
  function anomalies(rep) {
    const out = [];
    for (const s of Array.isArray(rep?.snapshots) ? rep.snapshots : []) {
      if (!s) continue;
      const so = s.media?.screen?.out?.video, si = s.media?.screen?.in?.video, cap = s.media?.screen?.capture;
      // Video dayananda tab/ekran tutma yalnız dəyişiklik olanda kadr verir — aşağı FPS normaldır
      if (s.yt?.paused === true) { if (s.yt?.stallDelta) out.push([s.t, 'YouTube video ilişdi (stalled/waiting)']); continue; }
      const src = s.media?.capture;
      const note = src && src.source !== 'Kino (tab capture)' ? ' — ekran dəyişmirsə normaldır' : '';
      if (cap?.capFps !== undefined && cap.capFps < 20) out.push([s.t, `tutma ${cap.capFps} fps${note}`]);
      if (so?.encFps !== undefined && so.encFps < 20) out.push([s.t, `kodlama ${so.encFps} fps (${so.qualityLimitationReason || '?'}, ${so.encoderImplementation || '?'})${note}`]);
      if (si?.decFps !== undefined && si.decFps < 20) out.push([s.t, `dekod ${si.decFps} fps (${si.decoderImplementation || '?'})`]);
      if (si?.freezes) out.push([s.t, `qəbulda donma ×${si.freezes} (${si.freezeMs} ms)`]);
      if (s.yt?.dropDelta > 5) out.push([s.t, `YouTube ${s.yt.dropDelta} kadr atdı`]);
      if (s.yt?.stallDelta) out.push([s.t, 'YouTube video ilişdi (stalled/waiting)']);
    }
    return out;
  }

  // ---------------------------------------------------------------------------
  // Nəticə: son ölçmələrdən zəncirin zəif halqası (tutma → kodlama → şəbəkə → dekod → ekran).
  // Yalnız ölçülənə əsaslanır: hər nəticənin yanında dəlil var; ölçü çatmırsa bu da yazılır.
  // ---------------------------------------------------------------------------
  function dist(list) {
    const v = list.filter((x) => num(x) !== null).sort((a, b) => a - b);
    if (!v.length) return null;
    const at = (p) => v[Math.min(v.length - 1, Math.floor(p * v.length))];
    return { n: v.length, min: v[0], p5: at(0.05), med: at(0.5), max: v.at(-1) };
  }
  // Paylaşım zəncirinin hər mərhələsi üçün FPS paylanması (dayanmış film saniyələri sayılmır)
  const playing = (s) => s?.yt?.paused !== true;
  function fpsTable(snaps) {
    const xs = (Array.isArray(snaps) ? snaps : []).filter((s) => s?.media?.screen && !isNA(s.media.screen) && playing(s));
    const col = (f) => dist(xs.map(f));
    const out = {
      film: col((s) => s.yt?.presentedFps), tutma: col((s) => s.media.screen.capture?.capFps), kodlama: col((s) => s.media.screen.out?.video?.encFps),
      göndərilən: col((s) => s.media.screen.out?.video?.sentFps), alınan: col((s) => s.media.screen.in?.video?.recvFps),
      dekod: col((s) => s.media.screen.in?.video?.decFps), ekran: col((s) => (s.media.screen.dir === 'in' ? s.media.render?.stage?.fps : undefined)),
    };
    for (const k of Object.keys(out)) if (!out[k]) delete out[k];
    return out;
  }
  function verdict(snaps, info = {}) {
    const all = (Array.isArray(snaps) ? snaps : []).filter(Boolean);
    const res = [];
    const add = (level, stage, text, proof) => res.push({ level, stage, text, proof });
    const med = (list, f) => dist(list.map(f))?.med ?? null;
    const sc = (s) => s.media?.screen;
    const outs = all.filter((s) => sc(s)?.dir === 'out' && sc(s).out?.video && playing(s));
    const ins = all.filter((s) => sc(s)?.dir === 'in' && sc(s).in?.video);
    const low = (x, y, k) => x !== null && y !== null && x < y * k;
    if (outs.length >= 5) {
      const v = (f) => med(outs, (s) => f(sc(s), s));
      const cap = v((m) => m.capture?.capFps), sent = v((m) => m.out.video.sentFps), encMs = v((m) => m.out.video.encMs);
      const film = v((_m, s) => s.yt?.presentedFps), avail = v((m) => m.net?.availOutKbps), rtt = v((m) => m.net?.rttMs), loss = v((m) => m.remoteView?.lossPct);
      const lastS = outs.at(-1), ov = sc(lastS).out.video, q = lastS.media.quality;
      const wanted = lastS.media.capture?.targetFps || 30, target = Math.min(wanted, q?.fps || wanted); // tənzimləyici 60 → 30 edibsə, ölçü 30-dur
      const pace = Math.round(Math.max(film ?? 0, cap ?? 0)); // 24 FPS-lik filmin öz tempi; film 30-dur, 24 tutulursa, 30-dur
      const beat = target <= 30 && pace >= 23 ? Math.min(target, Math.max(24, pace)) : target;
      const bw = outs.filter((s) => sc(s).out.video.qualityLimitationReason === 'bandwidth').length / outs.length;
      const rx = dist(outs.map((s) => s.media.quality?.rx && s.media.quality.rx.recv >= 10 ? s.media.quality.rx.dec / s.media.quality.rx.recv : undefined))?.med ?? null;
      if (film !== null && film < 20) add('warn', 'film', 'Filmin özü saytda az kadrla oynayır — paylaşım bundan sürətli ola bilməz.', `filmdə ${film} fps`);
      if (cap !== null && film !== null && film >= 20 && low(cap, Math.min(film, target), 0.75)) add('bad', 'tutma', 'Görüntü tutulanda kadrlar itir: videokart (GPU) çatdırmır.', `filmdə ${film} fps, tutulan ${cap} fps`);
      else if (cap !== null && film === null && cap < 20) add('info', 'tutma', 'Tutulan görüntü az dəyişir (statik ekranda bu normaldır; film oynayırdısa, GPU çatdırmır).', `tutulan ${cap} fps`);
      if (ov.powerEfficientEncoder === false) add('warn', 'kodlama', 'Video prosessorda (proqramla) kodlanır, videokartda yox — yük çoxdur.', `${ov.encoderImplementation || '?'} · ${ov.codec || '?'}`);
      if (encMs !== null && encMs > 900 / beat) add('bad', 'kodlama', 'Kodlayıcı bir kadra həddən çox vaxt sərf edir.', `${encMs} ms/kadr, ${beat} fps üçün ən çox ${Math.round(1000 / beat)} ms`);
      else if (cap >= 10 && low(sent, Math.min(cap, target), 0.8)) add('bad', bw > 0.3 ? 'şəbəkə' : 'kodlama', bw > 0.3 ? 'Göndərmə sürəti çatmır, kadrlar atılır.' : 'Tutulan kadrların bir hissəsi kodlanmır.', `tutulan ${cap} → göndərilən ${sent} fps`);
      if (bw > 0.3) add('bad', 'şəbəkə', 'Göndərməni internet məhdudlaşdırır.', `vaxtın ${Math.round(bw * 100)}%-i "bandwidth", mövcud çıxış ${avail ?? '?'} kbps`);
      if (loss !== null && loss > 3) add('bad', 'şəbəkə', 'Paketlər itir.', `itki ${loss}%`);
      if (rtt !== null && rtt > 250) add('warn', 'şəbəkə', 'Gecikmə böyükdür.', `RTT ${rtt} ms`);
      if (rx !== null && rx < 0.85) add('bad', 'partnyor', 'Partnyorun kompüteri gələn görüntünü çatdırmır.', `aldığının ${Math.round(rx * 100)}%-ini açır`);
      if (q?.step > 0) add('info', 'keyfiyyət', `Axıcılıq üçün paylaşım ${q.h}p / ${q.fps} fps-ə endirilib.`, `mənbə ${q.src}, səbəb: ${q.why || 'başlanğıc'}`);
    }
    if (ins.length >= 5) {
      const v = (f) => med(ins, (s) => f(sc(s), s));
      const recv = v((m) => m.in.video.recvFps), dec = v((m) => m.in.video.decFps), show = v((_m, s) => s.media.render?.stage?.fps), loss = v((m) => m.in.video.loss);
      const iv = sc(ins.at(-1)).in.video;
      const frz = ins.reduce((a, s) => a + (sc(s).in.video.freezes || 0), 0);
      if (loss !== null && loss > 3) add('bad', 'şəbəkə', 'Gələn paketlər itir.', `itki ${loss}%`);
      if (recv !== null && recv < 20) add('warn', 'göndərən', 'Partnyordan az kadr gəlir — səbəb onun tərəfində və ya şəbəkədədir (film dayanıbsa, normaldır).', `alınan ${recv} fps`);
      if (recv >= 10 && low(dec, recv, 0.85)) add('bad', 'dekod', 'Bu kompüter gələn videonu açmağa çatmır.', `alınan ${recv} → açılan ${dec} fps · ${iv.decoderImplementation || '?'}`);
      if (dec >= 10 && low(show, dec, 0.8)) add('bad', 'ekran', 'Video açılır, amma hamısı ekrana çıxmır: videokart və ya pəncərə yüklüdür.', `açılan ${dec} → ekranda ${show} fps`);
      if (iv.powerEfficientDecoder === false) add('warn', 'dekod', 'Gələn video prosessorda açılır, videokartda yox.', iv.decoderImplementation || '?');
      if (frz > 2) add('warn', 'şəbəkə', 'Görüntü donub.', `son ${ins.length} saniyədə ${frz} dəfə`);
    }
    const cam = med(all, (s) => (s.media?.camera?.state === 'live' ? s.media.camera.actualFps : undefined));
    if (cam !== null && cam < 22) add('warn', 'kamera', 'Kameranın özü az kadr verir. Ən çox qaranlıqda olur: kamera işıq yığmaq üçün yavaşlayır — üzünə işıq sal.', `kamera ${cam} fps`);
    const cpu = med(all, (s) => s.sys?.cpu);
    if (cpu !== null && cpu > 85) add('bad', 'prosessor', 'Prosessor doludur — ağır proqramları bağla.', `CPU ${cpu}%`);
    const ram = med(all, (s) => s.sys?.ramFreeMB);
    if (ram !== null && ram < 700) add('warn', 'yaddaş', 'Boş yaddaş azdır.', `${ram} MB`);
    const lag = med(all, (s) => s.rnd?.lagMs);
    if (lag !== null && lag > 150) add('warn', 'pəncərə', 'Synpeer pəncərəsi gecikir.', `${lag} ms`);
    if (typeof info.power === 'string' && /batareya/i.test(info.power)) add('warn', 'qida', 'Noutbuk batareyadadır — Windows sürəti azaldır, elektrikə qoş.', info.power);
    if (info.gpuChoice?.blocked) add('info', 'videokart', 'Güclü videokart seçimi söndürülüb.', { 'no-encoder': 'onda aparat H.264 kodlayıcısı tapılmadı', 'no-decoder': 'onda aparat H.264 dekoderi tapılmadı', crash: 'GPU prosesi təkrar düşdü' }[info.gpuChoice.blocked] || info.gpuChoice.blocked);
    const order = { bad: 0, warn: 1, info: 2, ok: 3 };
    res.sort((a, b) => order[a.level] - order[b.level]);
    if (outs.length < 5 && ins.length < 5) add('info', 'paylaşım', 'Paylaşım haqqında nəticə üçün ölçü azdır: film oynayanda 10 saniyə gözlə.', `${outs.length + ins.length} saniyə`);
    else if (!res.some((r) => r.level === 'bad' || r.level === 'warn')) add('ok', 'ümumi', 'Paylaşımda problem görünmür.', `${outs.length + ins.length} saniyə ölçülüb`);
    return res;
  }
  const LEVEL = { bad: '✖', warn: '!', info: 'i', ok: '✔' };
  function verdictLines(L, rep) {
    const snaps = Array.isArray(rep.snapshots) ? rep.snapshots : [];
    // Hesabat çox vaxt problemdən sonra, paylaşım dayananda çıxarılır: son paylaşımın son 2 dəqiqəsi götürülür
    const shared = snaps.filter((s) => s?.media?.screen && !isNA(s.media.screen));
    const used = shared.length ? shared.slice(-120) : snaps.slice(-120);
    L.push('', `[0] NƏTİCƏ (${used.length} saniyəlik ölçmə${shared.length ? ', son paylaşım' : ''})`);
    for (const r of verdict(used, { power: rep.system?.power?.source, gpuChoice: rep.gpuChoice })) L.push(`  ${LEVEL[r.level]} [${r.stage}] ${r.text} — ${r.proof}`);
    const t = Object.entries(fpsTable(shared.slice(-600)));
    if (t.length) {
      L.push(`  FPS (paylaşımın son ${Math.min(600, shared.length)} saniyəsi):  ən az /  5% /  orta / ən çox`);
      for (const [k, x] of t) L.push(`    ${k.padEnd(12)} ${[x.min, x.p5, x.med, x.max].map((n) => String(n).padStart(6)).join(' ')}`);
    }
    if (rep.selfTest) for (const r of Array.isArray(rep.selfTest.runs) ? rep.selfTest.runs : []) L.push(`  Sürət testi ${testLine(r)}`);
    if (rep.gpuSample) kv(L, 'GPU nümunəsi (paylaşım vaxtı)', rep.gpuSample);
    if (rep.gpuChoice) kv(L, 'Videokart seçimi', rep.gpuChoice);
  }
  const testLine = (r) => (r.error ? `${r.name}: alınmadı (${r.error})` : `${r.name}: ${r.fps} fps · kodlama ${val(r.encMs)} ms · ${r.enc || '?'} (${hwSw(r.encHw)}) · dekod ${val(r.decMs)} ms · ${r.dec || '?'} (${hwSw(r.decHw)}) · mənbə ${r.srcFps} fps`);

  function toText(report) {
    const L = [];
    L.push(`Synpeer diaqnostika hesabatı — ${new Date(report.generatedAt || Date.now()).toISOString()}`);
    L.push(`Sxem v${report.schema} · sessiya ${report.sessionId || '—'} · partnyor: ${report.remoteStatus || 'istənilməyib'}`);
    if (report.clock) L.push(`Saat fərqi (partnyor − bu kompüter): ${report.clock.offset} ms · ölçmə RTT ${report.clock.rtt} ms`);
    else if (report.remote && !isNA(report.remote)) L.push('DİQQƏT: saat fərqi N/A (failed: ping cavabı yoxdur) — partnyorun vaxtları onun öz saatı ilədir, zaman xətti sürüşə bilər');
    L.push('Məxfilik: IP, otaq kodu, tam URL (yalnız domen), mesajlar, görüntü/səs toplanmır. Ölçülə bilməyən → N/A (səbəb).');
    for (const [t, r] of [['BU KOMPÜTER', report.local], ['PARTNYOR', report.remote]]) if (r) L.push(...sideText(r, t));
    L.push('', '==================== Anomaliyalar (avtomatik) ====================');
    const an = [];
    for (const [tag, r, off] of [['L', report.local, 0], ['P', report.remote, report.clock?.offset || 0]]) {
      if (r && !isNA(r)) for (const [t, msg] of anomalies(r)) an.push([t - off, tag, msg]);
    }
    an.sort((a, b) => a[0] - b[0]);
    if (!an.length) L.push('  yoxdur');
    for (const [t, tag, msg] of an.slice(-300)) L.push(`  ${hhmmss(t)} ${tag} ${msg}`);
    L.push('', '==================== Zaman xətti (L = bu kompüter, P = partnyor; saat fərqi nəzərə alınıb) ====================');
    const tl = mergeTimeline(report.local?.events, isNA(report.remote) ? [] : report.remote?.events, report.clock?.offset || 0);
    for (const e of tl.slice(-2000)) L.push(`${hhmmss(e.t)} ${e.side} ${e.src || ''} ${e.type}${e.data !== undefined ? ' ' + val(e.data) : ''}`);
    for (const [tag, r] of [['BU KOMPÜTER', report.local], ['PARTNYOR', isNA(report.remote) ? null : report.remote]]) {
      if (!Array.isArray(r?.snapshots) || !r.snapshots.length) continue;
      L.push('', `==================== Saniyəlik göstəricilər — ${tag} (son 10 dəqiqə) ====================`);
      L.push('vaxt          cpu%  gpu% nvenc nvdec | tut  kod  gön |  gəl  dek  ekr | kbps  rtt itki | yt-buf yt-drop');
      const off = tag === 'PARTNYOR' ? report.clock?.offset || 0 : 0;
      for (const s of r.snapshots.slice(-600)) {
        const m = s.media || {}, so = m.screen?.out?.video, si = m.screen?.in?.video, nv = s.gpu?.nv;
        const c = (x, w) => String(x ?? '·').padStart(w);
        L.push(`${hhmmss(s.t - off).slice(0, 12)} ${c(s.sys?.cpu, 5)} ${c(nv?.util, 5)} ${c(nv?.enc, 5)} ${c(nv?.dec, 5)} | ${c(m.screen?.capture?.capFps, 4)} ${c(so?.encFps, 4)} ${c(so?.sentFps, 4)} | ${c(si?.recvFps, 4)} ${c(si?.decFps, 4)} ${c(m.render?.stage?.fps, 4)} | ${c(so?.kbps ?? si?.kbps, 5)} ${c(m.screen?.net?.rttMs ?? m.cam?.net?.rttMs, 4)} ${c(si?.loss, 4)} | ${c(s.yt?.ahead, 6)} ${c(s.yt?.dropDelta, 6)}`);
      }
    }
    return L.join('\n');
  }

  // ---------------------------------------------------------------------------
  // Partnyora göndərmə: gzip + base64, hissələrə bölmə
  // ---------------------------------------------------------------------------
  async function gzipB64(str) {
    const stream = new Blob([str]).stream().pipeThrough(new CompressionStream('gzip'));
    const buf = new Uint8Array(await new Response(stream).arrayBuffer());
    let bin = '';
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
    return btoa(bin);
  }
  async function gunzipB64(b64, maxBytes = 20e6) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
    const parts = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > maxBytes) { reader.cancel().catch(() => {}); throw new Error('too large'); }
      parts.push(value);
    }
    return new TextDecoder().decode(await new Blob(parts).arrayBuffer());
  }
  const chunk = (s, size) => { const out = []; for (let i = 0; i < s.length; i += size) out.push(s.slice(i, i + size)); return out; };

  return { NA, isNA, num, round, sanitize, scrubString, hideNames, deviceName, extractStats, rates, summarize, clockOffset, mergeTimeline, toText, verdict, fpsTable, testLine, dist, anomalies, gzipB64, gunzipB64, chunk, SCHEMA: 1 };
});
