// Synpeer — UI vəziyyəti: render(), popover/modallar, düymələr
'use strict';

// =====================================================================
// UI vəziyyəti
// =====================================================================
// Düymələr özü gizlənə bilər: film gedir və ya partnyor otaqdadır (tək gözləyəndə hər şey görünür)
const canHide = () => S.inRoom && !!(S.admitted || S.remoteScreen || S.screenStream || syncOn());
function render() {
  if (!S.inRoom) return;
  const screen = S.remoteScreen || S.screenStream || null;
  if (!screen) S.pinCam = S.peerPinned = false;
  const view = syncOn(); // Birgə izləmə: film <webview>-dadır, paylaşım yoxdur
  el.watchView.classList.toggle('hidden', !view);
  el.stageVideo.classList.toggle('hidden', !!view); // boş video saytın üstündə qalıb klikləri tutmasın
  const camLive = S.admitted && !!S.remoteCam && S.remoteVideoOn;
  const pinned = !!screen && S.pinCam;
  // Böyük ekran: film (və ya yer dəyişəndə partnyorun kamerası); heç nə paylaşılmırsa — partnyorun kamerası (Meet kimi)
  const big = view ? null : screen && !pinned ? screen : camLive ? S.remoteCam : null;
  setSrc(el.stageVideo, big);
  const camStage = S.admitted && !view && (!screen || pinned);
  el.stage.classList.toggle('cam-mode', camStage);
  // Film rejimi: kameralar yuxarı zolaqda, pleyer + düymələr aşağıda bir sırada, film qalan hissəni doldurur
  el.room.classList.toggle('screen-mode', view || (!!screen && !pinned));
  el.stageAvatar.classList.toggle('hidden', !(camStage && !camLive));
  el.stageLabel.classList.toggle('hidden', !camStage);
  el.stageMicOff.classList.toggle('hidden', S.remoteMicOn);
  el.placeholder.classList.toggle('hidden', S.admitted || !!screen || view);
  renderPlaceholder();

  // Kiçik pəncərə: film gedəndə partnyorun kamerası; yer dəyişəndə isə film
  const tileOn = S.admitted && (!!screen || view);
  el.remoteTile.classList.toggle('hidden', !tileOn);
  el.remoteTile.classList.toggle('pinned', pinned);
  setSrc(el.remoteCam, tileOn ? (pinned ? screen : S.remoteCam) : null);
  el.remoteAvatar.classList.toggle('hidden', pinned || camLive);
  el.remoteLabel.textContent = pinned ? 'Film' : S.peerName;
  el.remoteTile.title = view ? 'Dartıb istədiyin yerə qoy' : 'Dartıb istədiyin yerə qoy · Klik: böyük ekranla yer dəyiş (P)'; // birgə izləmədə film kiçik pəncərəyə keçə bilmir
  el.remoteMicOff.classList.toggle('hidden', pinned || S.remoteMicOn);

  // Səs: video elementlərindən asılı deyil (yer dəyişmə səsi kəsmir)
  setSrc(el.voiceAudio, S.admitted ? S.remoteCam : null);
  // Kino-nu paylaşanda səsi gizli pəncərə yox, bura çalır (main/capture.js onu susdurur): slayder paylaşanda da işləyir.
  // Öz ekranını/pəncərəsini paylaşanda isə səs onsuz da sistemdən eşidilir — burada çalınmır
  setSrc(el.filmAudio, S.remoteScreen || (S.filmShare && S.screenStream?.getAudioTracks().length ? S.screenStream : null));
  applyVolumes();

  renderFilmBar();
  renderChatPeer();
  ambientTick();
  if (!S.remoteScreen && !mediaLocal() && !view && M.st) M.st = null;
  renderMedia();
  layoutBars();
  tuneCamSender();
  el.localAvatar.classList.toggle('hidden', S.camOn);
  el.localMicOff.classList.toggle('hidden', micLive());

  el.micBtn.setAttribute('aria-pressed', String(micLive()));
  setIcon(el.micBtn, micLive() ? 'mic' : 'mic-off');
  el.camBtn.setAttribute('aria-pressed', String(S.camOn));
  setIcon(el.camBtn, S.camOn ? 'cam' : 'cam-off');

  el.shareBtn.disabled = !canShare;
  const sharing = !!S.screenStream || view;
  el.shareBtn.classList.toggle('active', sharing);
  setIcon(el.shareBtn, sharing ? 'share-off' : 'share');
  el.shareLabel.textContent = sharing ? 'Dayandır' : 'Ekranı paylaş';
  el.shareBtn.title = sharing ? 'Paylaşımı dayandır (S)' : 'Ekranı paylaş (S)';
  if (!canHide() && document.body.classList.contains('idle')) wake();
}

