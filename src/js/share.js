// Synpeer — Ekran paylaşımı: başlat/dayandır, desktop ekran seçicisi
'use strict';

// =====================================================================
// Ekran paylaşımı
// =====================================================================
function toggleShare() {
  if (!canShare) return;
  if (syncOn()) syncClose();
  else if (S.screenStream) stopShare();
  else if (isDesktop) openPicker();
  else captureDisplay(true, false);
}

// Kino-nun "ölçü tutucusu": Chromium tutulan saytın tam ekran ölçüsünü BİRİNCİ tutmadan götürür. Yüksək miqyaslı ekranda əsas
// tutma birinci olsa, tam ekran 1080p əvəzinə 4K çəkilir və video donur. Buna görə əvvəlcə kiçik (saniyədə 5 kadr) tutma açılır
// və paylaşım bitənə qədər qalır. Alınmasa, paylaşım onsuz davam edir (əvvəlki kimi).
const HOLD_WAIT_MS = 4000;
const HOLD_FPS = 5; // 1 olsa, ilk kadr (açılış) 1–2 saniyə gecikir
async function filmHoldStart() {
  let late = false;
  try {
    const h = await window.desktop.film.hold?.();
    if (!h) return null;
    const got = navigator.mediaDevices.getUserMedia({ audio: false, video: { mandatory: {
      chromeMediaSource: 'tab', chromeMediaSourceId: h.id, maxWidth: h.width, maxHeight: h.height, maxFrameRate: HOLD_FPS } } });
    got.then((s) => { if (late) stopTracks(s); }, () => {});
    const s = await Promise.race([got, new Promise((_r, rej) => setTimeout(() => { late = true; rej(new Error('timeout')); }, HOLD_WAIT_MS))]);
    dEvent('film-hold', { w: h.width, h: h.height });
    return s;
  } catch (e) {
    dEvent('film-hold', { failed: e.name + ': ' + e.message });
    return null;
  }
}
const stopTracks = (s) => s?.getTracks().forEach((t) => t.stop());

// Qaytarır: tutma alındı?
async function captureDisplay(wantAudio, fromPicker, film = false) {
  let hold = null;
  try {
    if (film) {
      // Kino brauzeri: sayt birbaşa tutulur, səs yalnız filmdən
      const audio = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 2 };
      hold = await filmHoldStart();
      // Gözləyərkən partnyor birgə izləmə açıb: Kino-nun yerini onun görünüşü tutub, o tutulmamalıdır
      if (syncOn()) { stopTracks(hold); return false; }
      await window.desktop.film.select(); // seçim tutmadan dərhal əvvəl: gözləyərkən başqa mənbə seçilə bilərdi
      const [w, h] = filmHD ? [1920, 1080] : [1600, 900];
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: { width: { ideal: w }, height: { ideal: h }, frameRate: { ideal: 30 } }, audio });
      if (syncOn()) { stopTracks(stream); stopTracks(hold); return false; }
      setupShare(stream, true, true);
      S.filmHold = hold;
      return true;
    }
    const opts = {
      video: { frameRate: { ideal: shareFps() }, width: { ideal: 1920 }, height: { ideal: 1080 } },
      // Film səsi üçün emal söndürülür; restrictOwnAudio — tətbiqin öz səsini (partnyorun səsi) çıxarır
      audio: wantAudio
        ? { echoCancellation: false, noiseSuppression: false, autoGainControl: false, restrictOwnAudio: true, channelCount: 2 }
        : false,
    };
    if (!isDesktop) Object.assign(opts, { systemAudio: 'include', selfBrowserSurface: 'exclude', surfaceSwitching: 'include' });
    setupShare(await navigator.mediaDevices.getDisplayMedia(opts), wantAudio);
    return true;
  } catch (e) {
    stopTracks(hold);
    dEvent('capture-error', { name: e.name, film });
    if (fromPicker) sys('Seçilən mənbə tutula bilmədi — pəncərə bağlanıb ola bilər, yenidən cəhd et.', 'warn');
    else if (e.name !== 'NotAllowedError' && e.name !== 'AbortError') sys('Ekran paylaşımı alınmadı: ' + e.message, 'warn');
    return false;
  }
}

function setupShare(stream, wantAudio, film = false) {
  if (!film) syncClose(); // birgə izləmə açıqdırsa, bağlanır: ikisi eyni anda ola bilməz
  if (S.screenStream) stopShare(true, !film); // yeni Kino paylaşımı köhnəni əvəz edirsə, Kino-nu bağlama
  S.screenStream = stream;
  S.filmShare = film;
  Q.filmFps = 30;
  S.shareStartedAt = Date.now();
  screenFails = 0;
  Q.warned = false;
  const v = stream.getVideoTracks()[0];
  DM.captureStart(stream, film);
  if (v) {
    v.contentHint = 'motion'; // film: kəskinlikdən çox axıcılıq vacibdir
    v.onended = () => {
      if (S.screenStream !== stream) return;
      if (!film) sys('Paylaşılan pəncərə və ya ekran bağlandı — paylaşım dayandı.', 'warn');
      stopShare();
    };
  }
  const a = stream.getAudioTracks()[0];
  if (wantAudio && !a) {
    sys(isDesktop ? '⚠️ Səs tutulmadı — yalnız görüntü gedir.'
      : '⚠️ Səs paylaşılmır! Tab seçərkən "Share tab audio" işarələ.', 'warn');
  }
  if (film) sys('🎬 Kino brauzeri paylaşılır. Filmi səhnənin üzərində klikləyib idarə et — arxa fonda dayanmayacaq.');
  else if (a && isDesktop && a.getSettings().restrictOwnAudio !== true) {
    sys('ℹ️ Sistem səsi paylaşılır. Partnyor öz səsini exo kimi eşidirsə, qulaqlıq tax və partnyorun səsini bir az azalt.', 'warn');
  }
  callScreen();
  render();
}

