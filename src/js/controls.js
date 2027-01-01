// Synpeer — Avtomatik gizlənən idarəetmə və klaviatura qısayolları
'use strict';

// =====================================================================
// Avtomatik gizlənən idarəetmə (film və görüşmə zamanı)
// =====================================================================
// Siçan harada dayanıbsa dayansın — düymənin, kameranın, panelin üstündə də — tərpənməyəndə hər şey çəkilir.
// Düymənin üstündə bir az, açıq panelin üstündə daha çox gözləyir (yazı oxunsun, emoji seçilsin)
const HIDE_MS = { stage: 2500, controls: 4000, pop: 15000, left: 800 };
const STILL_PX = 4; // siçanın öz titrəməsi (masa, sensor) hərəkət sayılmır
let idleTimer = null, restX = NaN, restY = NaN;
const isTyping = (t) => !!t && (t.isContentEditable || t.tagName === 'TEXTAREA'
  || (t.tagName === 'INPUT' && !['range', 'checkbox', 'radio', 'button', 'submit'].includes(t.type)));
function hideWait() {
  if (POPS.some(([, p]) => !p.classList.contains('hidden') && p.closest('.pop-wrap').matches(':hover'))) return HIDE_MS.pop;
  return anyPopOpen() || document.querySelector('.dock:hover, .media-bar:hover, .film-bar:hover, .topbar :hover') ? HIDE_MS.controls : HIDE_MS.stage;
}
function wake() {
  document.body.classList.remove('idle');
  armHide(hideWait());
}
function armHide(ms) {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (!canIdle()) { if (S.inRoom) armHide(1000); return; } // səbəb aradan qalxanda siçansız da gizlənsin
    if (el.emojiPop.classList.contains('hidden')) setPops(null, false); // açıq qalan reaksiya/səs paneli ekranı tutmasın; emoji paneli isə çatındır
    document.body.classList.add('idle');
  }, ms);
}
function canIdle() {
  const a = document.activeElement;
  return canHide() && !openModal()
    && !el.room.classList.contains('tracking') // kamera daşınır və ya ölçüsü dəyişir (bu vaxt mousemove gəlmir)
    && !document.querySelector('.chrome :active') // slayder dartılır, düymə basılı saxlanılır
    && !(a?.closest('.chrome') && (isTyping(a) || a.tagName === 'SELECT')); // ünvan və ya ad yazılır, siyahıdan seçilir
}
document.addEventListener('mousemove', (e) => {
  if (Math.hypot(e.clientX - restX, e.clientY - restY) < STILL_PX) return;
  restX = e.clientX; restY = e.clientY;
  wake();
}, { passive: true });
['mousedown', 'wheel', 'touchstart'].forEach((ev) => document.addEventListener(ev, wake, { passive: true }));
// Çatda yazmaq düymələri geri gətirmir: danışa-danışa yazanda ekran təmiz qalır
document.addEventListener('keydown', (e) => { if (!(isTyping(e.target) && !e.target.closest('.chrome'))) wake(); }, { passive: true });
// Siçan pəncərədən çıxdı (ikinci monitor). Birgə izləmədə saytın üstünə keçmək də belə görünür — orada adi vaxt işləyir
document.documentElement.addEventListener('mouseleave', () => {
  restX = restY = NaN;
  if (!syncOn() && !anyPopOpen()) armHide(HIDE_MS.left);
});

