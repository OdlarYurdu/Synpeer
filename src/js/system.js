// Synpeer — Tətbiq: versiya, avtomatik yeniləmə bildirişi, qısa diaqnostika hesabatı
'use strict';

// ---------- Diaqnostika ----------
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
  out.push(`Otaq: ${S.inRoom ? S.role || 'qoşulur' : 'lobby'} · Partner: ${S.conn?.open ? `bağlı${S.admitted ? ', təsdiqli' : ''}` : 'yox'} · Siqnal: PeerJS ${sg?.server ? '✓' : '✗'}, relay ${sg?.relays ?? '?'}/${sg?.total ?? '?'}`);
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
  const LABEL = { checking: 'Yoxlanılır…', ready: 'Yeniləmə hazırdır', none: 'Ən son versiyadır ✓', error: 'Alınmadı — yenə yoxla' };
  const showUpdate = (st) => {
    if (!st || typeof st !== 'object') return;
    if (st.current) el.appVersion.textContent = `Synpeer v${st.current}`;
    const off = st.phase === 'off';
    el.updateCheckBtn.classList.toggle('hidden', off);
    el.updateCheckBtn.disabled = ['checking', 'downloading', 'ready'].includes(st.phase);
    el.updateCheckBtn.textContent = st.phase === 'downloading' ? `Yüklənir… ${st.percent || 0}%` : LABEL[st.phase] || 'Yeniləməni yoxla';
    const ready = st.phase === 'ready';
    const v = String(st.version || '').slice(0, 20);
    el.updateText.textContent = `Yeni versiya${v ? ` v${v}` : ''} hazırdır`;
    el.updateBar.classList.toggle('hidden', !ready || dismissed === v);
    if (ready && announced !== v) {
      announced = v;
      if (S.inRoom) sys(`⬆️ Yeni versiya${v ? ` v${v}` : ''} yükləndi — "Yenidən başlat" bas və ya tətbiq bağlananda özü quraşdırılacaq.`);
    }
  };
  U.onState(showUpdate);
  U.state().then(showUpdate).catch(() => {});
  el.updateCheckBtn.onclick = () => U.check().catch(() => {});
  el.updateLater.onclick = () => { dismissed = String(announced); el.updateBar.classList.add('hidden'); };
  el.updateGo.onclick = () => {
    const busy = S.inRoom && S.conn?.open;
    if (busy && !confirm('Tətbiq yenidən başlayacaq — partnyorla bağlantı bir neçə saniyəlik kəsiləcək, sonra özü bərpa olunacaq. Davam edək?')) return;
    U.install().catch(() => {});
  };
} else {
  el.appVersion.textContent = 'Brauzer versiyası';
}
