// Synpeer — Mikrofon/kamera düymələri və danışma göstəricisi
'use strict';

// =====================================================================
// Mikrofon / kamera
// =====================================================================
function applyMicEnabled() {
  S.localStream.getAudioTracks().forEach((t) => { if (!SYNTH.has(t)) t.enabled = S.micOn; });
}

// Açılmayan cihaz: otaqda çatda, giriş ekranında formanın altında
function deviceNote(kind) {
  if (S.inRoom) sys(`${deviceError(kind)}.`, 'warn');
  else el.lobbyError.textContent = deviceError(kind);
}

async function toggleMic() {
  if (!S.hasMicDevice) {
    // Mikrofon yox idi — yenidən cəhd et (məs. sonradan qoşulub)
    const s = await acquire(true, false);
    const t = s?.getAudioTracks()[0];
    if (!t) { deviceNote('audio'); return; }
    S.hasMicDevice = true;
    S.micOn = true;
    swapLocalTrack('audio', t);
    applyMicEnabled();
  } else {
    S.micOn = !S.micOn;
    applyMicEnabled();
  }
  store.set('wp-mic', S.micOn ? '1' : '0');
  send({ type: 'media', video: S.camOn, mic: micLive() });
  renderPreview();
  render();
}

let camBusy = false;
async function toggleCam() {
  if (camBusy) return;
  camBusy = true;
  S.camFailed = false;
  if (!S.inRoom) el.lobbyError.textContent = '';
  try {
    if (S.camOn) {
      // Kameranı həqiqətən söndür (LED də sönür), zəngə qara kadr gedir
      S.camOn = false;
      if (S.inRoom) swapLocalTrack('video', blackVideoTrack());
      else { const v = realTrack('video'); if (v) { S.localStream.removeTrack(v); v.stop(); } }
    } else {
      const s = await acquire(false, true);
      const t = s?.getVideoTracks()[0];
      if (!t) { S.camOn = false; S.camFailed = true; deviceNote('video'); renderPreview(); return; }
      S.camOn = true;
      swapLocalTrack('video', t);
    }
    store.set('wp-cam', S.camOn ? '1' : '0');
    send({ type: 'media', video: S.camOn, mic: micLive() });
    renderPreview();
    render();
  } finally {
    camBusy = false;
  }
}

// =====================================================================
// Danışma göstəricisi (yaşıl çərçivə) + lobby səviyyə ölçəni
// =====================================================================
const Meters = {
  local: null, remote: null,
  setLocal(track) {
    if (this.local?.track === track) return;
    this.local?.stop();
    this.local = track ? createMeter(track) : null;
  },
  setRemote(track) {
    if (this.remote?.track === track) return;
    this.remote?.stop();
    this.remote = track ? createMeter(track) : null;
  },
};
setInterval(() => {
  if (document.hidden) return; // pəncərə görünmürsə boşuna hesablama
  const l = Meters.local && micLive() ? Meters.local.level() : 0;
  if (!S.inRoom) {
    el.pvMeter.style.width = `${Math.min(100, l * 400)}%`;
    return;
  }
  el.localTile.classList.toggle('speaking', l > 0.06);
  const r = Meters.remote && S.remoteMicOn ? Meters.remote.level() : 0;
  el.remoteTile.classList.toggle('speaking', r > 0.06 && !el.remoteTile.classList.contains('pinned'));
  el.stage.classList.toggle('speaking', r > 0.06 && el.stage.classList.contains('cam-mode'));
}, 120);

// =====================================================================
