// Sərbəst kameralar: yer və ölçü hesabı (lib/cams-lib.js)
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const C = require('../../src/lib/cams-lib');

const AREA = { x: 6, y: 104, w: 1000, h: 500 };
const near = (a, b, m) => assert.ok(Math.abs(a - b) < 0.01, `${m || ''} ${a} ≠ ${b}`);
const inside = (c, r, m) => assert.ok(c.x >= r.x - 0.01 && c.y >= r.y - 0.01 && c.x + c.w <= r.x + r.w + 0.01 && c.y + c.h <= r.y + r.h + 0.01, `${m} sahədən çıxıb: ${JSON.stringify(c)}`);

test('yer yaddaşa yazılıb oxunanda eynidir, nisbət 16:9 qalır', () => {
  const p = C.toPos({ x: 300, y: 200, w: 320 }, AREA), c = C.toRect(p, AREA);
  near(c.x, 300); near(c.y, 200); near(c.w, 320); near(c.h, 180);
});
test('küncdəki kamera pəncərə ölçüsü dəyişəndə həmin küncdə qalır, heç bir ölçüdə kənara çıxmır', () => {
  const p = C.toPos({ x: 99999, y: 99999, w: 300 }, AREA);
  for (const r of [AREA, { x: 6, y: 60, w: 2500, h: 1300 }, { x: 6, y: 104, w: 300, h: 200 }, { x: 0, y: 0, w: 90, h: 40 }]) {
    const c = C.toRect(p, r);
    inside(c, r, `${r.w}x${r.h}`);
    near(c.x + c.w, r.x + r.w, 'sağ'); near(c.y + c.h, r.y + r.h, 'aşağı');
  }
  const o = C.toRect(C.toPos({ x: -500, y: -500, w: 300 }, AREA), AREA);
  near(o.x, AREA.x); near(o.y, AREA.y);
});
test('ölçü tutacağı sahənin ortasına baxan küncdədir', () => {
  const at = (x, y) => C.corner({ x, y, w: 200, h: 112 }, AREA);
  assert.deepStrictEqual([at(10, 110), at(800, 110), at(10, 480), at(800, 480)], ['se', 'sw', 'ne', 'nw']);
});
test('ölçü dəyişəndə qarşı künc yerində qalır, hədlər saxlanılır', () => {
  for (const [k, sx, sy] of [['se', 1, 1], ['sw', -1, 1], ['ne', 1, -1], ['nw', -1, -1]]) {
    const c = { x: 400, y: 300, w: 200, h: 112.5 };
    const fixed = (r) => [k.includes('w') ? r.x + r.w : r.x, k.includes('n') ? r.y + r.h : r.y];
    for (const d of [80, 5000, -5000]) {
      const r = C.resize(c, k, sx * d, 0, AREA);
      const [a, b] = [fixed(c), fixed(r)];
      near(a[0], b[0], `${k} ${d}`); near(a[1], b[1], `${k} ${d}`);
      near(r.w / r.h, 16 / 9); inside(r, AREA, `${k} ${d}`);
      if (d === 80) near(r.w, 280);
      if (d === -5000) near(r.w, C.MIN_W);
    }
  }
});
test('yaddaşdakı zədəli və ya yad qiymət nəzərə alınmır', () => {
  const none = { remote: null, local: null };
  for (const t of ['', null, 'x', '5', 'null', '[]', '{"remote":1}', '{"remote":{"x":2,"y":0,"w":0.2}}', '{"remote":{"x":0,"y":0,"w":0}}', '{"local":{"x":"0","y":0,"w":0.2}}', '{"local":{"x":0,"y":0}}']) {
    assert.deepStrictEqual(C.parse(t), none, String(t));
  }
  assert.deepStrictEqual(C.parse('{"remote":{"x":1,"y":0.5,"w":0.3,"z":9},"evil":1}'), { remote: { x: 1, y: 0.5, w: 0.3 }, local: null });
});
test('bir kameranı daşımaq o birinin seçilmiş ölçüsünü və yerini pozmur', () => {
  const pos = { remote: { x: 1, y: 1, w: 0.5 }, local: { x: 0, y: 0, w: 0.2 } };
  const now = { x: 10, y: 110, w: 200, h: 112.5 }; // dar pəncərədə kiçilib
  const was = [['remote', now], ['local', { x: 300, y: 200, w: 200, h: 112.5 }]];
  const a = C.keep(pos, was, 'local', AREA, AREA);
  assert.ok(!('remote' in a), 'sahə dəyişməyib → toxunulmur');
  near(a.local.w, 0.2);
  const b = C.keep(pos, was, 'local', AREA, { ...AREA, y: 60, h: 544 });
  assert.strictEqual(b.remote.w, 0.5);
  near(C.toRect(b.remote, { ...AREA, y: 60, h: 544 }).x, 6 + (4 / 800) * (1000 - 500), 'ekrandakı yer payı');
});
