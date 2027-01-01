// Synpeer — Paylaşım keyfiyyəti: pillələr və qərar məntiqi (təmiz funksiyalar, brauzersiz test olunur).
// Prinsip: axıcılıq (FPS) ölçüdən vacibdir. Kompüter, şəbəkə və ya partnyorun dekoderi çatdırmırsa ölçü bir pillə
// düşür, düzələndə geri qalxır; ölçünü azaltmaq FPS-i artırmırsa, azaldılmır. Chromium-un öz uyğunlaşması ölçünü 144p-yə qədər sala bilirdi — burada alt hədd var.
'use strict';
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.QualityLib = api;
})(typeof self !== 'undefined' ? self : this, () => {
  // kbps: yuxarı hədd (kodlayıcı üçün); need: bu pillə üçün lazım olan ən az bant genişliyi
  const STEPS = [
    { h: 1080, kbps: 8000, need: 1800 },
    { h: 900, kbps: 6000, need: 1300 },
    { h: 720, kbps: 4000, need: 800 },
    { h: 540, kbps: 2200, need: 450 },
    { h: 360, kbps: 1000, need: 0, netOnly: true }, // yalnız internet çox zəif olanda
  ];
  const T = { grace: 5000, badSec: 6, severeSec: 3, firstUpMs: 8000, upMs: 20000, upMaxMs: 300000, trialMs: 20000, futileMs: 300000, futileMaxMs: 1800000, stillSec: 5, wakeMs: 20000 };

  // 1080p-də aparat kodlayıcısı ilə əlavə bitrate: yalnız ölçülmüş bant genişliyi bir müddət xeyli artıq qalanda verilir,
  // çatmayanda dərhal geri alınır (kamera və səs ayrıca bağlantıdadır, onlara yer qalmalıdır). Hər geri alınmadan sonra növbəti
  // cəhd iki dəfə gec olur (ən çox 5 dəqiqə): sərhəddə olan internetdə hədd hər 10 saniyədən bir o yan-bu yana getməsin
  const BOOST = { minH: 1000, kbps: [11000, 14000], up: 1.25, down: 1.1, holdMs: 10000, holdMaxMs: 300000 };
  function bitrate() {
    let kbps = 0, key = '', since = null, hold = BOOST.holdMs;
    return {
      get kbps() { return kbps; },
      // Yeni hədd (kbps); dəyişməyibsə null
      tick(rung, { hw, avail }, now) {
        const old = kbps, id = `${rung.h}@${rung.fps}`;
        if (id !== key) { key = id; kbps = rung.kbps; since = null; hold = BOOST.holdMs; } // başqa pillə: onun öz həddindən başlayır
        const steps = [rung.kbps, ...(hw && rung.h >= BOOST.minH ? BOOST.kbps.filter((k) => k > rung.kbps) : [])];
        if (!steps.includes(kbps)) kbps = rung.kbps;
        if (avail > 0) {
          if (kbps > rung.kbps && avail < kbps * BOOST.down) { kbps = steps.findLast((k) => k === rung.kbps || avail >= k * BOOST.down); since = null; hold = Math.min(BOOST.holdMaxMs, hold * 2); }
          const next = steps[steps.indexOf(kbps) + 1];
          if (!next || avail < next * BOOST.up) since = null;
          else if (since === null) since = now;
          else if (now - since >= hold) { kbps = next; since = null; }
        } else since = null; // ölçmə yoxdur: qaldırılmır
        return kbps === old ? null : kbps;
      },
    };
  }

  // Mənbənin sahəsinə uyğun hündürlük (16:9 ekvivalenti): pəncərə paylaşımı istənilən nisbətdə ola bilər
  const eqHeight = (w, h) => (w > 0 && h > 0 ? Math.sqrt((w * h * 9) / 16) : 0);

  function ladder(w, h, fps = 30) {
    const src = eqHeight(w, h) || 1080;
    const list = STEPS.filter((s) => s.h < src * 0.95).map((s) => ({ ...s, scale: src / s.h, fps: 30 }));
    // Birinci pillə — mənbənin öz ölçüsü
    const near = STEPS.find((s) => s.h <= src * 1.05) || STEPS.at(-1);
    list.unshift({ ...near, h: Math.round(src), scale: 1, fps: 30, netOnly: false });
    if (fps > 30) list.unshift({ ...list[0], fps, kbps: Math.round(list[0].kbps * 1.5), need: Math.round(list[0].need * 1.5) });
    return list;
  }
  // Aparat kodlayıcısı olmayan zəif kompüter ən çox 900p/30-dan başlayır (yuxarı özü qalxır), qalanları birincidən
  function startIndex(rungs, { hw, cores } = {}) {
    if (hw || !(cores > 0) || cores > 8) return 0;
    const i = rungs.findIndex((r) => r.h <= 920 && r.fps <= 30);
    return i < 0 ? 0 : i;
  }

  // Pillələr yenidən qurulub (cur — indiki pillə, index — onun yeri): harada davam etmək. Tapılmış hündürlük saxlanılır.
  // fpsOnly: yalnız kadr sürəti dəyişib — ölçü heç düşmür, aparat kodlayıcısı ilə ən yuxarıda idisə, 60-a birbaşa keçir
  function reindex(rungs, cur, { index, start, hw, fpsOnly = false }) {
    const k = rungs.findIndex((r) => r.h <= cur.h * 1.05 && r.fps <= cur.fps);
    if (fpsOnly) return index === 0 && hw ? 0 : Math.max(0, k);
    return Math.max(start, k);
  }

  // Bir saniyəlik ölçmənin qiyməti. Səbəb: capture yoxdur (idle) | capture | cpu | network | receiver
  // m: { cap, sent, encMs, avail, limit, playing, film, rx: { recv, dec } }; playing — Kino-da film həqiqətən oynayır,
  // film — videonun öz kadr sürəti (pleyer göstərirsə); beat — filmin tempi (pace): 24 FPS-lik filmdə bir kadra 33 yox, 41 ms vaxt var
  function judge(m, rung, beat = rung.fps) {
    const fps = rung.fps;
    // Film oynayır, amma görüntü seyrək tutulur: GPU çatdırmır (kodlayıcıya az kadr gəlir, ona görə aşağıda görünməzdi)
    const need = Math.min(fps, 30) * 0.65;
    if (m.playing && m.cap >= 3 && m.cap < need) return { state: 'bad', why: 'capture', severe: m.cap < need * 0.5 };
    if (!(m.cap >= 10) || !Number.isFinite(m.sent)) return { state: 'idle' }; // dayanmış film / statik ekran: qərar yoxdur
    const want = Math.min(fps, m.cap);
    const ratio = m.sent / want;
    // Təxmin tək başına dəlil deyil: sakit səhnədə az bit gedir və Chromium-un bant təxmini aşağı qala bilər
    const net = Number.isFinite(m.avail) && m.avail > 0 && m.avail < rung.need;
    if (net && (m.limit === 'bandwidth' || ratio < 0.92)) return { state: 'bad', why: 'network', severe: m.avail < rung.need * 0.5 };
    if (Number.isFinite(m.encMs) && m.encMs > 950 / beat) return { state: 'bad', why: 'cpu', severe: m.encMs > 2000 / beat };
    if (ratio < 0.8) return { state: 'bad', why: m.limit === 'bandwidth' ? 'network' : 'cpu', severe: ratio < 0.5 };
    const rx = m.rx;
    if (rx && rx.recv >= 10 && Number.isFinite(rx.dec) && rx.dec < rx.recv * 0.75) return { state: 'bad', why: 'receiver', severe: rx.dec < rx.recv * 0.5 };
    const calm = ratio >= 0.92 && !(m.encMs > 650 / beat) && !(rx && rx.recv >= 10 && rx.dec < rx.recv * 0.92);
    return { state: calm ? 'good' : 'fair' };
  }

  // Axıcılıq 0..1: zəncirin ən zəif halqasının fps-i / mümkün olan fps
  function flow(m, rung, beat = rung.fps) {
    const f = Math.min(m.cap, m.sent, m.rx && m.rx.recv >= 10 ? m.rx.dec : Infinity);
    return Math.min(1, f / (m.playing ? beat : Math.min(rung.fps, m.cap)));
  }
  // Filmin öz tempi (24–30): pleyer videonun sürətini göstərirsə, odur; göstərmirsə, son 2 dəqiqənin tutma sürəti. 23-dən az
  // tutma film tempi deyil, geri qalmadır — onda, eləcə də 60 FPS-lik pillədə pillənin öz sürəti götürülür
  function pace() {
    const list = [];
    return {
      push(cap) { if (cap >= 10) { list.push(cap); if (list.length > 120) list.shift(); } },
      beat(rung, film) {
        if (rung.fps > 30) return rung.fps;
        const p = film >= 10 ? film : [...list].sort((a, b) => a - b)[Math.floor(list.length * 0.8)];
        return film >= 10 || p >= 22.5 ? Math.min(rung.fps, Math.max(24, p)) : rung.fps;
      },
    };
  }
  // Neçə pillə düşmək: 60 → 30 fps həmişə bir pillə; kompüter çatdırmırsa piksel sayı axıcılığa mütənasib azaldılır
  // (11/30 fps ⇒ pikselin ~40%-i); internet çatmırsa mövcud sürətə sığan pillə
  function downTo(rungs, i, why, ratio, avail) {
    const last = rungs.findLastIndex((r) => why === 'network' || !r.netOnly);
    if (i >= last) return i;
    if (rungs[i + 1].fps < rungs[i].fps) return i + 1;
    let k = i + 1;
    if (why === 'network') while (k < last && avail > 0 && rungs[k].need > avail) k++;
    else while (k < last && (rungs[k].h / rungs[i].h) ** 2 > ratio * 1.1) k++;
    return k;
  }

  // Vəziyyət maşını: tick(ölçmə, vaxt) → null və ya { from, to, why }.
  // Hər düşmə sınaqdır: axıcılıq nəzərəçarpacaq artmasa (darboğaz ölçü deyil — məs. videokart başqa işlə doludur),
  // ölçü geri qaytarılır ('no-gain') və bir müddət təkrar yoxlanılmır: həm bulanıq, həm də qırıq görüntü olmasın.
  // goal — müvəqqəti düşmədən sonra qayıdılacaq pillə (pəncərə ölçüsü dəyişəndə əvvəlki idarəçidən keçir)
  function controller(rungs, start = 0, goal = null) {
    let i = start, since = null, bad = 0, badAt = {}, sum = 0, n = 0, goodFrom = 0, raisedAt = 0, raisedFrom = 0;
    let upMs = start > 0 ? T.firstUpMs : T.upMs; // ehtiyatla aşağıdan başlayan: ilk yoxlama tez
    let trial = null, futileUntil = 0, futileMs = T.futileMs;
    // Səhifə hərəkətsiz qalanda az bit gedir və Chromium-un internet təxmini çox aşağı düşür. Film başlayanda bu təxmin bir
    // neçə saniyə yanlış qalır: həmin vaxtdakı 'network' düşməsi müvəqqətidir, təxmin düzələn kimi əvvəlki pilləyə (home) qayıdılır
    let still = 0, wokeAt = -Infinity, home = goal !== null && goal < start ? goal : null;
    // keep — müvəqqəti düşmədən əvvəl öyrənilmiş gözləmə (hər pauzada sıfırlansaydı, zəif internetdə ölçü yellənərdi);
    // settled — qalxma 1 dəqiqə dözsə, növbəti qalxmaya qədər gözləmə
    let keep = T.upMs, settled = T.upMs;
    const film = pace();
    const calm = () => { bad = 0; badAt = {}; sum = 0; n = 0; };
    const move = (to, why, now) => {
      const from = i;
      i = to; since = now; goodFrom = 0;
      calm();
      return { from, to, why };
    };
    return {
      get index() { return i; },
      get rung() { return rungs[i]; },
      get upMs() { return upMs; },
      // Yeni pillələrdə (pəncərə ölçüsü dəyişib) müvəqqəti düşmədən sonra qayıdılacaq yer; first — onların başlanğıcı
      goalIn(next, first) { return home === null ? null : home === 0 ? first : reindex(next, rungs[home], { start: first }); },
      tick(m, now) {
        if (since === null) since = wokeAt = now; // paylaşım və ya yeni ölçü təzəcə başlayıb: təxmin hələ oturuşmayıb
        if (now - since < T.grace) return null; // yeni ölçüdə kodlayıcı və şəbəkə təxmini oturuşur
        if (Number.isFinite(m.sent)) film.push(m.cap);
        const beat = film.beat(rungs[i], m.film), j = judge(m, rungs[i], beat);
        if (j.state === 'idle') { still++; calm(); goodFrom = 0; return null; }
        if (still >= T.stillSec) { wokeAt = now; raisedAt = 0; } // pauzadan əvvəlki qalxma bu düşməyə görə uğursuz sayılmasın
        still = 0;
        if (trial && j.why === 'network') trial = null; // sınaq vaxtı internet düşdü — müqayisə mənasızdır
        if (trial) {
          trial.sum += flow(m, rungs[i], beat);
          if (++trial.n < T.badSec) return null;
          const { from, before } = trial, after = trial.sum / trial.n;
          trial = null;
          if (after < before * 1.2 && after < 0.9) {
            futileUntil = now + futileMs;
            futileMs = Math.min(T.futileMaxMs, futileMs * 2);
            raisedAt = 0;
            return move(from, 'no-gain', now);
          }
        }
        if (j.state === 'bad') {
          goodFrom = 0;
          bad += j.severe ? T.badSec / T.severeSec : 1;
          badAt[j.why] = (badAt[j.why] || 0) + 1;
          sum += flow(m, rungs[i], beat); n++;
          if (bad < T.badSec) return null;
          const why = Object.entries(badAt).sort((a, b) => b[1] - a[1])[0][0];
          const before = sum / n;
          const to = downTo(rungs, i, why, before, m.avail);
          // Yuxarı cəhd alınmadı → dərhal geri (faydasızlıq müddətində də), növbəti cəhd daha gec
          const failedRaise = raisedAt && now - raisedAt < T.trialMs;
          if (to === i || (why !== 'network' && !failedRaise && now < futileUntil)) { calm(); return null; }
          const soft = why === 'network' && !failedRaise && now - wokeAt < T.wakeMs;
          if (soft) {
            if (home === null) { home = i; keep = Math.max(upMs, T.upMs); }
            upMs = T.firstUpMs;
          } else if (home !== null) { home = null; upMs = failedRaise ? T.upMs : keep; }
          if (failedRaise) upMs = Math.min(T.upMaxMs, upMs * 2);
          raisedAt = 0;
          if (why !== 'network' && !failedRaise) trial = { from: i, before, sum: 0, n: 0 };
          // Alınmayan qalxma: bir pillə geri; internetə görədirsə, sürətə sığana, ən çoxu qalxmanın başladığı pilləyə
          const back = why === 'network' ? Math.min(to, raisedFrom) : i + 1;
          return { ...move(failedRaise ? back : to, why, now), soft };
        }
        bad = Math.max(0, bad - 1);
        if (!bad) calm();
        if (j.state !== 'good') { goodFrom = 0; return null; }
        goodFrom ||= now;
        if (raisedAt && now - raisedAt > 60000) { raisedAt = 0; if (home === null) upMs = settled; }
        const up = rungs[i - 1];
        if (!up || now - goodFrom < upMs) return null;
        if (Number.isFinite(m.avail) && m.avail > 0 && m.avail < up.need * 1.15) return null; // şəbəkə hələ çatmır
        let to = i - 1;
        if (home !== null && m.avail > 0) while (to > home && m.avail >= rungs[to - 1].need * 1.15) to--;
        settled = home === null ? T.upMs : keep;
        if (home !== null && to <= home) home = null;
        raisedFrom = i;
        const r = move(to, 'recovered', now);
        if (home === null) upMs = Math.max(upMs, settled);
        raisedAt = now;
        return r;
      },
    };
  }
  // ---- H.264 aparat kodlayıcısı ----
  // Windows-da Chromium aparat H.264-ü yalnız Baseline/Main/High kimi elan edir; Constrained Baseline (42e0, həm də
  // profil yazılmayanda standart) orada söndürülüb (kPlatformH264CbpEncoding). Yalnız 42e0 soruşulanda cavab həmişə
  // "yox" idi. High siyahıda yoxdur: onun proqram kodlayıcısı yoxdur, aparat düşsə ehtiyat variant qalmazdı.
  const H264_PROFILES = ['42001f', '4d001f', '42e01f'];
  const h264Type = (p) => `video/H264;level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=${p}`;
  // probe(contentType) → Promise<bool>; aparatda işləyən ilk profil və ya null
  async function h264Profile(probe) {
    for (const p of H264_PROFILES) if (await probe(h264Type(p))) return p;
    return null;
  }
  // m=video sətrində H.264 birinci yerə keçir (packetization-mode=1, sonra aparatda yoxlanılmış profil).
  // Profilin ilk 4 işarəsi tutuşdurulur: son ikisi səviyyədir (level) və siyahıda fərqli ola bilər.
  function h264First(sdp, profile) {
    return sdp.replace(/^(m=video \d+ [^ ]+ )([\d ]+)$/m, (all, head, list) => {
      const pts = list.trim().split(' ');
      const has = (pt, re) => new RegExp(`^a=${re.replace('PT', pt)}`, 'mi').test(sdp);
      const pm1 = (pt) => has(pt, 'fmtp:PT .*packetization-mode=1');
      const hw = (pt) => !!profile && has(pt, `fmtp:PT .*profile-level-id=${profile.slice(0, 4)}`);
      const h = pts.filter((pt) => has(pt, 'rtpmap:PT H264/90000')).sort((a, b) => pm1(b) - pm1(a) || hw(b) - hw(a));
      return h.length ? head + [...h, ...pts.filter((pt) => !h.includes(pt))].join(' ') : all;
    });
  }
  // ---------- Kino pleyerinin 2 saniyəlik ölçmələri (main/media.js) ----------
  // s: { vid, t, total, dropped, seeking, ahead, maxGapMs, paused, rate }. Başqa video, sarıma, pauza və ya
  // sıfırlanmış sayğac (YouTube keyfiyyəti dəyişəndə) müqayisə olunmur.
  const comparable = (p, s) => !!p && !!s && p.vid === s.vid && !p.paused && !s.paused && p.seeking === s.seeking
    && s.total >= p.total && s.dropped >= p.dropped && s.t > p.t;
  const rateOf = (p, s) => ((s.total - p.total) / (s.t - p.t)) * (s.rate > 0 ? s.rate : 1);
  const FREEZE = { drops: 5, gapMs: 350, ahead: 3, count: 4, windowMs: 60000 };
  // Kadr itib. Uzun fasilə yalnız adi videoda donmadır (saniyədə 1 kadrlıq musiqi videosunda normaldır)
  const lost = (p, s) => s.dropped - p.dropped >= FREEZE.drops || (s.maxGapMs >= FREEZE.gapMs && rateOf(p, s) >= 5);
  const median = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];

  // Videonun öz kadr sürəti: açılan kadr / video vaxtı. 30 FPS-lik filmi saniyədə 60 dəfə tutmaq videokarta boş yükdür.
  // Donandan sonra kadrlar yığın halında açılır, ona görə tək ölçməyə yox, ortancaya baxılır; 30-a düşməyə isə yalnız
  // itkisiz ölçmələr qərar verir (donanda kadr azlığı videonun yox, kompüterindir).
  function fpsWatch() {
    let prev = null, list = [], fps = 30;
    return {
      get fps() { return fps; },
      // Videonun öz sürəti (itkisiz ölçmələrin ortancası); hələ bilinmirsə, null
      get rate() { const c = list.filter((x) => !x.lost).map((x) => x.f); return c.length >= 3 ? Math.round(median(c) * 10) / 10 : null; },
      push(s) {
        if (!s || !prev || s.vid !== prev.vid || s.total < prev.total) list = []; // başqa video: köhnə ölçmələr qarışmasın
        if (comparable(prev, s) && s.t - prev.t > 0.5) {
          list.push({ f: rateOf(prev, s), lost: lost(prev, s) });
          if (list.length > 5) list.shift();
          const m = median(list.map((x) => x.f));
          if (list.length >= 3 && m >= 45) fps = 60;
          else {
            const clean = list.filter((x) => !x.lost).map((x) => x.f);
            if (list.length === 5 && clean.length >= 3 && median(clean) < 40) fps = 30;
          }
        }
        prev = s || null;
        return fps;
      },
    };
  }

  // Təkrarlanan donma: bufer ölçmənin əvvəlində də, sonunda da doludur (internet və ya sarıma deyil), video oynayır, amma
  // kadrlar itir. 60 saniyədə 4 pis ölçmə → true
  function freezeWatch() {
    let prev = null, bad = [];
    return {
      push(s, now) {
        if (comparable(prev, s) && prev.ahead > FREEZE.ahead && s.ahead > FREEZE.ahead && lost(prev, s)) bad.push(now);
        prev = s || null;
        bad = bad.filter((t) => now - t < FREEZE.windowMs);
        return bad.length >= FREEZE.count;
      },
    };
  }

  return { BOOST, bitrate, reindex, fpsWatch, freezeWatch, STEPS, T, eqHeight, ladder, startIndex, judge, flow, pace, downTo, controller, H264_PROFILES, h264Type, h264Profile, h264First };
});