// Kamera ↔ film yer dəyişməsi (kiçik pəncərəyə klik və ya P)
function togglePin(force) {
  if (!S.admitted || !(S.remoteScreen || S.screenStream)) return;
  S.pinCam = force ?? !S.pinCam;
  send({ type: 'pin', on: S.pinCam });
  render();
  wake();
}

function renderPlaceholder() {
  let title, text, code = false;
  if (S.denied) {
    title = 'Qoşulma rədd edildi';
    text = 'Otaq sahibi səni qəbul etmədi. Çıx və kodu yoxla.';
  } else if (S.fullTries && !S.conn) {
    title = 'Otaq doludur';
    text = S.leaving ? 'Bu otaqda artıq 2 nəfər var. Çıx və başqa kod seç.' : 'Bu otaqda artıq 2 nəfər var. Yer boşalsa, özü qoşulacaq.';
  } else if (S.role === 'guest' && S.conn?.open) {
    title = 'Təsdiq gözlənilir';
    text = 'Otaq sahibi səni qəbul etməlidir.';
  } else if (S.role === 'host') {
    title = 'Partnyor gözlənilir';
    text = 'Bu kodu partnyoruna göndər:';
    code = true;
  } else {
    title = 'Qoşulur…';
    text = 'Otağa bağlantı qurulur.';
    code = true;
  }
  el.phTitle.textContent = title;
  el.phText.textContent = text;
  el.phCode.classList.toggle('hidden', !code);
}

function setSrc(video, stream) {
  if (video.srcObject !== stream) {
    video.srcObject = stream;
    if (stream) video.play().catch(() => {});
  }
}

function setStatus(text, kind) {
  if (text !== S.statusBase) {
    diag('status:', text);
    if (kind !== 'ok' && S.inRoom) wake(); // bağlantı problemi gizli paneldə qalmasın
  }
  S.statusBase = text;
  el.status.className = `status ${kind || ''}`;
  showRetryCountdown();
}
el.status.addEventListener('click', () => { if (S.retryAt) retryNow(); });
// Status üzərinə gələndə: hansı siqnal yolları işləyir (PeerJS serveri / ehtiyat Nostr relay-ləri)
window.WPSignal?.onStatus((st) => {
  diag('siqnal:', `PeerJS ${st.server ? '✓' : '✗'}, relay ${st.relays}/${st.total}`);
  S.sigTitle = `Server: ${st.server ? '✓ PeerJS' : '✗ PeerJS'} · Ehtiyat: ${st.relays}/${st.total} relay`
    + (!st.server && st.relays ? '\nPeerJS serveri cavab vermir — ehtiyat kanal işləyir.' : '');
  showRetryCountdown();
});

// ---------- Popover və modallar ----------
const POPS = [[el.reactBtn, el.reactTray], [el.volBtn, el.volPop], [el.qualityBtn, el.qualityPop], [el.emojiBtn, el.emojiPop],
  [el.settingsBtn, el.settingsPop], [el.avatarBtn, el.avatarPop]];
function setPops(pop, open) {
  for (const [b, p] of POPS) {
    const on = p === pop && open;
    p.classList.toggle('hidden', !on);
    b.setAttribute('aria-expanded', String(on));
  }
}
function togglePop(btn, pop, force) {
  const open = pop ? (force ?? pop.classList.contains('hidden')) : false;
  setPops(pop, open);
  if (open && pop === el.qualityPop) pollStats();
  wake();
}
const anyPopOpen = () => POPS.some(([, p]) => !p.classList.contains('hidden'));
for (const [b, p] of POPS) b.onclick = (e) => { e.stopPropagation(); togglePop(b, p); };
document.addEventListener('mousedown', (e) => {
  if (!e.target.closest?.('.pop-wrap') && anyPopOpen()) togglePop(null, null, false);
});

