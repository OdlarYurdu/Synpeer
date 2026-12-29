// Synpeer — Kameraları daşımaq: hər iki kamera siçanla filmin üstündə istənilən yerə qoyulur və ölçüsü dəyişir.
// Yer yalnız bu kompüterdə yadda qalır (partnyorun ekranına təsir etmir). Hesab: lib/cams-lib.js
'use strict';

const CAM_TILES = [['remote', el.remoteTile], ['local', el.localTile]];
const Cams = { pos: CamsLib.parse(store.get('wp-cams', '')), busy: null };
const DRAG_PX = 6;      // bundan az hərəkət klikdir (klik kamera ilə filmin yerini dəyişir)
const FREE_MIN_W = 240; // zolaqdan çıxan kamera ən azı bu endə olur

// Kameranın gəzə bildiyi sahə (theater-ə nisbətən): düymələrin və ünvan panelinin üstünə düşmür
function camArea() {
  const th = el.theater, css = getComputedStyle(th);
  const px = (name, d) => { const v = parseFloat(css.getPropertyValue(name)); return Number.isFinite(v) ? v : d; };
  const film = el.room.classList.contains('screen-mode');
  const top = film ? px('--strip', 98) : 60, bottom = film ? px('--band', 78) : 92, m = 6;
  return { x: m, y: top + m, w: Math.max(1, th.clientWidth - 2 * m), h: Math.max(1, th.clientHeight - top - bottom - 2 * m) };
}
const isDocked = (tile) => !tile.classList.contains('hidden') && !tile.classList.contains('free');

// layoutBars() çağırır: əvvəl hansı kamera sərbəstdir, zolaqda neçə piksel tutulub
function camsDock(film) {
  for (const [name, tile] of CAM_TILES) tile.classList.toggle('free', !!Cams.pos[name]);
  const docked = CAM_TILES.map(([, tile]) => tile).filter(isDocked);
  const collapsed = el.cams.classList.contains('collapsed');
  // İki kamera da filmin üstündədirsə və ünvan paneli yoxdursa, yuxarı zolaq daralır və film böyüyür.
  // Daşıyarkən yox: film siçanın altında yerini dəyişərdi
  if (!Cams.busy) el.room.classList.toggle('strip-slim', film && !docked.length && el.filmBar.classList.contains('hidden'));
  if (!film || collapsed || !docked.length) return 0;
  return docked.reduce((sum, tile) => sum + tile.offsetWidth, 0) + (docked.length - 1) * 8 + 24;
}
// Sonra sərbəst kameraların yeri (zolaqların hündürlüyü artıq məlumdur)
function camsPlace() {
  const area = camArea();
  for (const [name, tile] of CAM_TILES) {
    const p = Cams.pos[name], css = tile.style;
    if (!p) { css.left = css.top = css.width = css.height = ''; continue; }
    const c = CamsLib.toRect(p, area);
    Object.assign(css, { left: `${c.x}px`, top: `${c.y}px`, width: `${c.w}px`, height: `${c.h}px` });
    if (Cams.busy !== name) tile.dataset.grip = CamsLib.corner(c, area); // ölçü dəyişərkən künc sıçramasın
  }
}
// name — indi yeri/ölçüsü dəyişən kamera
function camsSave(name) {
  // Yuxarı zolaq indi daralıb-genişlənə bilər: sahə dəyişsə də, kameralar ekranda buraxıldığı yerdə qalır
  // (gizli kamera ölçülmür: onun ekranda yeri yoxdur, yaddaşdakı yeri toxunulmaz qalır)
  const before = camArea();
  const was = CAM_TILES.filter(([n, tile]) => Cams.pos[n] && !tile.classList.contains('hidden')).map(([n, tile]) => [n, tileRect(tile)]);
  layoutBars();
  const area = camArea();
  Object.assign(Cams.pos, CamsLib.keep(Cams.pos, was, name, before, area));
  camsPlace();
  store.set('wp-cams', JSON.stringify(Cams.pos));
}

