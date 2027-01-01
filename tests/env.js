// Testlər üçün ümumi parametrlər: yollar, portlar, (varsa) proxy
'use strict';
const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(__dirname, 'output'); // ekran şəkilləri, diaqnostika nümunəsi (git-ə düşmür)
fs.mkdirSync(OUT, { recursive: true });

const APP_PORT = 8765; // src/ (brauzer versiyası)
const FILM_PORT = 8766; // tests/fixtures/filmsite (Kino üçün test saytı)
const APP_URL = `http://localhost:${APP_PORT}`;
const FILM_URL = `http://127.0.0.1:${FILM_PORT}`;

// Mühit HTTPS proxy tələb edirsə (məs. bulud konteyneri) — lokal ünvanlar proxy-dən keçmir
const PROXY_SERVER = process.env.HTTPS_PROXY || process.env.https_proxy || '';
const PROXY = PROXY_SERVER ? { server: PROXY_SERVER, bypass: 'localhost,127.0.0.1' } : undefined;
const electronNetArgs = (bypass = 'localhost;127.0.0.1') =>
  PROXY_SERVER ? [`--proxy-server=${PROXY_SERVER}`, `--proxy-bypass-list=${bypass}`] : [];

// Hər test faylında eyni kiçik köməkçilər
function harness() {
  let fails = 0;
  const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
  const t = async (name, fn) => {
    if (process.env.ONLY && !['qoşulma', 'seçici', 'izləyici'].includes(name) && !process.env.ONLY.split(',').includes(name)) return;
    try { await fn(); } catch (e) { ok(false, name + ': ' + e.message.split('\n')[0]); }
  };
  const fail = () => fails++;
  const done = () => { console.log(fails ? `\n${fails} FAIL` : '\nALL PASS'); process.exit(fails ? 1 : 0); };
  return { ok, t, fail, done, get fails() { return fails; } };
}

// HTTPS test saytı: YouTube/Google ünvanları HSTS siyahısındadır (http açılmır). Sertifikat test zamanı yaradılır
// və Electron yalnız ona etibar edir (--ignore-certificate-errors-spki-list — yalnız bu açar, başqa heç nə).
const FILM_TLS_PORT = 8767;
const TLS_HOSTS = ['www.youtube.com', 'accounts.google.com'];
function testCert() {
  const crypto = require('crypto');
  const { spawnSync } = require('child_process');
  const key = path.join(OUT, 'test-key.pem'), cert = path.join(OUT, 'test-cert.pem');
  const fresh = fs.existsSync(cert) && Date.now() - fs.statSync(cert).mtimeMs < 86400e3;
  if (!fresh) {
    const r = spawnSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '2',
      '-subj', '/CN=synpeer-test', '-addext', `subjectAltName=${TLS_HOSTS.map((h) => 'DNS:' + h).join(',')}`, '-keyout', key, '-out', cert], { stdio: 'ignore' });
    if (r.error || r.status !== 0) return null;
  }
  const pem = fs.readFileSync(cert);
  const spki = crypto.createHash('sha256').update(new crypto.X509Certificate(pem).publicKey.export({ type: 'spki', format: 'der' })).digest('base64');
  return { key: fs.readFileSync(key), cert: pem, spki };
}

// Düymələr özü gizlənir, Playwright isə siçanı tərpətməzdən əvvəl düymənin basıla bildiyini gözləyir: insan kimi əvvəl siçan tərpənir
function human(p) {
  let n = 0;
  for (const name of ['click', 'dblclick', 'hover']) {
    const orig = p[name].bind(p);
    p[name] = async (...a) => {
      // Görünürsə, vaxtı təzələnir: yoxlama ilə klik arasında gizlənməsin
      if (await p.evaluate(() => { const i = document.body.classList.contains('idle'); if (!i && typeof wake === 'function') wake(); return i; }).catch(() => false)) { n = (n + 1) % 2; await p.mouse.move(420 + n * 30, 330 + n * 20); }
      return orig(...a);
    };
  }
  return p;
}

module.exports = { human, ROOT, OUT, APP_PORT, FILM_PORT, FILM_TLS_PORT, TLS_HOSTS, APP_URL, FILM_URL, PROXY, electronNetArgs, harness, testCert };
