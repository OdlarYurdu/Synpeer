// Synpeer — Ekran şəkli: pəncərənin verdiyi PNG (və ya Birgə izləmədəki saytın görüntüsü) "Şəkillər\Synpeer" qovluğuna
// yazılır və buferə kopyalanır. Yeri və adı yalnız burada seçilir: pəncərə fayl yolu göndərə bilmir.
'use strict';
const fs = require('fs');
const path = require('path');
const { app, clipboard, ClipboardItem, nativeImage, shell } = require('electron');
const diag = require('./diag');
const { S, filmAlive } = require('./state');

const MAX_BYTES = 100 * 1024 * 1024;
const MAX_SIDE = 16384;
const WAIT_MS = 4000;
const SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
// Uğurlu çəkiliş diaqnostikaya yazılmır: hesabat partnyora da göndərilə bilir, şəkil isə şəxsi işdir
let last = null; // son saxlanan faylın tam yolu ("qovluqda göstər" üçün)

// PNG başlığı: imza + IHDR (en, hündürlük). Başqa heç nə fayla yazılmır
function pngSize(buf) {
  if (buf.length < 33 || buf.length > MAX_BYTES || !buf.subarray(0, 8).equals(SIG) || buf.toString('latin1', 12, 16) !== 'IHDR') return null;
  const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20);
  return w >= 1 && h >= 1 && w <= MAX_SIDE && h <= MAX_SIDE ? { w, h } : null;
}
function stamp(d = new Date()) {
  const p = (x) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}.${p(d.getMinutes())}.${p(d.getSeconds())}`;
}
async function writeNew(dir, base, buf) {
  await fs.promises.mkdir(dir, { recursive: true });
  for (let i = 1; i < 100; i++) {
    const file = path.join(dir, `${base}${i > 1 ? ` (${i})` : ''}.png`);
    try { await fs.promises.writeFile(file, buf, { flag: 'wx' }); return file; } catch (e) { if (e.code !== 'EEXIST') throw e; } // mövcud şəkil əvəz olunmur
  }
  throw new Error('no free name');
}
// Cavabsız qalan əməliyyat düyməni kilidləməsin
function within(p) {
  let timer;
  const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error('timeout')), WAIT_MS); });
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
}
// Bufer başqa proqramda məşğuldursa (Windows), cavab gec gələ bilər: fayl onsuz da yazılıb
async function copy(buf) {
  try {
    await within(clipboard.write([new ClipboardItem({ 'image/png': new Blob([buf], { type: 'image/png' }) })]));
    return true;
  } catch (e) {
    diag.event('M', 'shot-copy-fail', { msg: String(e.message).slice(0, 80) });
    return false;
  }
}
async function store(buf) {
  const size = pngSize(buf);
  if (!size) throw new Error('bad png');
  let file = null, where = null;
  // Windows-un "qovluqlara nəzarətli giriş" qoruması Şəkillər-ə yazmağa icazə verməyə bilər: onda Yükləmələr
  for (const [id, name] of [['pictures', 'Şəkillər'], ['downloads', 'Yükləmələr']]) {
    try { file = await writeNew(path.join(app.getPath(id), 'Synpeer'), `Synpeer ${stamp()}`, buf); where = name; break; } catch (e) { diag.event('M', 'shot-write-fail', { id, code: String(e.code || e.message).slice(0, 40) }); }
  }
  if (file) last = file;
  const copied = await copy(buf);
  let thumb = '';
  try {
    const img = nativeImage.createFromBuffer(buf);
    if (!img.isEmpty()) thumb = img.resize({ width: Math.min(192, size.w) }).toDataURL();
  } catch {} // kiçik şəkil olmasa da bildiriş çıxır
  return { ...size, where, copied, thumb };
}
// Pəncərədən gələn PNG
function save(data) {
  if (!(data instanceof Uint8Array) || data.byteLength > MAX_BYTES) throw new Error('bad png');
  return store(Buffer.from(data.buffer, data.byteOffset, data.byteLength));
}
// Birgə izləmə: saytı pəncərə özü çəkə bilmir (başqa mənbə), onu Electron tutur — düymələrimiz və kameralar düşmür
async function view() {
  if (!S.filmView || !filmAlive()) return null;
  const img = await within(S.film.webContents.capturePage());
  return img.isEmpty() ? null : store(img.toPNG());
}
function show() {
  if (!last || !fs.existsSync(last)) return false;
  shell.showItemInFolder(last);
  return true;
}

module.exports = { save, view, show, pngSize, stamp };