function stopShare(notify = true, closeFilm = true) {
  const stream = S.screenStream;
  if (!stream) return;
  S.screenStream = null;
  qualityStop();
  dEvent('share-stop', { sec: Math.round((Date.now() - S.shareStartedAt) / 1000), film: S.filmShare });
  if (S.filmShare) {
    S.filmShare = false;
    setFilmKeys(false);
    if (closeFilm && hasFilm) window.desktop.film.nav('close').catch(() => {});
  }
  const out = S.screenOut;
  S.screenOut = null;
  if (notify) send({ type: 'screen-stop', id: out?.connectionId });
  stopTracks(stream);
  stopTracks(S.filmHold);
  S.filmHold = null;
  if (out) out.close();
  render();
}

// ---------- Desktop ekran seçicisi ----------
let pickerKind = hasFilm ? 'film' : 'window';
el.filmTab.classList.toggle('hidden', !hasFilm);
document.querySelectorAll('.tab').forEach((tab) => {
  tab.onclick = () => { pickerKind = tab.dataset.kind; showPickerKind(); };
});

function showPickerKind() {
  document.querySelectorAll('.tab').forEach((t) => {
    t.classList.toggle('active', t.dataset.kind === pickerKind);
    t.setAttribute('aria-selected', String(t.dataset.kind === pickerKind));
  });
  const film = pickerKind === 'film';
  el.filmPanel.classList.toggle('hidden', !film);
  el.sources.classList.toggle('hidden', film);
  el.audioOpt.classList.toggle('hidden', film || window.desktop.platform !== 'win32');
  el.pickerHint.classList.toggle('hidden', film);
  if (film) setTimeout(() => el.filmUrl.focus(), 30);
  else loadSources();
}

// Növbəti paylaşımın kadr sürəti (kompüter çatdırmasa quality.js özü 30-a qayıdır)
el.fpsCheck.checked = shareFps() === 60;
el.fpsCheck.onchange = () => store.set('wp-fps', el.fpsCheck.checked ? '60' : '30');

el.pickerClose.onclick = () => hideModal(el.picker);
el.picker.addEventListener('mousedown', (e) => e.target === el.picker && hideModal(el.picker));

function openPicker() {
  const win = window.desktop.platform === 'win32';
  el.pickerHint.textContent = win
    ? 'Pəncərə seçsən də, səs bütün sistemdən gəlir — başqa proqramların səsini (musiqi, bildiriş) söndür.'
    : 'Bu əməliyyat sistemində tətbiq sistem səsini paylaşa bilmir, yalnız görüntü gedəcək.';
  showModal(el.picker);
  showPickerKind();
}

async function loadSources() {
  el.sources.replaceChildren(...Array.from({ length: 6 }, () => Object.assign(document.createElement('div'), { className: 'skeleton' })));
  let list = [];
  try {
    list = await window.desktop.getSources();
  } catch (e) {
    el.sources.replaceChildren(Object.assign(document.createElement('div'), { className: 'empty', textContent: 'Mənbələr alınmadı: ' + e.message }));
    return;
  }
  const items = list.filter((s) => (pickerKind === 'screen' ? s.isScreen : !s.isScreen));
  if (!items.length) {
    el.sources.replaceChildren(Object.assign(document.createElement('div'), {
      className: 'empty',
      textContent: pickerKind === 'window' ? 'Açıq pəncərə tapılmadı — "Ekranlar" tabına bax.' : 'Heç nə tapılmadı',
    }));
    return;
  }
  el.sources.replaceChildren(...items.map((s) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'source';
    btn.title = s.name;
    const thumb = s.thumb ? Object.assign(document.createElement('img'), { src: s.thumb, alt: '' })
      : Object.assign(document.createElement('div'), { className: 'noimg' });
    const label = Object.assign(document.createElement('span'), { textContent: s.name });
    btn.append(thumb, label);
    btn.onclick = () => pickSource(s.id);
    return btn;
  }));
  el.sources.querySelector('.source')?.focus();
}

async function pickSource(id) {
  if (el.sources.classList.contains('busy')) return; // iki dəfə klik
  el.sources.classList.add('busy');
  try {
    const audio = window.desktop.platform === 'win32' && el.audioCheck.checked;
    await window.desktop.selectSource(id, audio);
    hideModal(el.picker);
    await captureDisplay(audio, true);
  } finally {
    el.sources.classList.remove('busy');
  }
}