// Tile-ın theater-ə nisbətən yeri
function tileRect(tile) {
  const t = tile.getBoundingClientRect(), th = el.theater.getBoundingClientRect();
  return { x: t.left - th.left, y: t.top - th.top, w: t.width, h: t.height };
}
// Siçanı buraxana qədər izlə: move(dx, dy), sonda end(). Birgə izləmədə sayt ayrı prosesdir. Həqiqi siçanı Chromium
// buraxılana qədər bizdə saxlayır (ölçülüb), süni hadisələrdə isə (test, uzaqdan idarə) sayt onu alırdı: bu müddətdə sayt siçana bağlıdır
function track(node, e, move, end) {
  try { node.setPointerCapture(e.pointerId); } catch {}
  el.room.classList.add('tracking');
  const on = (ev) => {
    if (ev.pointerId !== e.pointerId) return;
    if (!ev.buttons) { off(ev); return; } // buraxma anı itib
    move(ev.clientX - e.clientX, ev.clientY - e.clientY);
  };
  const off = (ev) => {
    if (ev.pointerId !== e.pointerId) return;
    node.removeEventListener('pointermove', on);
    node.removeEventListener('pointerup', off);
    node.removeEventListener('pointercancel', off);
    node.removeEventListener('lostpointercapture', off);
    el.room.classList.remove('tracking');
    end();
  };
  node.addEventListener('pointermove', on);
  node.addEventListener('pointerup', off);
  node.addEventListener('pointercancel', off);
  node.addEventListener('lostpointercapture', off); // tile gizlənəndə pointerup gəlməyə bilər
}

for (const [name, tile] of CAM_TILES) {
  const grip = tile.querySelector('.resize-grip'), home = tile.querySelector('.tile-home');
  let dragged = false; // bu jest daşımadır (klik deyil)
  tile.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || Cams.busy || e.target === grip || home.contains(e.target)) return;
    e.preventDefault(); // mətn/şəkil dartılması başlamasın
    if (anyPopOpen()) togglePop(null, null, false); // preventDefault mousedown-u da kəsir, panellər isə onunla bağlanır
    dragged = false;
    const c = tileRect(tile), gx = (e.clientX - tile.getBoundingClientRect().left) / c.w, gy = (e.clientY - tile.getBoundingClientRect().top) / c.h;
    const px = c.x + gx * c.w, py = c.y + gy * c.h; // siçanın theater-dəki yeri
    track(tile, e, (dx, dy) => {
      if (Cams.busy && Cams.busy !== name) return; // sensor ekranda ikinci barmaq o biri kameradadır
      if (!dragged && Math.hypot(dx, dy) < DRAG_PX) return;
      const area = camArea();
      const w = CamsLib.fitW(Cams.pos[name] ? Cams.pos[name].w * area.w : Math.max(c.w, FREE_MIN_W), area), h = w / CamsLib.RATIO;
      if (!dragged) { dragged = true; Cams.busy = name; tile.classList.add('dragging'); }
      Cams.pos[name] = CamsLib.toPos({ x: px + dx - gx * w, y: py + dy - gy * h, w }, area);
      layoutBars();
    }, () => {
      if (!dragged) return;
      Cams.busy = null;
      hoverChrome = false; // siçan kameranın üstündə qalıb: düymələr yenə özü gizlənə bilsin
      wake();
      tile.classList.remove('dragging');
      camsSave(name);
      setTimeout(() => { dragged = false; }, 0); // klik pointerup-dan dərhal sonra gəlir
    });
  });
  // Daşıyandan sonrakı klik kamera ilə filmin yerini dəyişməsin
  tile.addEventListener('click', (e) => { if (dragged) { dragged = false; e.stopImmediatePropagation(); } }, true);

  grip.addEventListener('click', (e) => e.stopPropagation());
  grip.addEventListener('dblclick', (e) => e.stopPropagation());
  grip.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || Cams.busy) return;
    e.preventDefault();
    e.stopPropagation();
    if (!Cams.pos[name]) { resizeDocked(e); return; }
    const c = tileRect(tile), k = tile.dataset.grip;
    Cams.busy = name;
    tile.classList.add('resizing');
    track(grip, e, (dx, dy) => {
      const area = camArea();
      Cams.pos[name] = CamsLib.toPos(CamsLib.resize(c, k, dx, dy, area), area);
      layoutBars();
    }, () => { Cams.busy = null; tile.classList.remove('resizing'); camsSave(name); });
  });

  home.addEventListener('click', (e) => { e.stopPropagation(); home.blur(); Cams.pos[name] = null; camsSave(name); });
  home.addEventListener('dblclick', (e) => e.stopPropagation());
}

// Adi yerdə (sağ yuxarı künc) partnyorun kiçik pəncərəsinin eni: yer dəyişəndə film burada görünür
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
function resizeDocked(e) {
  const w0 = el.remoteTile.getBoundingClientRect().width;
  el.remoteTile.classList.add('resizing');
  // Künc solda-aşağıdadır: sola və ya aşağı dartmaq böyüdür
  track(el.tileGrip, e, (dx, dy) => { tileW = applyTileWidth(w0 + Math.max(-dx, dy * CamsLib.RATIO)); }, () => {
    el.remoteTile.classList.remove('resizing');
    store.set('wp-tile-w', String(tileW));
  });
}