// Ən üstdəki birincidir. Açıq pəncərədən başqa hər şey `inert`-dir: Tab və Enter arxadakı düymələrə çatmır
const MODALS = [el.admit, el.diagConsent, el.watchAsk, el.picker, el.help, el.diagPanel];
const openModal = () => MODALS.find((m) => !m.classList.contains('hidden'));
const focusBack = new Map(); // pəncərə → açılmamışdan əvvəl fokusda olan
function syncInert() {
  const top = openModal();
  for (const n of [el.lobby, el.room, ...MODALS]) n.inert = !!top && n !== top;
}
function showModal(m) {
  if (m.classList.contains('hidden')) focusBack.set(m, document.activeElement);
  m.classList.remove('hidden');
  wake(); // taymer də qurulur: pəncərə bağlanandan sonra düymələr siçansız da gizlənsin
  syncInert();
  if (openModal() === m) m.focus(); // düymədə yox: həmin an yazılan Enter/Space cavab sayılmasın
}
function hideModal(m) {
  if (m.classList.contains('hidden')) return;
  m.classList.add('hidden');
  syncInert();
  const top = openModal(), back = focusBack.get(m);
  focusBack.delete(m);
  if (top) top.focus();
  else if (back?.isConnected && back !== document.body) back.focus();
}
el.helpBtn.onclick = () => showModal(el.help);
el.helpClose.onclick = () => hideModal(el.help);
el.help.addEventListener('mousedown', (e) => e.target === el.help && hideModal(el.help));

// ---------- Düymələr ----------
el.micBtn.onclick = () => toggleMic();
el.camBtn.onclick = () => toggleCam();
el.shareBtn.onclick = () => toggleShare();
el.chatBtn.onclick = () => toggleChat();
el.chatClose.onclick = () => toggleChat(false);
el.fsBtn.onclick = () => toggleFullscreen();
el.stageVideo.ondblclick = (e) => {
  if (filmCtl()) return;
  if (el.stage.classList.contains('cam-mode') && S.admitted) sendHeart(e); // partnyorun kamerasına iki klik → 💗
  else toggleFullscreen();
};
let tileClickTimer = null;
el.remoteTile.addEventListener('click', (e) => {
  clearTimeout(tileClickTimer);
  tileClickTimer = setTimeout(() => togglePin(), 230); // iki klikdən ayırmaq üçün
});
el.remoteTile.addEventListener('dblclick', (e) => {
  clearTimeout(tileClickTimer);
  if (!S.pinCam) sendHeart(e); // tile-da kamera var → ürək
  else togglePin();
});

el.camsToggle.onclick = () => toggleCams();
el.roomChip.onclick = () => copyText(inviteText(S.room), el.roomChip);
el.phCode.onclick = () => copyText(inviteText(S.room), el.phCode);
el.leaveBtn.onclick = leave;

function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  // Bütün səhifə: ekran seçicisi, təsdiq, kömək və diaqnostika pəncərələri #room-dan kənardadır — yalnız otaq
  // tam ekran olsa, onlar açılır, amma görünmür ("Ekranı paylaş" basılmır kimi görünürdü)
  else document.documentElement.requestFullscreen().catch((e) => console.warn('fullscreen', e));
}
document.addEventListener('fullscreenchange', () => {
  const fs = !!document.fullscreenElement;
  setIcon(el.fsBtn, fs ? 'min' : 'max');
  el.fsBtn.title = fs ? 'Tam ekrandan çıx (F)' : 'Tam ekran (F)';
});

function toggleCams() {
  if (S.pinCam) togglePin(false); // film kiçik pəncərədədir: kameralarla birlikdə gizlənməsin
  const hidden = el.cams.classList.toggle('collapsed');
  el.camsToggle.setAttribute('aria-pressed', String(!hidden));
  queueLayout();
}

function toggleSound() {
  Sound.on = !Sound.on;
  store.set('wp-sound', Sound.on ? '1' : '0');
  el.soundCheck.checked = Sound.on;
  if (Sound.on) Sound.play('msg');
}
el.soundCheck.checked = Sound.on;
el.soundCheck.onchange = () => toggleSound();

function leave() {
  S.leaving = true;
  clearTimeout(S.retryTimer);
  clearTimeout(S.reconnectTimer);
  syncReset();
  stopShare();
  teardownPeer();
  S.localStream.getTracks().forEach((t) => t.stop());
  location.reload();
}
window.addEventListener('beforeunload', () => S.peer?.destroy()); // serverdə ID dərhal azad olsun
