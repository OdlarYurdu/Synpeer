// Synpeer — Ekran şəkli: yalnız görüntünün özü (film, paylaşılan ekran və ya partnyorun kamerası) — düymələr, çat və
// kiçik kameralar düşmür. Kadr gəldiyi tam ölçüdə götürülür (pəncərənin ölçüsündə yox). Fayl və bufer: main/shot.js
'use strict';

let shotBusy = false;
// Videonun hazırkı kadrı → PNG
async function grabFrame(video) {
  const w = video.videoWidth, h = video.videoHeight;
  if (!video.srcObject || !w || !h || video.readyState < 2) return null;
  const c = Object.assign(document.createElement('canvas'), { width: w, height: h });
  c.getContext('2d', { alpha: false }).drawImage(video, 0, 0, w, h);
  return new Promise((res) => c.toBlob(res, 'image/png'));
}
// tile = true: kiçik pəncərədəki görüntü (film gedəndə partnyorun kamerası)
async function takeShot(tile = false) {
  if (shotBusy || !S.inRoom) return;
  shotBusy = true;
  const video = tile ? el.remoteCam : el.stageVideo;
  const kind = tile ? (S.pinCam ? 'screen' : 'cam') : syncOn() ? 'view' : el.stage.classList.contains('cam-mode') ? 'cam' : 'screen';
  try {
    if (kind === 'cam' && !S.remoteVideoOn) { shotToast('Kamera söndürülüb', 'Çəkməyə görüntü yoxdur'); return; }
    let r;
    if (kind === 'view') r = await window.desktop.shot.view();
    else {
      const blob = await grabFrame(video);
      r = blob && (window.desktop ? await window.desktop.shot.save(new Uint8Array(await blob.arrayBuffer())) : shotDownload(blob, video));
    }
    if (!r) { shotToast('Şəkil çəkilmədi', 'Hələ görüntü yoxdur'); return; }
    if (!r.where && !r.copied) throw new Error('not saved');
    shotFlash(tile ? el.remoteTile : el.stage);
    if (r.where) shotToast(r.copied ? 'Şəkil saxlandı və kopyalandı' : 'Şəkil saxlandı', `${r.where}${r.web ? '' : '\\Synpeer'} · ${r.w}×${r.h}`, r);
    else shotToast('Şəkil yalnız kopyalandı', 'Qovluğa yazmaq alınmadı. Ctrl+V ilə yapışdıra bilərsən', r);
  } catch (e) {
    dEvent('shot-fail', { kind, msg: String(e?.message).slice(0, 80) });
    shotToast('Şəkil alınmadı', 'Bir də yoxla');
  } finally { shotBusy = false; }
}
// Brauzer versiyası: fayl yükləmə kimi saxlanılır
function shotDownload(blob, video) {
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `Synpeer ${Date.now()}.png` });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  return { w: video.videoWidth, h: video.videoHeight, where: 'Yükləmələr', copied: false, web: true };
}
function shotFlash(node) {
  const f = Object.assign(document.createElement('div'), { className: 'shot-flash' });
  node.append(f);
  setTimeout(() => f.remove(), 320);
}
function shotToast(title, text, r) {
  document.querySelector('.toast.shot')?.remove();
  const t = Object.assign(document.createElement('div'), { className: 'toast shot' });
  t.setAttribute('role', 'status');
  const body = document.createElement('div');
  body.append(Object.assign(document.createElement('b'), { textContent: title }), document.createTextNode(text));
  if (r?.thumb) t.append(Object.assign(document.createElement('img'), { src: r.thumb, alt: '' }));
  t.append(body);
  if (r?.where && window.desktop) {
    t.title = 'Qovluqda göstər';
    t.onclick = () => { window.desktop.shot.show().catch(() => {}); t.remove(); };
  } else t.onclick = () => t.remove();
  el.toasts.insertBefore(t, document.getElementById('typingBubble'));
  setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 450); }, r ? 5000 : 3000);
}
el.shotBtn.onclick = () => takeShot();
el.tileShot.addEventListener('click', (e) => { e.stopPropagation(); takeShot(true); }); // klik kameranın yerini dəyişməsin
el.tileShot.addEventListener('dblclick', (e) => e.stopPropagation());
