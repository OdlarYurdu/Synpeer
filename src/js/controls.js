// Synpeer — Avtomatik gizlənən idarəetmə və klaviatura qısayolları
'use strict';

// =====================================================================
// Avtomatik gizlənən idarəetmə (film zamanı)
// =====================================================================
let idleTimer = null;
let hoverChrome = false;
function wake() {
  document.body.classList.remove('idle');
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (!canIdle()) return;
    setPops(null, false); // açıq qalan reaksiya/səs paneli film zamanı ekranı tutmasın
    document.body.classList.add('idle');
  }, 3000);
}
const isTyping = (t) => !!t && (t.isContentEditable || t.tagName === 'TEXTAREA'
  || (t.tagName === 'INPUT' && !['range', 'checkbox', 'radio', 'button', 'submit'].includes(t.type)));
function canIdle() {
  const a = document.activeElement;
  return S.inRoom && !!(S.remoteScreen || S.screenStream || syncOn()) && !hoverChrome && !openModal()
    && !isTyping(a);
}
['mousemove', 'mousedown', 'wheel', 'touchstart', 'keydown'].forEach((ev) =>
  document.addEventListener(ev, wake, { passive: true }));
for (const node of [el.dock, document.querySelector('.topbar'), el.remoteTile, el.localTile]) {
  // Filmin üstünə qoyulmuş kamera idarə paneli deyil: siçan onun üstündə dayananda düymələr gizlənir
  node.addEventListener('mouseenter', () => { hoverChrome = !node.classList.contains('free'); wake(); });
  node.addEventListener('mouseleave', () => { hoverChrome = false; wake(); });
}

// =====================================================================
// Klaviatura qısayolları (fiziki düymə — klaviatura dilindən asılı deyil)
// =====================================================================
// Siçanla basılan düymə fokusda qalmasın: sonra basılan Enter/Space qısayolları həmin düyməni təkrar işə salmasın
document.addEventListener('click', (e) => {
  const btn = e.detail > 0 && S.inRoom ? e.target.closest?.('button') : null;
  if (btn && document.activeElement === btn) btn.blur();
}, true); // capture: popover düymələri stopPropagation edir
document.addEventListener('keydown', (e) => {
  if (!S.inRoom) return;
  const t = e.target;
  // Film klaviaturanı "tutubsa" — düymələr filmə gedir (Space = pauza, oxlar = irəli/geri və s.)
  if (S.filmKeys && filmCtl() && !isTyping(t) && !openModal()) {
    forwardKey(e, 'keyDown');
    e.preventDefault();
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === 'Escape') {
    const m = openModal();
    if (m === el.diagPanel) { closeDiag(); return; }
    if (m && m !== el.admit && m !== el.diagConsent && m !== el.watchAsk) { hideModal(m); return; }
    if (anyPopOpen()) { togglePop(null, null, false); return; }
    if (t?.tagName === 'INPUT') t.blur();
    return;
  }
  if (isTyping(t)) return; // səs slayderi fokusda olsa da qısayollar işləyir
  if (openModal()) return;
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
    KeyR: () => togglePop(el.reactBtn, el.reactTray), KeyK: toggleCams, KeyN: toggleSound, KeyP: () => togglePin(),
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
