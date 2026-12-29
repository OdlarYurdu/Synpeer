// Synpeer — Kino brauzeri: ünvan paneli, naviqasiya, reklam bloklayıcı, siçan/klaviatura ötürülməsi
'use strict';

// ---------- Kino brauzeri ----------
function normalizeUrl(v) {
  const s = String(v || '').trim();
  if (!s) return 'https://www.google.com/';
  if (/^https?:\/\//i.test(s)) return s;
  if (!/\s/.test(s) && /^[\w-]+(\.[\w-]+)+(:\d+)?([/?#]\S*)?$/.test(s)) return 'https://' + s;
  return 'https://www.google.com/search?q=' + encodeURIComponent(s);
}

async function startFilm(raw) {
  if (el.filmForm.classList.contains('busy')) return;
  const url = normalizeUrl(raw);
  store.set('wp-film-url', url);
  el.filmForm.classList.add('busy');
  try {
    if (canSync && el.watchCheck.checked) { hideModal(el.picker); await startWatch(url); return; }
    if (syncOn()) syncClose();
    await window.desktop.film.open(url, filmHD);
    hideModal(el.picker);
    // Tutma alınmadısa gizli Kino pəncərəsi səslə oynamağa davam etməsin (onu bağlamağa düymə də olmazdı)
    if (!(await captureDisplay(true, true, true)) && !S.filmShare && !syncOn()) await window.desktop.film.nav('close');
  } catch (e) {
    sys('Kino brauzeri açılmadı: ' + e.message, 'warn');
  } finally {
    el.filmForm.classList.remove('busy');
  }
}
const watchLabel = () => { el.filmGo.textContent = el.watchCheck.checked ? 'Aç və birgə izlə' : 'Aç və paylaş'; };
el.watchCheck.checked = store.get('wp-watch') === '1';
el.watchCheck.onchange = () => { store.set('wp-watch', el.watchCheck.checked ? '1' : '0'); watchLabel(); };
el.watchOpt.classList.toggle('hidden', !window.desktop?.watch);
if (window.desktop?.watch) watchLabel();
el.filmUrl.value = store.get('wp-film-url', '') || '';
el.filmForm.onsubmit = (e) => { e.preventDefault(); startFilm(el.filmUrl.value); };

if (hasFilm) {
  window.desktop.film.onState((st) => {
    S.film = st && typeof st === 'object' ? st : { open: false };
    if (!S.film.open && S.filmShare) stopShare(); // pəncərə bağlandı → paylaşım da dayanır
    if (S.film.open && !S.film.loading && S.film.url && S.film.url !== S.histUrl) { S.histUrl = S.film.url; addHistory(S.film.url, S.film.title); }
    // Reklam bloklayıcı hazır olanda bu xəbər səhifə hələ yüklənərkən gələ bilər (sync.js yoxdur) — onda ilk render() çəkəcək
    if (document.readyState !== 'loading') renderFilmBar();
  });
}

function renderFilmBar() {
  const view = syncOn();
  const on = filmCtl() || view;
  el.fbShow.classList.toggle('hidden', view);
  el.fbSync.classList.toggle('hidden', !view);
  el.filmBar.classList.toggle('hidden', !on);
  el.stage.classList.toggle('film-ctl', on && !view);
  if (!on) { setFilmKeys(false); return; }
  el.fbBack.disabled = !S.film.back;
  el.fbFwd.disabled = !S.film.forward;
  if (document.activeElement !== el.fbUrl) el.fbUrl.value = S.film.url || '';
  el.fbReload.classList.toggle('spin', !!S.film.loading);
  el.fbReload.title = S.film.loading ? 'Dayandır' : 'Yenilə (video eyni saniyədən davam edir)';
  el.fbShow.title = S.film.visible ? 'Ayrıca pəncərəni gizlət' : 'Ayrıca pəncərədə aç (birbaşa idarə)';
  el.fbShow.setAttribute('aria-pressed', String(!!S.film.visible));
  const ab = S.film.adblock || {};
  const abOn = ab.enabled !== false;
  el.fbShield.classList.toggle('off', !abOn);
  el.fbShield.setAttribute('aria-pressed', String(abOn));
  el.fbShield.title = !abOn ? 'Reklam bloklayıcı bağlıdır — açmaq üçün klik'
    : !ab.ready ? 'Reklam bloklayıcı: filtrlər yüklənir…'
    : `Reklam bloklayıcı açıqdır (uBlock Origin filtrləri) — bu səhifədə ${ab.blocked || 0} sorğu bloklandı.\nSayt düzgün işləməsə, söndürmək üçün klik`;
  el.fbShieldCount.textContent = ab.blocked > 99 ? '99+' : String(ab.blocked || 0);
  el.fbShieldCount.classList.toggle('hidden', !abOn || !ab.blocked);
  const starred = isBookmarked(S.film.url);
  el.fbStar.classList.toggle('on', starred);
  el.fbStar.setAttribute('aria-pressed', String(starred));
  el.fbStar.title = starred ? 'Əlfəcinlərdən sil' : 'Əlfəcinlərə əlavə et';
}
el.fbStar.onclick = () => {
  if (!isWebUrl(S.film.url)) return;
  const on = toggleBookmark(S.film.url, S.film.title);
  renderFilmBar();
  sys(on ? `⭐ Əlfəcinlərə əlavə edildi: ${S.film.title || hostOf(S.film.url)}` : 'Əlfəcin silindi.', '', 'əlfəcin dəyişdi'); // səhifənin adı jurnala düşmür
};
const filmNav = (a) => window.desktop.film.nav(a).catch(() => {});
// Birgə izləmədə bu da istifadəçinin seçimidir (klik saytda olmadığı üçün main bunu görmür)
const userNav = (a) => { if (syncOn()) Y.user = true; filmNav(a); };
el.fbBack.onclick = () => userNav('back');
el.fbFwd.onclick = () => userNav('forward');
el.fbReload.onclick = () => filmNav(S.film.loading ? 'stop' : 'reload');
el.fbShow.onclick = () => filmNav(S.film.visible ? 'hide' : 'show');
el.fbClose.onclick = () => (syncOn() ? syncClose() : stopShare());
el.fbShield.onclick = async () => {
  const on = S.film.adblock?.enabled === false;
  try {
    S.film.adblock = await window.desktop.film.adblock(on);
    renderFilmBar();
    sys(on ? '🛡️ Reklam bloklayıcı açıldı, səhifə yenilənir.' : 'Reklam bloklayıcı söndürüldü, səhifə yenilənir.');
  } catch {}
};
el.fbForm.onsubmit = (e) => {
  e.preventDefault();
  const url = normalizeUrl(el.fbUrl.value);
  (syncOn() ? syncGo(url) : window.desktop.film.open(url)).catch((err) => sys('Açılmadı: ' + err.message, 'warn'));
  el.fbUrl.blur();
};

// Səhnədəki film gizli Kino pəncərəsinin "canlı görüntüsü"dür — siçan və klaviatura ora ötürülür
const filmCtl = () => S.filmShare && !!S.film.open && !S.pinCam && !!S.screenStream && el.stageVideo.srcObject === S.screenStream;
const modsOf = (e, buttons = 0) => [e.shiftKey && 'shift', e.ctrlKey && 'control', e.altKey && 'alt', e.metaKey && 'meta',
  buttons & 1 && 'leftbuttondown', buttons & 2 && 'rightbuttondown', buttons & 4 && 'middlebuttondown'].filter(Boolean);
const BUTTONS = ['left', 'middle', 'right'];
function filmPoint(e) {
  const v = el.stageVideo;
  const r = v.getBoundingClientRect();
  if (!v.videoWidth || !r.width) return null;
  const k = Math.min(r.width / v.videoWidth, r.height / v.videoHeight); // object-fit: contain
  const w = v.videoWidth * k, h = v.videoHeight * k;
  const x = (e.clientX - r.left - (r.width - w) / 2) / w;
  const y = (e.clientY - r.top - (r.height - h) / 2) / h;
  return x >= 0 && x <= 1 && y >= 0 && y <= 1 ? { x, y } : null;
}
function setFilmKeys(on) {
  if (S.filmKeys === on) return;
  S.filmKeys = on;
  el.filmHint.classList.toggle('hidden', !on);
  if (on && document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
}
el.stageVideo.addEventListener('pointerdown', (e) => {
  if (!filmCtl()) return;
  const p = filmPoint(e);
  if (!p) return;
  e.preventDefault();
  try { el.stageVideo.setPointerCapture(e.pointerId); } catch {}
  setFilmKeys(true);
  sendMove();
  window.desktop.film.input({ type: 'mouseDown', ...p, button: BUTTONS[e.button] || 'left', clickCount: e.detail || 1, modifiers: modsOf(e) });
});
el.stageVideo.addEventListener('pointerup', (e) => {
  if (!filmCtl()) return;
  sendMove();
  const p = filmPoint(e);
  if (p) window.desktop.film.input({ type: 'mouseUp', ...p, button: BUTTONS[e.button] || 'left', clickCount: e.detail || 1, modifiers: modsOf(e) });
});
// Siçan hərəkəti sayta saniyədə ən çox ~20 dəfə gedir (sonuncu yer həmişə çatır): hər hərəkət saytı səhifəni yenidən çəkməyə
// məcbur edir və zəif videokartda video donurdu. Klik/buraxma gözləmir — əvvəl gözləyən hərəkət, sonra klik göndərilir.
const MOVE_MS = 50;
let moveQueued = null, moveTimer = 0, moveLast = 0;
function sendMove() {
  clearTimeout(moveTimer);
  moveTimer = 0;
  const ev = moveQueued;
  moveQueued = null;
  const p = ev && filmCtl() && filmPoint(ev);
  if (!p) return;
  moveLast = performance.now();
  window.desktop.film.input({ type: 'mouseMove', ...p, modifiers: modsOf(ev, ev.buttons) });
}
el.stageVideo.addEventListener('pointermove', (e) => {
  if (!filmCtl()) return;
  moveQueued = e;
  if (!moveTimer) moveTimer = setTimeout(sendMove, Math.max(0, MOVE_MS - (performance.now() - moveLast)));
});
el.stageVideo.addEventListener('wheel', (e) => {
  if (!filmCtl()) return;
  const p = filmPoint(e);
  if (!p) return;
  e.preventDefault();
  const k = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 400 : 1;
  window.desktop.film.input({ type: 'mouseWheel', ...p, deltaX: -e.deltaX * k, deltaY: -e.deltaY * k, modifiers: modsOf(e) });
}, { passive: false });
el.stageVideo.addEventListener('contextmenu', (e) => { if (filmCtl()) e.preventDefault(); });
// Səhnədən kənara klik → klaviatura yenidən tətbiqə qayıdır
document.addEventListener('pointerdown', (e) => { if (S.filmKeys && e.target !== el.stageVideo) setFilmKeys(false); }, true);

const FILM_KEYS = { ' ': 'Space', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Escape: 'Escape',
  Enter: 'Enter', Backspace: 'Backspace', Delete: 'Delete', Tab: 'Tab', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown' };
function forwardKey(e, type) {
  const k = FILM_KEYS[e.key] || (/^F\d{1,2}$/.test(e.key) ? e.key : e.key.length === 1 ? e.key : null);
  if (!k) return;
  const mods = modsOf(e);
  window.desktop.film.input({ type, keyCode: k, modifiers: mods });
  // AltGr (Windows-da Ctrl+Alt kimi gəlir) ilə yazılan simvollar da (@, [, € …) mətn kimi getsin
  const altGr = e.getModifierState?.('AltGraph');
  if (type === 'keyDown' && e.key.length === 1 && (altGr || (!e.ctrlKey && !e.metaKey && !e.altKey))) {
    window.desktop.film.input({ type: 'char', keyCode: e.key, modifiers: altGr ? mods.filter((m) => m !== 'control' && m !== 'alt') : mods });
  }
}
document.addEventListener('keyup', (e) => { if (S.filmKeys && filmCtl()) { forwardKey(e, 'keyUp'); e.preventDefault(); } });
