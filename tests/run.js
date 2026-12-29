// Bütün testləri işə salır: statik serverləri qaldırır, test filmini (lazım olsa) yaradır, suitləri ardıcıl icra edir.
//   node tests/run.js            → unit + bütün əsas E2E suitlər
//   node tests/run.js room kino  → yalnız seçilmişlər
//   node tests/run.js --list
// Linux-da ekran yoxdursa Electron suitləri üçün: xvfb-run -a node tests/run.js
'use strict';
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { ROOT, APP_PORT, FILM_PORT, FILM_TLS_PORT, testCert } = require('./env');
const { serve } = require('./serve');

const SUITES = {
  unit: { cmd: ['--test', 'tests/unit/*.test.js'], about: 'Modul ardıcıllığı, sintaksis, index.html (brauzersiz)' },
  room: { file: 'room.e2e.js', about: 'Otaq, təsdiq, layout, çat, reaksiyalar, server asılanda ehtiyat kanal' },
  social: { file: 'social.e2e.js', about: 'Avatar, mövzu, typing/oxundu, ürəklər, son otaqlar' },
  reconnect: { file: 'reconnect.e2e.js', about: 'Qopma/bərpa, host çıxanda təhvil, rədd' },
  signal: { file: 'signal.e2e.js', about: 'Ehtiyat siqnal (Nostr): server ölü / relay-lər ölü / qarışıq' },
  security: { file: 'security.e2e.js', about: 'Təsdiqsiz mesajlar, partnyor idarəsi, çat HTML, Nostr saxta/köhnə/təkrar hadisələr' },
  identity: { file: 'identity.e2e.js', about: 'Partnyorun kimliyi (sübut, barmaq izi), eyni anda paylaşma, pəncərələrdə klaviatura' },
  kino: { file: 'kino.e2e.js', electron: true, about: 'Electron: Kino brauzeri, pleyer, bərpa, diaqnostika, yeniləmə' },
  watch: { file: 'watch.e2e.js', electron: true, about: 'Electron: Birgə izləmə — iki proqram, şəbəkə gecikməsi, həqiqi vaxt fərqi' },
  site: { file: 'site.e2e.js', electron: true, about: 'Electron: Birgə izləmə — saytların davranışı (yeni tab, tam ekran, yönləndirmə, ilişmə, qısa klip)' },
  hidpi: { file: 'hidpi.e2e.js', electron: true, extra: true, about: 'Electron: HiDPI tam ekranda siçan (WP_DSF=2.5, böyük ekran)' },
};

const args = process.argv.slice(2);
if (args.includes('--list')) {
  for (const [k, s] of Object.entries(SUITES)) console.log(`${k.padEnd(10)} ${s.about}${s.extra ? '  (yalnız adla)' : ''}`);
  process.exit(0);
}
const pick = args.length ? args : Object.keys(SUITES).filter((k) => !SUITES[k].extra);
for (const k of pick) if (!SUITES[k]) { console.error(`Naməlum suit: ${k} (bax --list)`); process.exit(2); }

const FILMS = [ // fayl, ölçü, uzunluq (san), keyfiyyət
  ['film.webm', '1280x720', 120, '700k'],
  ['short.webm', '320x180', 20, '100k'], // birgə izlənməyəcək qədər qısa klip
];
function ensureFilm() {
  for (const [name, size, sec, rate] of FILMS) {
    const f = path.join(__dirname, 'fixtures/filmsite', name);
    if (fs.existsSync(f)) continue;
    console.log(`• Test videosu yaradılır (ffmpeg, ${sec} san, ${size} + 440 Hz səs)…`);
    const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', `testsrc=size=${size}:rate=30:duration=${sec}`,
      '-f', 'lavfi', '-i', `sine=frequency=440:sample_rate=48000:duration=${sec}`,
      '-c:v', 'libvpx', '-b:v', rate, '-deadline', 'realtime', '-cpu-used', '8', '-g', '60',
      '-c:a', 'libopus', '-b:a', '64k', f], { stdio: 'inherit' });
    if (r.error || r.status !== 0) { console.error('ffmpeg tapılmadı və ya alınmadı — Kino testləri üçün lazımdır'); process.exit(2); }
  }
}

const runOne = (name) => new Promise((resolve) => {
  const s = SUITES[name];
  const argv = s.cmd || [path.join(__dirname, 'e2e', s.file)];
  console.log(`\n══════ ${name} — ${s.about}`);
  const t0 = Date.now();
  const p = spawn(process.execPath, argv, { cwd: ROOT, stdio: 'inherit', env: process.env });
  p.on('exit', (code, sig) => resolve({ name, code: code ?? 1, sig, sec: Math.round((Date.now() - t0) / 1000) }));
});

(async () => {
  const needServers = pick.some((k) => SUITES[k].file);
  if (pick.some((k) => SUITES[k].electron)) {
    ensureFilm();
    if (process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) console.warn('⚠ Ekran yoxdur — Electron suitləri üçün xvfb-run istifadə et');
  }
  const servers = [];
  if (needServers) {
    try {
      servers.push(await serve(path.join(ROOT, 'src'), APP_PORT));
      servers.push(await serve(path.join(__dirname, 'fixtures/filmsite'), FILM_PORT));
      const tls = pick.some((k) => SUITES[k].electron) ? testCert() : null;
      if (tls) {
        servers.push(await serve(path.join(__dirname, 'fixtures/filmsite'), FILM_TLS_PORT, tls));
        process.env.WP_TEST_SPKI = tls.spki;
      }
    } catch (e) {
      console.error(`Port məşğuldur (${APP_PORT}/${FILM_PORT}/${FILM_TLS_PORT}): ${e.message}`);
      process.exit(2);
    }
  }
  const results = [];
  for (const k of pick) results.push(await runOne(k));
  for (const s of servers) s.close();
  console.log('\n══════ Nəticə');
  for (const r of results) console.log(`${r.code === 0 ? '✓' : '✗'} ${r.name.padEnd(10)} ${r.sec}s${r.code ? `  (çıxış ${r.code}${r.sig ? ' ' + r.sig : ''})` : ''}`);
  process.exit(results.some((r) => r.code !== 0) ? 1 : 0);
})();
