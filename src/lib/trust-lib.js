// Synpeer — Bağlantının kimliyi (təmiz funksiyalar, brauzersiz test olunur).
// Otaq kodunu bilən kənar adam siqnal kanalına partnyorun adından zəng yaza bilər. Buna görə bütün bağlantılar bir DTLS
// sertifikatı ilə qurulur və media zənginin barmaq izi təsdiqlənmiş çat bağlantısının barmaq izi ilə tutuşdurulur.
// Yadda qalmış açar da çılpaq göndərilmir: məhz bu bağlantıya bağlı sübut (HMAC) göndərilir, başqa bağlantıda işə yaramır.
'use strict';
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TrustLib = api;
})(typeof self !== 'undefined' ? self : this, () => {
  // SDP-dəki bütün barmaq izləri (təkrarsız): 'sha-256 AB:CD:…'
  function prints(sdp) {
    const out = new Set();
    for (const m of String(sdp || '').matchAll(/^a=fingerprint:[ \t]*(\S+)[ \t]+(\S+)/gim)) out.add(`${m[1].toLowerCase()} ${m[2].toUpperCase()}`);
    return [...out];
  }
  // Bağlantının tək barmaq izi; yoxdursa və ya bir neçədirsə — boş (etibar edilmir)
  function print(sdp) {
    const p = prints(sdp);
    return p.length === 1 ? p[0] : '';
  }
  const samePrint = (sdp, want) => !!want && print(sdp) === want;

  const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
  // who: 'guest' | 'host' — bir tərəfin sübutu o biri tərəfin sübutu kimi geri göndərilə bilməsin
  async function proof(token, who, guestPrint, hostPrint) {
    const subtle = globalThis.crypto?.subtle;
    if (!subtle || !token || !guestPrint || !hostPrint) return '';
    const enc = new TextEncoder();
    const key = await subtle.importKey('raw', enc.encode(token), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    return hex(await subtle.sign('HMAC', key, enc.encode(`synpeer|${who}|${guestPrint}|${hostPrint}`)));
  }
  // Uzunluğu və məzmunu sabit vaxtda müqayisə
  function same(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string' || !a || a.length !== b.length) return false;
    let d = 0;
    for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return d === 0;
  }
  return { prints, print, samePrint, proof, same };
});
