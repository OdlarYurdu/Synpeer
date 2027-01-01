// Ekran şəkli (main tərəfi): yalnız öz pəncərəmizdən gələn həqiqi PNG, yalnız bizim seçdiyimiz yerə, heç nəyi əvəz etmədən
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const zlib = require('zlib');
const { pathToFileURL } = require('url');
const { rec, electron } = require('./electron-stub');

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'synpeer-shot-'));
process.on('exit', () => fs.rmSync(DIR, { recursive: true, force: true }));
const paths = { pictures: path.join(DIR, 'p'), downloads: path.join(DIR, 'd') };
const userData = electron.app.getPath;
electron.app.getPath = (id) => paths[id] || userData(id);
const clip = { n: 0, fail: false };
electron.ClipboardItem = class { constructor(x) { this.x = x; } };
electron.clipboard = { async write([i]) { if (clip.fail) throw new Error('busy'); clip.n++; clip.last = Buffer.from(await i.x['image/png'].arrayBuffer()); } };
electron.nativeImage = { createFromBuffer: (b) => ({ isEmpty: () => false, resize: ({ width }) => ({ toDataURL: () => `data:image/png;w=${width}` }), b }) };
electron.shell.showItemInFolder = (f) => { rec.shown = f; };
const shot = require('../../main/shot');
const { S } = require('../../main/state');
const { registerIpc } = require('../../main/ipc');
const { INDEX_PATH } = require('../../main/paths');
registerIpc();
const app = { senderFrame: { url: pathToFileURL(INDEX_PATH).href } };
const files = (id) => (fs.existsSync(path.join(paths[id], 'Synpeer')) ? fs.readdirSync(path.join(paths[id], 'Synpeer')) : []);

function png(w, h) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(zlib.crc32 ? zlib.crc32(body) : 0, body.length + 4);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.alloc(8))), chunk('IEND', Buffer.alloc(0))]);
}

test('şəkil baytı-baytına Şəkillər/Synpeer-ə yazılır və buferə düşür; eyni saniyədəki ikincisi birincini əvəz etmir', async () => {
  const buf = png(1920, 1080);
  // Uint8Array daha böyük yaddaşın bir hissəsi ola bilər: yalnız öz hissəsi yazılmalıdır
  const big = new Uint8Array(buf.length + 50); big.set(buf, 20);
  const [a, b] = [await rec.handle['shot-save'](app, big.subarray(20, 20 + buf.length)), await rec.handle['shot-save'](app, new Uint8Array(buf))];
  assert.deepStrictEqual([a.w, a.h, a.where, a.copied], [1920, 1080, 'Şəkillər', true]);
  assert.match(a.thumb, /w=192$/);
  assert.strictEqual(b.where, 'Şəkillər');
  const list = files('pictures');
  assert.strictEqual(list.length, 2);
  for (const f of list) {
    assert.match(f, /^Synpeer \d{4}-\d\d-\d\d \d\d\.\d\d\.\d\d( \(2\))?\.png$/);
    assert.ok(fs.readFileSync(path.join(paths.pictures, 'Synpeer', f)).equals(buf));
  }
  assert.strictEqual(clip.n, 2);
  assert.ok(clip.last.equals(buf));
  assert.strictEqual(rec.handle['shot-show'](app), true);
  assert.ok(list.includes(path.basename(rec.shown)));
  assert.ok(!JSON.stringify(require('../../main/diag').events()).includes('shot'), 'çəkiliş diaqnostikaya (partnyora gedən hesabata) düşmür');
});
test('yad səhifə, PNG olmayan və həddən böyük ölçü rədd olunur', async () => {
  const bad = { senderFrame: { url: 'https://evil.example/' } };
  for (const ch of ['shot-save', 'shot-view', 'shot-show']) assert.throws(() => rec.handle[ch](bad, new Uint8Array(png(1, 1))), /forbidden/);
  const before = files('pictures').length;
  for (const x of [undefined, 'C:\\x.png', [1, 2], {}]) assert.throws(() => rec.handle['shot-save'](app, x), /bad png/);
  for (const x of [Buffer.from('MZ' + 'x'.repeat(100)), png(0, 10), png(40000, 10), png(10, 10).subarray(0, 20)]) await assert.rejects(rec.handle['shot-save'](app, new Uint8Array(x)), /bad png/);
  assert.strictEqual(files('pictures').length, before);
});
test('Şəkillər-ə yazmaq olmursa Yükləmələr; heç yerə olmursa bufer qalır; bufer məşğuldursa fayl qalır', async () => {
  const good = { ...paths };
  fs.writeFileSync(path.join(DIR, 'blok'), ''); // qovluq yerinə fayl: mkdir alınmır
  paths.pictures = path.join(DIR, 'blok');
  assert.strictEqual((await rec.handle['shot-save'](app, new Uint8Array(png(10, 10)))).where, 'Yükləmələr');
  assert.strictEqual(files('downloads').length, 1);
  paths.downloads = path.join(DIR, 'blok');
  const r = await rec.handle['shot-save'](app, new Uint8Array(png(10, 10)));
  assert.deepStrictEqual([r.where, r.copied], [null, true]);
  Object.assign(paths, good);
  clip.fail = true;
  const q = await rec.handle['shot-save'](app, new Uint8Array(png(10, 10)));
  assert.deepStrictEqual([q.where, q.copied], ['Şəkillər', false]);
  clip.fail = false;
});
test('Birgə izləmə: yalnız içəridəki sayt çəkilir; görünüş yoxdursa heç nə', async () => {
  assert.strictEqual(await rec.handle['shot-view'](app), null);
  let empty = false;
  S.film = { isDestroyed: () => false, webContents: { capturePage: async () => ({ isEmpty: () => empty, toPNG: () => png(1280, 620) }) } };
  assert.strictEqual(await rec.handle['shot-view'](app), null, 'gizli Kino pəncərəsi bu yolla çəkilmir');
  S.filmView = true;
  const r = await rec.handle['shot-view'](app);
  assert.deepStrictEqual([r.w, r.h, r.where], [1280, 620, 'Şəkillər']);
  empty = true;
  assert.strictEqual(await rec.handle['shot-view'](app), null);
  S.film = null; S.filmView = false;
});
