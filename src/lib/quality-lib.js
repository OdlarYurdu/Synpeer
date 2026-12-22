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
  const T = { grace: 5000, badSec: 6, severeSec: 3, firstUpMs: 8000, upMs: 20000, upMaxMs: 300000, trialMs: 20000, futileMs: 300000, futileMaxMs: 1800000 };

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

  // Bir saniyəlik ölçmənin qiyməti. Səbəb: capture yoxdur (idle) | capture | cpu | network | receiver
  // m: { cap, sent, encMs, avail, limit, playing, rx: { recv, dec } }; playing — Kino-da film həqiqətən oynayır
  function judge(m, rung) {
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
    if (Number.isFinite(m.encMs) && m.encMs > 950 / fps) return { state: 'bad', why: 'cpu', severe: m.encMs > 2000 / fps };
    if (ratio < 0.8) return { state: 'bad', why: m.limit === 'bandwidth' ? 'network' : 'cpu', severe: ratio < 0.5 };
    const rx = m.rx;
    if (rx && rx.recv >= 10 && Number.isFinite(rx.dec) && rx.dec < rx.recv * 0.75) return { state: 'bad', why: 'receiver', severe: rx.dec < rx.recv * 0.5 };
    const calm = ratio >= 0.92 && !(m.encMs > 650 / fps) && !(rx && rx.recv >= 10 && rx.dec < rx.recv * 0.92);
    return { state: calm ? 'good' : 'fair' };
  }

  // Axıcılıq 0..1: zəncirin ən zəif halqasının fps-i / mümkün olan fps
  function flow(m, rung) {
    const f = Math.min(m.cap, m.sent, m.rx && m.rx.recv >= 10 ? m.rx.dec : Infinity);
    return f / (m.playing ? rung.fps : Math.min(rung.fps, m.cap));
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
  function controller(rungs, start = 0) {
    let i = start, since = null, bad = 0, badAt = {}, sum = 0, n = 0, goodFrom = 0, raisedAt = 0;
    let upMs = start > 0 ? T.firstUpMs : T.upMs; // ehtiyatla aşağıdan başlayan: ilk yoxlama tez
    let trial = null, futileUntil = 0, futileMs = T.futileMs;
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
      tick(m, now) {
        if (since === null) since = now;
        if (now - since < T.grace) return null; // yeni ölçüdə kodlayıcı və şəbəkə təxmini oturuşur
        const j = judge(m, rungs[i]);
        if (j.state === 'idle') { calm(); goodFrom = 0; return null; }
        if (trial && j.why === 'network') trial = null; // sınaq vaxtı internet düşdü — müqayisə mənasızdır
        if (trial) {
          trial.sum += flow(m, rungs[i]);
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
          sum += flow(m, rungs[i]); n++;
          if (bad < T.badSec) return null;
          const why = Object.entries(badAt).sort((a, b) => b[1] - a[1])[0][0];
          const before = sum / n;
          const to = downTo(rungs, i, why, before, m.avail);
          // Yuxarı cəhd alınmadı → dərhal geri (faydasızlıq müddətində də), növbəti cəhd daha gec
          const failedRaise = raisedAt && now - raisedAt < T.trialMs;
          if (to === i || (why !== 'network' && !failedRaise && now < futileUntil)) { calm(); return null; }
          if (failedRaise) upMs = Math.min(T.upMaxMs, upMs * 2);
          raisedAt = 0;
          if (why !== 'network' && !failedRaise) trial = { from: i, before, sum: 0, n: 0 };
          return move(failedRaise ? i + 1 : to, why, now);
        }
        bad = Math.max(0, bad - 1);
        if (!bad) calm();
        if (j.state !== 'good') { goodFrom = 0; return null; }
        goodFrom ||= now;
        if (raisedAt && now - raisedAt > 60000) { raisedAt = 0; upMs = T.upMs; }
        const up = rungs[i - 1];
        if (!up || now - goodFrom < upMs) return null;
        if (Number.isFinite(m.avail) && m.avail > 0 && m.avail < up.need * 1.15) return null; // şəbəkə hələ çatmır
        const r = move(i - 1, 'recovered', now);
        upMs = Math.max(upMs, T.upMs);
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
  return { STEPS, T, eqHeight, ladder, startIndex, judge, flow, downTo, controller, H264_PROFILES, h264Type, h264Profile, h264First };
});
