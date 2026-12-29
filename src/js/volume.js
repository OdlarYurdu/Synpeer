// Synpeer — Səs səviyyələri: film (pleyer panelində və 🔊 panelində eyni slayder) və partnyorun səsi.
// Film səsi yalnız bu kompüterdə dəyişir. 100 %-dən yuxarı <audio> qaldıra bilmir: səs WebAudio gücləndiricisindən keçir.
'use strict';

const VOL_BOOST = 2; // ən çox 200 %
const Vol = { muted: false, stream: null, nodes: null, loud: undefined };
const volClamp = (x, max = 1) => (Number.isFinite(x) ? Math.min(max, Math.max(0, x)) : 1);
// Birgə izləmədə səsi saytın pleyeri çalır, o, 100 %-dən yuxarı qalxmır
const volMax = () => (syncOn() ? 1 : VOL_BOOST);
const volLevel = () => volClamp(Number(store.get('wp-vol', '1')), volMax());
// Bu kompüterdə çalınan və buradan idarə olunan film səsi var? (öz ekranını/pəncərəsini paylaşanda səs sistemindir)
const volUsable = () => syncOn() || !!el.filmAudio.srcObject;

function volUnroute() {
  for (const n of Vol.nodes || []) { try { n.disconnect(); } catch {} }
  Vol.stream = Vol.nodes = null;
  Vol.loud = undefined;
}
// Səsin iki yolu var: adi <audio> və WebAudio. WebAudio 100 %-dən yuxarı üçün, həm də öz Kino-muz üçündür: lokal tutmanı <audio>
// bir müddət səssiz saxlayıb açanda Chromium yığılmış səsi yavaş-yavaş çatdırır və səs görüntüdən geri qalır (ölçülüb).
// WebAudio işləyəndə <audio> 0-a enir (muted yox: eyni gecikmə). WebAudio hələ işləmirsə, <audio> çalır: film səssiz qalmasın
function volRoute(v) {
  const a = el.filmAudio, stream = a.srcObject;
  const need = !!stream?.getAudioTracks().length && (v > 1 || stream === S.screenStream);
  if (Vol.stream && (!need || Vol.stream !== stream)) volUnroute();
  if (!need) { a.volume = Math.min(1, v); return; }
  try {
    const ctx = audioCtx();
    ctx.onstatechange = applyVolumes;
    if (!Vol.stream) {
      const limit = ctx.createDynamicsCompressor(), trim = ctx.createGain();
      // Məhdudlaşdırıcı: onsuz da yüksək səhnələr gücləndiriləndə cızıldamasın. trim onun öz əlavə gücləndirməsini (×1.2) geri alır
      limit.threshold.value = -4; limit.knee.value = 4; limit.ratio.value = 20; limit.attack.value = 0.002; limit.release.value = 0.2;
      trim.gain.value = 1 / 1.2;
      limit.connect(trim).connect(ctx.destination);
      const src = ctx.createMediaStreamSource(stream), gain = ctx.createGain();
      src.connect(gain);
      Object.assign(Vol, { stream, nodes: [src, gain, limit, trim] });
    }
    const [, gain, limit] = Vol.nodes, loud = v > 1;
    if (Vol.loud !== loud) { gain.disconnect(); gain.connect(loud ? limit : ctx.destination); Vol.loud = loud; } // ≤ 100 %: səsə toxunulmur
    gain.gain.value = v;
    a.volume = ctx.state === 'running' ? 0 : Math.min(1, v);
  } catch (e) {
    console.warn('volume:', e);
    volUnroute();
    a.volume = Math.min(1, v);
  }
}

function applyVolumes() {
  const max = volMax(), level = volLevel(), v = Vol.muted ? 0 : level;
  const p = volClamp(Number(store.get('wp-voice', '1')));
  volRoute(v);
  el.voiceAudio.volume = p;
  const text = `${Math.round(v * 100)}%`;
  for (const input of [el.volume, el.mbVol]) {
    input.max = max;
    input.value = v;
    input.style.setProperty('--fill', `${(v / max) * 100}%`);
    input.title = `Filmin səsi: ${text} (↑ ↓). Yalnız səndə dəyişir`;
  }
  el.volumeOut.textContent = text;
  el.voiceVolume.value = p;
  el.voiceVolume.style.setProperty('--fill', `${p * 100}%`);
  el.voiceOut.textContent = `${Math.round(p * 100)}%`;
  const usable = volUsable();
  el.filmVolRow.classList.toggle('hidden', !usable && !!S.screenStream);
  el.mbVolBox.classList.toggle('hidden', !usable);
  el.mbMute.setAttribute('aria-pressed', String(Vol.muted));
  setIcon(el.mbMute, v > 0 ? 'volume' : 'volume-x');
  setIcon(el.volBtn, v > 0 || !usable ? 'volume' : 'volume-x');
}
function volChanged() {
  applyVolumes();
  if (syncOn()) pushLine(); // saytın pleyerinə dərhal keçsin (yoxsa 1 saniyəyə qədər gözləyir)
}
function setFilmVol(v) {
  Vol.muted = false;
  store.set('wp-vol', String(Math.round(volClamp(v, volMax()) * 100) / 100));
  volChanged();
}
function volStep(d) {
  if (!volUsable()) return false;
  // Səssiz rejimdə ilk addım əvvəlki səviyyəni qaytarır
  setFilmVol(volLevel() + (Vol.muted ? 0 : d));
  osd(`🔊 ${Math.round(volLevel() * 100)}%`, null);
  return true;
}
function toggleFilmMute() {
  if (!Vol.muted && volLevel() === 0) { setFilmVol(1); return; }
  Vol.muted = !Vol.muted;
  volChanged();
}

for (const input of [el.volume, el.mbVol]) input.oninput = () => setFilmVol(Number(input.value));
el.voiceVolume.oninput = () => { store.set('wp-voice', el.voiceVolume.value); applyVolumes(); };
el.mbMute.onclick = toggleFilmMute;
el.mbVolBox.addEventListener('wheel', (e) => { e.preventDefault(); if (e.deltaY) volStep(e.deltaY < 0 ? 0.05 : -0.05); }, { passive: false });
