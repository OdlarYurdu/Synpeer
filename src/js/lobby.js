// Synpeer — Lobby: otaq kodu, kamera önizləməsi, mikrofon səviyyəsi, otağa giriş
'use strict';

// =====================================================================
// Lobby: kamera önizləməsi + mikrofon səviyyəsi
// =====================================================================
const params = new URLSearchParams(location.search);
el.roomInput.value = params.get('room') || store.get('wp-room') || randomCode();
el.nameInput.value = store.get('wp-name') || '';
S.micOn = store.get('wp-mic') !== '0';
S.camOn = store.get('wp-cam') !== '0';

// Kamera yavaş açılırsa istifadəçi bu vaxt otağa girə, kameranı söndürə bilər: gələn track-lər indiki vəziyyətə uyğun qoyulur
let previewPending = false;
async function startPreview() {
  previewPending = true;
  let stream;
  try { stream = await acquire(true, S.camOn); } finally { previewPending = false; }
  for (const t of stream?.getTracks() || []) {
    if (realTrack(t.kind) || (t.kind === 'video' && !S.camOn)) t.stop();
    else swapLocalTrack(t.kind, t);
  }
  S.hasMicDevice = !!realTrack('audio');
  S.camFailed = S.camOn && !realTrack('video');
  if (!realTrack('video')) S.camOn = false;
  applyMicEnabled();
  if (S.inRoom && !S.hasMicDevice) noMicNote();
  mediaChanged();
}
const noMicNote = () => sys(`${deviceError('audio')}. Hələlik yalnız eşidə bilərsən.`, 'warn');

function renderPreview() {
  const v = realTrack('video');
  el.previewVideo.srcObject = v && !S.inRoom ? S.localStream : null;
  el.previewEmpty.classList.toggle('hidden', !!v && S.camOn);
  paintMine();
  el.previewMsg.textContent = !navigator.mediaDevices?.getUserMedia ? 'Kamera dəstəklənmir'
    : S.camOn && previewPending ? 'Kamera açılır…' : S.camOn || S.camFailed ? deviceError('video') : 'Kamera sönülüdür';
  el.pvCam.setAttribute('aria-pressed', String(S.camOn));
  setIcon(el.pvCam, S.camOn ? 'cam' : 'cam-off');
  el.pvMic.setAttribute('aria-pressed', String(micLive()));
  setIcon(el.pvMic, micLive() ? 'mic' : 'mic-off');
}

el.nameInput.addEventListener('input', () => paintMine());
el.pvMic.onclick = () => toggleMic();
el.pvCam.onclick = () => toggleCam();
el.randomBtn.onclick = () => { el.roomInput.value = randomCode(); el.lobbyError.textContent = ''; };
el.lobbyCopyBtn.onclick = () => {
  const room = normRoom(el.roomInput.value);
  if (room) copyText(inviteText(room), el.lobbyCopyBtn);
};
el.joinForm.onsubmit = (e) => { e.preventDefault(); join(); };

async function join() {
  const name = el.nameInput.value.trim();
  const room = normRoom(el.roomInput.value);
  el.lobbyError.textContent = '';
  if (!name) { el.lobbyError.textContent = 'Adını yaz'; el.nameInput.focus(); return; }
  if (room.length > 40 || !ROOM_RE.test(room) || room.replace(/-/g, '').length < MIN_ROOM_CHARS) {
    el.lobbyError.textContent = `Otaq kodu ən azı ${MIN_ROOM_CHARS} hərf/rəqəm olmalıdır (🔄 ilə yarada bilərsən)`;
    el.roomInput.focus();
    return;
  }
  if (typeof Peer === 'undefined') { el.lobbyError.textContent = 'PeerJS yüklənmədi'; return; }

  el.joinBtn.disabled = true;
  try {
    S.name = cleanName(name);
    S.room = room;
    el.roomInput.value = room;
    store.set('wp-name', S.name);
    store.set('wp-room', room);
    // Zəng üçün həmişə audio + video track olmalıdır (qarşı tərəfi qəbul edə bilmək üçün)
    if (!S.localStream.getAudioTracks().length) S.localStream.addTrack(silentAudioTrack());
    if (!S.camOn || !realTrack('video')) swapLocalTrack('video', blackVideoTrack());
    applyMicEnabled();

    S.inRoom = true;
    S.joinAt = Date.now();
    dEvent('room-join', { cam: S.camOn, mic: S.micOn });
    el.previewVideo.srcObject = null;
    if (!isDesktop) history.replaceState(null, '', `?room=${encodeURIComponent(room)}`);
    el.lobby.classList.add('hidden');
    el.room.classList.remove('hidden');
    el.roomChipText.textContent = room;
    el.phCodeText.textContent = room;
    paintMine();
    addRecent(room);
    el.localCam.srcObject = S.localStream;
    if (!S.hasMicDevice && !previewPending) noMicNote();
    applyVolumes();
    render();
    wake();
    startPeer();
  } catch (e) {
    console.error(e);
    el.lobbyError.textContent = 'Xəta: ' + e.message;
    S.inRoom = false;
  } finally {
    el.joinBtn.disabled = false;
  }
}
