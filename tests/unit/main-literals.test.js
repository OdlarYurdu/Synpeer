// Ev şəbəkəsi qoruması: eyni ünvanın bütün yazılış formaları ictimai sayılmır
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { publicUrl } = require('../../src/lib/sync-lib');

test('onluq/onaltılıq/səkkizlik IPv4, IPv4-mapped IPv6 və sondakı nöqtə', () => {
  for (const h of ['2130706433', '0x7f000001', '017700000001', '0x7f.0.0.1', '127.1', '127.0.0.1.', '0', '[::1]', '[::ffff:127.0.0.1]', '[::ffff:c0a8:101]', '[0:0:0:0:0:ffff:10.0.0.1]', 'localhost.', 'LOCALHOST', 'router.lan.', 'fritz.box.', '%31%32%37.0.0.1', '１２７.0.0.1']) {
    assert.strictEqual(publicUrl(`http://${h}/`), false, h);
  }
  assert.strictEqual(publicUrl('https://example.com/'), true);
});