// =====================================================================
// Klaviatura qısayolları (fiziki düymə — klaviatura dilindən asılı deyil)
// =====================================================================
// Siçanla basılan düymə fokusda qalmasın: sonra basılan Enter/Space qısayolları həmin düyməni təkrar işə salmasın
document.addEventListener('click', (e) => {
  const btn = e.detail > 0 && S.inRoom ? e.target.closest?.('button') : null;
  if (btn && document.activeElement === btn) btn.blur();
}, true); // capture: popover düymələri stopPropagation edir
// Siçanla çəkilən slayder də: sonra basılan oxlar film üçündür. Tab ilə fokuslanan slayder isə oxları özü işlədir
document.addEventListener('pointerup', (e) => { const t = e.target; if (S.inRoom && t.type === 'range') setTimeout(() => t.blur(), 0); });
// Esc: açıq pəncərə və ya panel bağlanır (giriş ekranında da)
function escClose() {
  const m = openModal();
  if (m === el.diagPanel) closeDiag();
  else if (m && m !== el.admit && m !== el.diagConsent && m !== el.watchAsk) hideModal(m);
  else if (!m && anyPopOpen()) togglePop(null, null, false);
  else return false;
  return true;
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'F11') { if (!e.repeat) toggleFullscreen(); e.preventDefault(); return; }
  if (!S.inRoom) { if (e.key === 'Escape') escClose(); return; }
  const t = e.target;
  // Film klaviaturanı "tutubsa" — düymələr filmə gedir (Space = pauza, oxlar = irəli/geri və s.)
  if (S.filmKeys && filmCtl() && !isTyping(t) && !openModal()) {
    forwardKey(e, 'keyDown');
    if (e.key === 'Escape') { forwardKey(e, 'keyUp'); setFilmKeys(false); } // sayt da görür (öz panelini bağlayır), klaviatura isə tətbiqə qayıdır
    e.preventDefault();
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === 'Escape') {
    if (!escClose() && t?.tagName === 'INPUT') t.blur();
    return;
  }
  if (isTyping(t) || openModal()) return;
  // Tab ilə seçilmiş düymə/slayder öz düymələrini özü işlədir (siçanla basılan fokusda qalmır)
  const own = t?.matches?.(':focus-visible') && (t.type === 'range' ? /^Arrow/.test(e.code) : t.matches('button, input, [role="button"]') && (e.code === 'Space' || e.key === 'Enter'));
  if (own) return;
  if (mediaVisible() && !e.shiftKey && (e.code === 'Space' || e.code === 'ArrowLeft' || e.code === 'ArrowRight')) {
    if (t?.tagName === 'BUTTON' && e.code === 'Space') t.blur(); // fokusdakı düymə ikinci dəfə basılmasın
    if (e.code === 'Space') mediaCmd('toggle');
    else mediaCmd('seek', e.code === 'ArrowLeft' ? -10 : 10);
    e.preventDefault();
    return;
  }
  // ↑ ↓: filmin səsi (yalnız bu kompüterdə). Başqa slayder fokusdadırsa, düymə onundur
  if ((e.code === 'ArrowUp' || e.code === 'ArrowDown') && !e.shiftKey && t !== el.voiceVolume && volStep(e.code === 'ArrowUp' ? 0.05 : -0.05)) {
    e.preventDefault();
    return;
  }
  const actions = {
    KeyM: toggleMic, KeyV: toggleCam, KeyS: toggleShare, KeyC: () => toggleChat(), KeyF: toggleFullscreen,
    KeyR: () => togglePop(el.reactBtn, el.reactTray), KeyK: toggleCams, KeyN: () => { toggleSound(); osd(Sound.on ? 'Səs bildirişləri açıq' : 'Səs bildirişləri bağlı', null); }, KeyP: () => togglePin(), KeyE: () => { if (!e.repeat) takeShot(); },
  };
  let handled = true;
  if (actions[e.code]) actions[e.code]();
  else if (/^(Digit|Numpad)[1-8]$/.test(e.code) && !e.shiftKey) sendReaction(Number(e.code.slice(-1)) - 1);
  else if ((e.code === 'Digit9' || e.code === 'Numpad9') && !e.shiftKey) sendFx('confetti');
  else if ((e.code === 'Digit0' || e.code === 'Numpad0') && !e.shiftKey) sendFx('hearts');
  else if (e.code === 'KeyD') sendNudge();
  else if ((e.key === 'Enter' || e.code === 'NumpadEnter') && t?.tagName !== 'BUTTON') handled = openQuickChat();
  else if (e.key === '?' || (e.code === 'Slash' && e.shiftKey)) showModal(el.help);
  else handled = false;
  if (handled) e.preventDefault();
});
