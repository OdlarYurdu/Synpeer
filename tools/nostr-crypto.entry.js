// src/vendor/nostr-crypto.min.js-in mənbəyi (ehtiyat siqnal kanalı üçün Nostr imzası).
// Yenidən qurmaq:  npm run vendor:nostr
// (@noble/curves 1.9.8 + @noble/hashes 1.8.2 — versiyalar sabitdir ki, CI eyni baytları yoxlaya bilsin; MIT — Paul Miller; esbuild ilə tək IIFE faylına yığılır)
import { schnorr } from '@noble/curves/secp256k1';
import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils';

self.WPNostrCrypto = Object.freeze({
  keygen() { const sk = schnorr.utils.randomPrivateKey(); return { sk, pk: bytesToHex(schnorr.getPublicKey(sk)) }; },
  sha256hex(s) { return bytesToHex(sha256(utf8ToBytes(s))); },
  sign(idHex, sk) { return bytesToHex(schnorr.sign(hexToBytes(idHex), sk)); },
  verify(sigHex, idHex, pkHex) { try { return schnorr.verify(hexToBytes(sigHex), hexToBytes(idHex), hexToBytes(pkHex)); } catch { return false; } },
});
