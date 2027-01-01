// Synpeer — Birgə pleyer paneli (Kino): oynat/dayandır, irəli/geri, zaman xətti, 3-2-1 geri sayım
'use strict';

// =====================================================================
// Pleyer paneli (Kino): oynat/dayandır, irəli/geri, zaman xətti — hər iki tərəfdə.
// Paylaşan tərəf vəziyyəti main-dən alır və partnyora göndərir; partnyorun əmrləri
// yalnız bu pleyer əmrləridir (klaviatura/siçan ona verilmir).
// =====================================================================
const M = { st: null, at: 0, seeking: false, cmdTimes: [], cd: null };
const fmtTime = (x) => {
  if (!Number.isFinite(x)) return '0:00';
  x = Math.max(0, Math.floor(x));
  const h = Math.floor(x / 3600), m = Math.floor((x % 3600) / 60), sec = String(x % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
};
const mediaLocal = () => S.filmShare && !!S.screenStream;
const mediaRemote = () => !!S.remoteScreen && !S.screenStream;
// paused — düymənin göstərdiyi istək; held — vaxt getmir (birgə izləmədə o biri tərəf gözlənilir)
function setMedia(st) {
  const ok = !!st?.ok && Number.isFinite(st.t);
  M.st = ok ? { ok, t: st.t, d: Number.isFinite(st.d) && st.d > 0 ? st.d : null, paused: !!st.paused, held: !!(st.held ?? st.paused) } : null;
  M.at = performance.now();
  renderMedia();
}
function mediaNow() {
  if (!M.st) return 0;
  const t = M.st.held ? M.st.t : M.st.t + (performance.now() - M.at) / 1000;
  return M.st.d ? Math.min(t, M.st.d) : t;
}
function mediaVisible() {
  if (syncOn()) return !!M.st;
  if (!M.st) return false;
  if (mediaLocal()) return filmCtl() || (!S.pinCam && S.film.open); // partnyor hələ gəlməyibsə də, öz filmimi idarə edirəm
  return S.admitted && mediaRemote() && !S.pinCam;
}
// Film rejimində aşağı zolaq: pleyer paneli düymələrlə bir sıraya sığırsa — bir sıra, yoxsa iki sıra
function layoutBars() {
  const sm = el.room.classList.contains('screen-mode');
  const th = el.theater;
  const dockW = el.dock.offsetWidth || 560;
  th.style.setProperty('--dock-w', `${dockW}px`);
  th.style.setProperty('--cams-w', `${camsDock(sm)}px`);
  const media = sm && !el.mediaBar.classList.contains('hidden');
  const row = media && th.clientWidth - dockW - 36 >= 580;
  el.room.classList.toggle('bars-row', row);
  el.room.classList.toggle('bars-stack', media && !row);
  camsPlace();
}
let layoutRaf = 0;
const queueLayout = () => { if (!layoutRaf) layoutRaf = requestAnimationFrame(() => { layoutRaf = 0; layoutBars(); }); };
window.addEventListener('resize', queueLayout);
if (window.ResizeObserver) { const ro = new ResizeObserver(queueLayout); ro.observe(el.theater); ro.observe(el.dock); ro.observe(el.remoteTile); ro.observe(el.localTile); }

function renderMedia() {
  const on = mediaVisible();
  // Saniyədə 4 dəfə çağırılır: düzən yalnız panel görünəndə/itəndə yenidən hesablanır (ölçü dəyişməsini ResizeObserver tutur)
  if (el.mediaBar.classList.contains('hidden') === on) queueLayout();
  el.mediaBar.classList.toggle('hidden', !on);
  el.stage.classList.toggle('has-media', on);
  if (!on) return;
  const paused = M.st.paused;
  setIcon(el.mbPlay, paused ? 'play' : 'pause');
  el.mbPlay.classList.toggle('paused', paused);
  el.mbCount.classList.toggle('hidden', !paused || !!M.cd || (syncOn() ? Y.T?.play || !peerIn() : !S.admitted));
  const d = M.st.d;
  const t = mediaNow();
  el.mbTime.textContent = fmtTime(t);
  el.mbDur.textContent = d ? fmtTime(d) : 'canlı';
  el.mbSeek.disabled = !d;
  el.mbBack.disabled = el.mbFwd.disabled = !d;
  if (!M.seeking) el.mbSeek.value = d ? String(Math.round((t / d) * 1000)) : '0';
  el.mbFill.style.width = `${(Number(el.mbSeek.value) / 10).toFixed(2)}%`;
}
setInterval(() => { if (M.st && !M.st.paused && !document.hidden && mediaVisible()) renderMedia(); }, 250);

const MEDIA_CMDS = new Set(['toggle', 'play', 'pause', 'seek', 'seekTo']);
const cmdLabel = (a, v, pausedBefore) => (a === 'toggle' ? (pausedBefore ? '▶' : '⏸') : a === 'pause' ? '⏸' : a === 'play' ? '▶'
  : a === 'seek' ? (v < 0 ? `⟲ ${Math.abs(v)} san` : `⟳ ${v} san`) : `⏩ ${fmtTime(v)}`);
function mediaCmd(a, v) {
  if (!MEDIA_CMDS.has(a) || !M.st) return;
  const label = cmdLabel(a, v, M.st.paused);
  if (syncOn()) { syncCmd(a, v); osd(label, null); return; }
  if (mediaLocal()) {
    window.desktop.film.media(a, v).then(setMedia).catch(() => {});
  } else if (mediaRemote()) {
    send({ type: 'fmc', a, v: Number.isFinite(v) ? v : 0 });
    // Dərhal cavab hissi: yerli göstəricini qabaqcadan yenilə (həqiqi vəziyyət 1 san ərzində gəlir)
    const t = mediaNow();
    if (a === 'toggle') M.st.paused = !M.st.paused;
    else if (a === 'play' || a === 'pause') M.st.paused = a === 'pause';
    else if (a === 'seek') M.st.t = Math.max(0, t + v);
    else if (a === 'seekTo') M.st.t = Math.max(0, v);
    if (a !== 'seek' && a !== 'seekTo') M.st.t = t;
    M.at = performance.now();
    renderMedia();
  } else return;
  osd(label, null);
}
// Partnyorun əmri (yalnız Kino paylaşan tərəfdə icra olunur)
function onPeerMediaCmd(d) {
  if (!mediaLocal() || !MEDIA_CMDS.has(d.a)) return;
  const now = Date.now();
  M.cmdTimes = M.cmdTimes.filter((x) => now - x < 1000);
  if (M.cmdTimes.length >= 8) return; // flood olmasın
  M.cmdTimes.push(now);
  const v = Number(d.v);
  const val = Number.isFinite(v) ? Math.max(-86400, Math.min(86400, v)) : 0;
  osd(cmdLabel(d.a, val, M.st?.paused), S.peerName);
  window.desktop.film.media(d.a, val).then(setMedia).catch(() => {});
}
function osd(label, who) {
  el.osd.textContent = who ? `${label}  ·  ${who}` : label;
  el.osd.classList.remove('hidden', 'show');
  void el.osd.offsetWidth; // animasiyanı yenidən başlat
  el.osd.classList.add('show');
  clearTimeout(osd.t);
  osd.t = setTimeout(() => el.osd.classList.add('hidden'), 1100);
}

// Chromium-un şəbəkə xətası kodu → anlaşılan səbəb
function loadError(code) {
  if (code === -106 || code === -21) return 'internet yoxdur.';
  if (code === -105 || code === -137) return 'belə ünvan tapılmadı — düz yazıldığına bax.';
  if (code === -118 || code === -7) return 'sayt cavab vermir.';
  if (code <= -200 && code > -300) return 'saytın təhlükəsizlik sertifikatı yararsızdır.';
  if (code === -20 || code === -27) return 'reklam bloklayıcı buraxmadı (🛡️ ilə söndürüb yoxla).';
  return `bağlantı alınmadı (${code}).`;
}

el.mbPlay.onclick = () => mediaCmd('toggle');
el.mbBack.onclick = () => mediaCmd('seek', -10);
el.mbFwd.onclick = () => mediaCmd('seek', 10);
el.mbSeek.addEventListener('pointerdown', () => { M.seeking = true; });
el.mbSeek.addEventListener('input', () => {
  M.seeking = true;
  el.mbFill.style.width = `${(Number(el.mbSeek.value) / 10).toFixed(2)}%`;
  if (M.st?.d) el.mbTime.textContent = fmtTime((Number(el.mbSeek.value) / 1000) * M.st.d);
});
el.mbSeek.addEventListener('change', () => {
  M.seeking = false;
  if (M.st?.d) mediaCmd('seekTo', Math.round((Number(el.mbSeek.value) / 1000) * M.st.d));
  el.mbSeek.blur();
});
// Dəyər dəyişmədən buraxılsa 'change' gəlmir — xətt donub qalmasın ('change' varsa, o əvvəl işləyir)
for (const ev of ['pointerup', 'pointercancel', 'blur']) el.mbSeek.addEventListener(ev, () => setTimeout(() => { M.seeking = false; }, 0));
el.mbCount.onclick = () => { if (syncOn() ? peerIn() : S.admitted) send({ type: 'cd' }); startCountdown(); };
if (hasFilm) {
  window.desktop.film.onMedia((st) => {
    if (document.readyState === 'loading') return; // sync.js hələ yüklənməyib; vəziyyət saniyədə bir təzələnir
    if (syncOn()) { pickVideo(st); return; }
    if (!mediaLocal()) { if (M.st && !mediaRemote()) setMedia(null); return; }
    setMedia(st);
    if (st?.ok) filmFpsSync(st.fps, st.rate);
    send({ type: 'fm', ok: !!st?.ok, t: st?.t, d: st?.d, p: !!st?.paused });
  });
  // Video ilişəndə (YouTube "Something went wrong") Kino səhifəni özü yeniləyib eyni yerdən davam edir
  window.desktop.film.onHeal?.((h) => {
    const phase = h?.phase;
    const at = Number(h?.t) > 1 ? ` (${fmtTime(Number(h.t))})` : '';
    const manual = h?.reason === 'manual';
    const text = phase === 'reload' ? (manual ? `🔄 Səhifə yenilənir — film${at} davam edəcək…` : `🔄 Video ilişdi — səhifə avtomatik yenilənir${at}…`)
      : phase === 'ok' ? (manual ? `▶ Film davam edir${at}` : `✅ Video bərpa olundu${at}`)
      : phase === 'fail' ? (manual ? '⚠️ Səhifə yeniləndi, amma video başlamadı — saytda ▶ bas.' : '⚠️ Video yenə də ilişir. Kino-da 🔄 düyməsi ilə səhifəni yeniləyin və ya başqa video seçin.')
      : phase === 'load-fail' ? `⚠️ Sayt açılmadı${h.host ? ` (${String(h.host).slice(0, 80)})` : ''}: ${loadError(Number(h.code))}`
      : phase === 'crash' ? '🔄 Saytın səhifəsi çökdü — yenidən açılır…'
      : phase === 'crash-stop' ? '⚠️ Saytın səhifəsi dalbadal çökür. 🔄 ilə yenidən yoxla və ya başqa sayt aç.'
      : '';
    if (!text) return;
    const bad = ['fail', 'load-fail', 'crash-stop'].includes(phase);
    sys(text, bad ? 'warn' : '');
    if (phase !== 'ok') osd(phase === 'load-fail' ? '⚠️ Sayt açılmadı' : bad ? '⚠️ Video ilişir' : manual ? '🔄 Yenilənir…' : '🔄 Bərpa olunur…');
    if (S.admitted && !manual && ['reload', 'ok', 'fail'].includes(phase)) send({ type: 'heal', p: phase, t: Number(h?.t) || 0 });
  });
}

// Dayanmış filmdə vəziyyət dəyişmir — sonradan qoşulan partnyor da görsün deyə arabir təkrarla
setInterval(() => {
  if (mediaLocal() && M.st && S.admitted) send({ type: 'fm', ok: true, t: mediaNow(), d: M.st.d, p: M.st.paused });
}, 3000);

// ---------- 3-2-1 geri sayım (hər iki ekranda eyni anda) ----------
function startCountdown() {
  if (M.cd) return;
  let n = 3;
  el.countdown.classList.remove('hidden');
  const step = () => {
    if (n > 0) {
      el.cdNum.textContent = String(n);
      el.cdText.textContent = n === 3 ? 'Hazır olun' : n === 2 ? 'Popkornu götür 🍿' : 'Başlayırıq!';
      el.countdown.classList.remove('beat');
      void el.countdown.offsetWidth;
      el.countdown.classList.add('beat');
      Sound.play('tick');
      n--;
      M.cd = setTimeout(step, 1000);
    } else {
      el.cdNum.textContent = '🍿';
      el.cdText.textContent = 'Xoş seyrlər!';
      Sound.play('go');
      if (syncOn()) { if (syncBoss()) syncCmd('play'); } else if (mediaLocal()) window.desktop.film.media('play').then(setMedia).catch(() => {});
      M.cd = setTimeout(() => { el.countdown.classList.add('hidden'); M.cd = null; renderMedia(); }, 900);
    }
  };
  step();
  renderMedia();
}
