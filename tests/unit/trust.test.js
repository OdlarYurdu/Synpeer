// Bağlantının kimliyi (lib/trust-lib.js): barmaq izi və bağlantıya bağlı sübut
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const L = require('../../src/lib/trust-lib');
const FP = (x) => `sha-256 ${x}`;
const sdp = (...f) => ['v=0', ...f.map((x) => `a=fingerprint:${x}`), 'm=audio 9 UDP/TLS/RTP/SAVPF 111'].join('\r\n');

test('barmaq izi: böyük-kiçik hərf və təkrar fərq etmir; iki fərqli iz və ya izsiz SDP etibarsızdır', () => {
  assert.strictEqual(L.print(sdp('SHA-256 ab:cd', 'sha-256 AB:CD')), FP('AB:CD'));
  assert.strictEqual(L.print(sdp('sha-256 AB:CD', 'sha-256 11:22')), '', 'media sətrinə başqa iz əlavə etmək yoxlamanı keçmir');
  for (const bad of [sdp(), '', null, undefined, {}]) assert.strictEqual(L.print(bad), '');
  assert.ok(L.samePrint(sdp('sha-256 ab:cd'), FP('AB:CD')));
  for (const [s, w] of [[sdp('sha-256 AB:CD', 'sha-256 11:22'), FP('AB:CD')], [sdp(), ''], ['', ''], [sdp('sha-1 AB:CD'), FP('AB:CD')]]) assert.ok(!L.samePrint(s, w));
});
test('sübut: açara, rola və hər iki barmaq izinə bağlıdır', async () => {
  const p = await L.proof('a'.repeat(32), 'guest', FP('AA'), FP('BB'));
  assert.match(p, /^[0-9a-f]{64}$/);
  assert.strictEqual(await L.proof('a'.repeat(32), 'guest', FP('AA'), FP('BB')), p);
  for (const other of [['b'.repeat(32), 'guest', FP('AA'), FP('BB')], ['a'.repeat(32), 'host', FP('AA'), FP('BB')], ['a'.repeat(32), 'guest', FP('AC'), FP('BB')], ['a'.repeat(32), 'guest', FP('AA'), FP('BC')], ['a'.repeat(32), 'guest', FP('BB'), FP('AA')]]) assert.notStrictEqual(await L.proof(...other), p);
  for (const none of [['', 'guest', FP('AA'), FP('BB')], ['a', 'guest', '', FP('BB')], ['a', 'guest', FP('AA'), '']]) assert.strictEqual(await L.proof(...none), '');
});
test('müqayisə: boş və ya mətn olmayan dəyər heç vaxt uyğun gəlmir', () => {
  assert.ok(L.same('abc', 'abc'));
  for (const [a, b] of [['', ''], [null, null], [undefined, undefined], ['abc', 'abd'], ['abc', 'abcd'], [5, 5], [{}, {}]]) assert.ok(!L.same(a, b));
});
