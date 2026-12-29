// Synpeer — Tətbiq: versiya, avtomatik yeniləmə bildirişi, qısa diaqnostika hesabatı
'use strict';

// ---------- Diaqnostika ----------
// Sual açıq qalanda pəncərənin kodu dayanır, film isə yox: bu, kompüterin yuxusu sayılmasın (sync.js)
function ask(text) {
  const yes = confirm(text);
  Y.beat = performance.now();
  return yes;
}
async function diagReport() {
  const m = window.desktop?.diag ? await window.desktop.diag.get().catch(() => null) : null;
  const sg = window.WPSignal?.status();
  const share = S.filmShare ? 'Kino' : S.screenStream ? 'ekran' : S.remoteScreen ? 'partnyordan' : 'yox';
  const out = [`Synpeer diaqnostika — ${new Date().toISOString()}`];
  if (m) {
    out.push(`Versiya ${m.version} · Electron ${m.electron} · Chrome ${m.chrome} · ${m.os}`);
    out.push(`Ekran: ${m.display || '?'} · Pəncərə ${innerWidth}x${innerHeight} @${devicePixelRatio}x`);
    out.push(`Kino: ${m.film ? `${m.film.host}, ölçü ${m.film.size?.join('x')}, səhifə ${m.film.viewport ? `${Math.round(m.film.viewport.w)}x${Math.round(m.film.viewport.h)}` : '?'}, ${m.film.q}p${m.film.parked ? ', gizli' : ''}` : 'bağlı'} · Reklam bloklayıcı: ${m.adblock}`);
    out.push(`Yeniləmə: ${m.update?.phase || '?'}${m.update?.version ? ` ${m.update.version}` : ''}${m.update?.message ? ` (${m.update.message})` : ''}`);
  } else {
    out.push(`Brauzer: ${navigator.userAgent}`, `Pəncərə ${innerWidth}x${innerHeight} @${devicePixelRatio}x`);
  }
  out.push(`Kodek: ${preferH264 ? 'H.264 (aparat)' : 'VP8'} · Kino keyfiyyəti: ${filmHD ? '1080p' : '900p'}`);
  out.push(`Otaq: ${S.inRoom ? S.role || 'qoşulur' : 'lobby'} · Partnyor: ${S.conn?.open ? `bağlı${S.admitted ? ', təsdiqli' : ''}` : 'yox'} · Siqnal: PeerJS ${sg?.server ? '✓' : '✗'}, relay ${sg?.relays ?? '?'}/${sg?.total ?? '?'}`);
  out.push(`Kamera ${S.camOn ? 'açıq' : 'bağlı'}, mikrofon ${S.micOn ? 'açıq' : 'bağlı'}, paylaşım: ${share}`);
  out.push('', '--- Jurnal (M = tətbiq, R = pəncərə, K = Kino) ---');
  out.push(...(m ? m.lines : DIAG).slice(-300));
  return out.join('\n');
}
// Panel və hesabatlar: diag-ui.js (diagReport qısa hesabat + jurnal kimi TXT-in sonuna əlavə olunur)

// ---------- Versiya və avtomatik yeniləmə ----------
if (window.desktop?.update) {
  const U = window.desktop.update;
  let dismissed = '';
  let announced = '';
  let phase = '';
  const LABEL = { checking: 'Yoxlanılır…', ready: 'Yenidən başlat', none: 'Ən son versiyadır ✓', error: 'Alınmadı — yenə yoxla' };
  const showUpdate = (st) => {
    if (!st || typeof st !== 'object') return;
    if (st.current) el.appVersion.textContent = `Synpeer v${st.current}`;
    const off = st.phase === 'off';
    el.updateCheckBtn.classList.toggle('hidden', off);
    el.updateCheckBtn.disabled = ['checking', 'downloading'].includes(st.phase);
    el.updateCheckBtn.textContent = st.phase === 'downloading' ? `Yüklənir… ${st.percent || 0}%` : LABEL[st.phase] || 'Yeniləməni yoxla';
    phase = st.phase;
    const ready = phase === 'ready', broken = phase === 'error' && st.stage === 'install'; // yükləndi, amma quraşdırılmadı
    const v = String(st.version || '').slice(0, 20);
    el.updateText.textContent = broken ? `Yeni versiya${v ? ` v${v}` : ''} quraşdırılmadı. Synpeer-i bağlayıb yenidən aç və ya quraşdırma faylını GitHub-dan yüklə` : `Yeni versiya${v ? ` v${v}` : ''} hazırdır`;
    el.updateGo.classList.toggle('hidden', broken);
    el.updateBar.classList.toggle('hidden', !broken && (!ready || dismissed === v));
    if (ready && announced !== v) {
      announced = v;
      if (S.inRoom) sys(`⬆️ Yeni versiya${v ? ` v${v}` : ''} yükləndi — "Yenidən başlat" bas və ya tətbiq bağlananda özü quraşdırılacaq.`);
    }
  };
  U.onState(showUpdate);
  U.state().then(showUpdate).catch(() => {});
  el.updateLater.onclick = () => { dismissed = String(announced); el.updateBar.classList.add('hidden'); };
  const restart = () => {
    const busy = S.inRoom && S.conn?.open;
    if (busy && !ask('Tətbiq yenidən başlayacaq — partnyorla bağlantı bir neçə saniyəlik kəsiləcək, sonra özü bərpa olunacaq. Davam edək?')) return;
    U.install().catch((e) => sys(`Yeniləmə quraşdırılmadı: ${e.message}`, 'warn'));
  };
  el.updateGo.onclick = restart;
  // "Sonra" deyiləndən sonra yeniləməni buradan başlatmaq olar
  el.updateCheckBtn.onclick = () => (phase === 'ready' ? restart() : U.check().catch(() => {}));
} else {
  el.appVersion.textContent = 'Brauzer versiyası';
}

// ---------- Film adi videokartda donur → güclü kart təklifi (main/media.js ölçür) ----------
if (window.desktop?.diag.onGpuSuggest) {
  const LATER_MS = 7 * 86400e3; // "İndi yox" → bir həftə soruşulmur
  window.desktop.diag.onGpuSuggest((g) => {
    if (Date.now() - Number(store.get('wp-gpu-later') || 0) < LATER_MS) return;
    el.gpuText.textContent = `Film donur. "${String(g?.name || 'Güclü videokart').slice(0, 60)}" bunu düzəldə bilər`;
    el.gpuBar.classList.remove('hidden');
  });
  el.gpuLater.onclick = () => { store.set('wp-gpu-later', String(Date.now())); el.gpuBar.classList.add('hidden'); };
  el.gpuGo.onclick = () => {
    if (S.inRoom && !ask('Synpeer yenidən açılacaq. Sonra otağa yenidən girib filmi yenidən aç. Davam edək?')) return;
    window.desktop.diag.gpuBoost().catch((e) => sys(`Alınmadı: ${e.message}`, 'warn'));
  };
}
