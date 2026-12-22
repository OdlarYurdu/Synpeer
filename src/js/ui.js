// Synpeer — UI vəziyyəti: render(), layout, səs səviyyələri, popover/modallar, düymələr
'use strict';

// =====================================================================
// UI vəziyyəti
// =====================================================================
function render() {
  if (!S.inRoom) return;
  const screen = S.remoteScreen || S.screenStream || null;
  if (!screen) S.pinCam = S.peerPinned = false;
  const view = syncOn(); // Birgə izləmə: film <webview>-dadır, paylaşım yoxdur
  el.watchView.classList.toggle('hidden', !view);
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
  el.remoteMicOff.classList.toggle('hidden', pinned || S.remoteMicOn);

  // Səs: video elementlərindən asılı deyil (yer dəyişmə səsi kəsmir)
  setSrc(el.voiceAudio, S.admitted ? S.remoteCam : null);
  setSrc(el.filmAudio, S.remoteScreen); // öz paylaşımımın səsi burada çalınmır (təkrar eşidilməsin)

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
  if (!screen && !view) document.body.classList.remove('idle');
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
  let title, text, code = false, share = false;
  if (S.denied) {
    title = 'Qoşulma rədd edildi';
    text = 'Otaq sahibi səni qəbul etmədi. Çıx və kodu yoxla.';
  } else if (S.admitted) {
    title = 'Hər şey hazırdır 🍿';
    text = canShare ? 'Filmi aç və ekranı paylaş — və ya partnyorunun paylaşmasını gözlə.' : 'Partnyorun ekranı paylaşanda film burada görünəcək.';
    share = canShare;
  } else if (S.role === 'guest' && S.conn?.open) {
    title = 'Təsdiq gözlənilir';
    text = 'Otaq sahibi səni qəbul etməlidir.';
  } else if (S.role === 'host') {
    title = 'Partner gözlənilir';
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
  el.phShare.classList.toggle('hidden', !share);
}

function setSrc(video, stream) {
  if (video.srcObject !== stream) {
    video.srcObject = stream;
    if (stream) video.play().catch(() => {});
  }
}

function setStatus(text, kind) {
  if (text !== S.statusBase) diag('status:', text);
  S.statusBase = text;
  el.status.className = `status ${kind || ''}`;
  showRetryCountdown();
}
el.status.addEventListener('click', () => { if (S.retryAt) retryNow(); });
// Status üzərinə gələndə: hansı siqnal yolları işləyir (PeerJS serveri / ehtiyat Nostr relay-ləri)
window.WPSignal?.onStatus((st) => {
  diag('siqnal:', `PeerJS ${st.server ? '✓' : '✗'}, relay ${st.relays}/${st.total}`);
  el.status.title = `Server: ${st.server ? '✓ PeerJS' : '✗ PeerJS'} · Ehtiyat: ${st.relays}/${st.total} relay`
    + (!st.server && st.relays ? '\nPeerJS serveri cavab vermir — ehtiyat kanal işləyir.' : '');
});

// ---------- Səs səviyyələri ----------
function applyVolumes() {
  const clamp = (x) => (Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 1);
  const v = clamp(Number(store.get('wp-vol', '1')));
  const p = clamp(Number(store.get('wp-voice', '1')));
  el.volume.value = v;
  el.voiceVolume.value = p;
  el.filmAudio.volume = v;
  el.voiceAudio.volume = p;
  el.volumeOut.textContent = `${Math.round(v * 100)}%`;
  el.voiceOut.textContent = `${Math.round(p * 100)}%`;
}
el.volume.oninput = () => { store.set('wp-vol', el.volume.value); applyVolumes(); };
el.voiceVolume.oninput = () => { store.set('wp-voice', el.voiceVolume.value); applyVolumes(); };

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

let lastFocus = null;
function showModal(m) {
  lastFocus = document.activeElement;
  m.classList.remove('hidden');
  document.body.classList.remove('idle');
}
function hideModal(m) {
  if (m.classList.contains('hidden')) return;
  m.classList.add('hidden');
  if (lastFocus?.isConnected) lastFocus.focus();
}
const openModal = () => [el.admit, el.diagConsent, el.watchAsk, el.picker, el.help, el.diagPanel].find((m) => !m.classList.contains('hidden'));
el.helpBtn.onclick = () => showModal(el.help);
el.helpClose.onclick = () => hideModal(el.help);
el.help.addEventListener('mousedown', (e) => e.target === el.help && hideModal(el.help));

// ---------- Düymələr ----------
el.micBtn.onclick = () => toggleMic();
el.camBtn.onclick = () => toggleCam();
el.shareBtn.onclick = () => toggleShare();
el.phShare.onclick = () => toggleShare();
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
  if (e.target === el.tileGrip) return;
  clearTimeout(tileClickTimer);
  tileClickTimer = setTimeout(() => togglePin(), 230); // iki klikdən ayırmaq üçün
});
el.remoteTile.addEventListener('dblclick', (e) => {
  clearTimeout(tileClickTimer);
  if (!S.pinCam) sendHeart(e); // tile-da kamera var → ürək
  else togglePin();
});

const TILE_MIN = 160;
function applyTileWidth(w) {
  const max = Math.max(TILE_MIN, Math.min(window.innerWidth * 0.62, 1100));
  const v = Math.round(Math.min(max, Math.max(TILE_MIN, w || 320)));
  el.cams.style.setProperty('--tile-w', `${v}px`);
  el.stage.style.setProperty('--tile-w', `${v}px`);
  return v;
}
let tileW = applyTileWidth(Number(store.get('wp-tile-w', '320')));
window.addEventListener('resize', () => applyTileWidth(tileW));
el.tileGrip.addEventListener('click', (e) => e.stopPropagation());
el.tileGrip.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  e.stopPropagation();
  const x0 = e.clientX, y0 = e.clientY, w0 = el.remoteTile.getBoundingClientRect().width;
  try { el.tileGrip.setPointerCapture(e.pointerId); } catch {}
  el.remoteTile.classList.add('resizing');
  // Künc solda-aşağıdadır: sola və ya aşağı dartmaq böyüdür
  const move = (ev) => { tileW = applyTileWidth(w0 + Math.max(x0 - ev.clientX, ((ev.clientY - y0) * 16) / 9)); };
  const up = () => {
    el.tileGrip.removeEventListener('pointermove', move);
    el.remoteTile.classList.remove('resizing');
    store.set('wp-tile-w', String(tileW));
  };
  el.tileGrip.addEventListener('pointermove', move);
  el.tileGrip.addEventListener('pointerup', up, { once: true });
  el.tileGrip.addEventListener('pointercancel', up, { once: true });
});
el.camsToggle.onclick = () => toggleCams();
el.soundBtn.onclick = () => toggleSound();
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
  const hidden = el.cams.classList.toggle('collapsed');
  el.camsToggle.setAttribute('aria-pressed', String(!hidden));
  queueLayout();
}

function toggleSound() {
  Sound.on = !Sound.on;
  store.set('wp-sound', Sound.on ? '1' : '0');
  el.soundBtn.setAttribute('aria-pressed', String(Sound.on));
  setIcon(el.soundBtn, Sound.on ? 'bell' : 'bell-off');
  if (Sound.on) Sound.play('msg');
}
el.soundBtn.setAttribute('aria-pressed', String(Sound.on));
setIcon(el.soundBtn, Sound.on ? 'bell' : 'bell-off');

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
