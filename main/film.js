// Synpeer — Kino brauzeri: ayrıca (gizli) pəncərə, sessiya, ölçü, gizlətmə və klik/klaviatura ötürülməsi
'use strict';
const { app, BrowserWindow, session, screen } = require('electron');
const adblock = require('./adblock');
const diag = require('./diag');
const media = require('./media');
const perfmon = require('./perfmon');
const { FILM_GUARD, FILM_SYNC, ICON } = require('./paths');
const { S, filmAlive, winAlive, toWin } = require('./state');

const FILM_PARTITION = 'persist:film'; // ayrıca sessiya (cookie-lər tətbiqdən ayrı saxlanılır)
// Kino pəncərəsinin səhifə ölçüsü (DIP). Həmişə 16:9 və ekrana sığan olmalıdır: yüksək miqyasda
// (məs. 3840×2400 @250% = 1536×960 DIP) Windows 1600 enli pəncərəni sıxır, 16:9 pozulur və
// saytın "tam ekran"ında kliklər sürüşürdü.
const FILM_TARGET = { 900: { width: 1600, height: 900 }, 1080: { width: 1920, height: 1080 } };
let filmQ = 900;
function filmDisplay() {
  // Kənarda (−32000) duran pəncərənin miqyasını Windows ən yaxın monitordan götürür — ona görə film pəncərəsinin öz yeri
  // soruşulur, tətbiq pəncərəsininki yox (iki monitorda miqyas fərqli ola bilər)
  const w = filmAlive() ? S.film : winAlive() ? S.win : null;
  try { return w ? screen.getDisplayMatching(w.getBounds()) : screen.getPrimaryDisplay(); } catch { return null; }
}
// Gizli (kənardakı) Kino hədəf ölçüdə REAL pikselə çəkilir: Windows miqyası 150% olanda 1600 DIP = 2400 piksel idi —
// GPU hər kadrı artıq böyük çəkib sonra kiçildirdi. İndi pəncərə miqyas qədər kiçik, səhifə zoom-u da o qədər azdır:
// sayt yenə 1920 (1600) enində düzülür. Pəncərə ayrıca göstəriləndə isə adi ölçü və adi zoom qayıdır.
function filmZoom() {
  const f = filmDisplay()?.scaleFactor;
  return (filmParked || !filmAlive()) && f > 1 ? 1 / Math.min(4, f) : 1;
}
function filmFitSize() {
  const t = FILM_TARGET[filmQ], z = filmZoom();
  const wa = filmDisplay()?.workArea || { width: t.width, height: t.height + 80 };
  const maxW = Math.min(t.width * z, wa.width - 16, Math.floor(((wa.height - 48) * 16) / 9));
  const width = Math.max(z < 1 ? 480 : 640, Math.floor(maxW / 16) * 16);
  return { width, height: (width / 16) * 9 };
}
// Tutulan sayt "tam ekran"a keçəndə Chromium səhifəni tutmanın istədiyi ölçüyə (1920×1080 DIP, ekrana sığan qədər) açır:
// 200% miqyasda bu, 3840×2160 real pikseldir (250%-də 4800×2700) — videokart 4–6 dəfə artıq çəkir və video donur.
// Ölçünü BİRİNCİ tutma təyin etdiyi üçün pəncərə əvvəlcə bu ölçüdə kiçik "tutucu" açır (bax: share.js filmHoldStart). null — miqyas yoxdur, lazım deyil.
// Bu ölçü paylaşım bitənə qədər dəyişmir, Kino isə başqa monitora keçə bilər: ona görə ən kiçik miqyas götürülür (250% + 100%
// monitorlarda tutucu açılmır, yoxsa 100%-lik monitorda tam ekran 640×360 çəkilərdi).
const minScale = () => { try { return Math.min(...screen.getAllDisplays().map((d) => d.scaleFactor)); } catch { return 1; } };
function holdSize(q = filmQ, scale = minScale()) {
  if (!(scale > 1 && scale < Infinity)) return null;
  const width = Math.floor(FILM_TARGET[q].width / Math.min(4, scale) / 16) * 16;
  return { width, height: (width / 16) * 9 };
}
// Tutucunun icazəsini Chromium tutulan səhifənin (Kino-nun) sessiyasından soruşur. Saytlara orada yalnız tam ekran icazəlidir;
// tutucuya isə birdəfəlik, qısa müddətli icazə verilir və yalnız sorğu tətbiqin öz pəncərəsindən gələndə (saytın sorğusunda
// securityOrigin saytın öz ünvanıdır, file:// ola bilməz).
const HOLD_TTL_MS = 10000;
let holdAsked = 0;
function hold(requester) {
  const size = filmAlive() && !S.filmView && holdSize();
  if (!size) return null;
  const id = S.film.webContents.getMediaSourceId(requester);
  holdAsked = Date.now();
  return { id, ...size };
}
function takeHold(wc, permission, d) {
  if (permission !== 'display-capture' || !holdAsked || !filmAlive() || wc !== S.film.webContents) return false;
  if (d?.securityOrigin !== 'file:///' || d.mediaTypes?.join() !== 'video') return false;
  const fresh = Date.now() - holdAsked < HOLD_TTL_MS;
  holdAsked = 0;
  return fresh;
}
function fitFilm() {
  if (!filmAlive() || S.filmView) return;
  const { width, height } = filmFitSize();
  const [cw, ch] = S.film.getContentSize();
  if (cw !== width || ch !== height) S.film.setContentSize(width, height);
  applyZoom();
}
// Zoom Chromium-da sayta (origin) bağlıdır — hər yeni səhifədə yenidən qoyulur
function applyZoom() {
  if (!filmAlive()) return;
  const wc = S.film.webContents;
  // Birbaşa görünüşdə adi ölçü: zoom sayta bağlıdır, gizli Kino-dan qalan kiçik zoom burada da tətbiq olunardı
  if (S.filmView) { if (Math.abs((wc.getZoomFactor() || 1) - 1) > 0.005) wc.setZoomFactor(1); return; }
  let z = filmZoom();
  // Sayt öz "tam ekran"ındadırsa Chromium səhifəni ekran ölçüsünə açır (pəncərədən böyük): zoom faktiki enə görə
  // seçilir ki, sayt yenə 1600/1920 enində düzülsün, düymələri kiçilməsin. Ayrıca pəncərədə də: tutucu səhifəni kiçik açır
  // (holdSize), zoom 1 qalsa düymələr həddən böyük olardı.
  if (filmFS && filmVP && filmDisplay()?.scaleFactor > 1) z = Math.min(1, Math.max(0.25, filmVP.w / FILM_TARGET[filmQ].width));
  else if (z < 1 && filmVP) z = Math.min(1, Math.max(z, filmVP.w / FILM_TARGET[filmQ].width));
  if (Math.abs((wc.getZoomFactor() || 1) - z) > 0.005) wc.setZoomFactor(z);
}

// Birgə izləmədə pleyerin tam ekran düyməsi / F / iki klik (film-sync.js xəbər verir): tətbiqin öz tam ekranı açılır və ya
// bağlanır. Tam ekran istifadəçi hərəkəti tələb edir: o, saytda olub, tətbiqin səhifəsində yox — ona görə main icra edir
let viewFsAt = 0;
function viewFullscreen() {
  if (!winAlive() || !filmAlive() || !S.filmView || Date.now() - viewFsAt < 700) return;
  viewFsAt = Date.now();
  S.win.webContents.executeJavaScript('toggleFullscreen()', true).catch(() => {});
}

function setupFilmSession() {
  const fs = session.fromPartition(FILM_PARTITION);
  // "Electron" yazısı olan user-agent bəzi saytlarda bloklanır — orada adi Chrome kimi görünürük.
  // YouTube istisnadır (bax: youtubeUA)
  chromeUA = app.userAgentFallback.replace(/ (?:Electron|Synpeer)\/\S+/gi, '');
  youtubeUA = app.userAgentFallback.replace(/ Synpeer\/\S+/gi, '');
  fs.setUserAgent(chromeUA);
  // Səhifənin adı keçid başlayanda dəyişir, amma ilk (sənəd) sorğu hələ əvvəlki saytın adını daşıyır; YouTube-un
  // service worker-i isə sessiyanın ümumi adını. Sorğu başlığı həmişə səhifənin gördüyü adla eyni olmalıdır.
  fs.webRequest.onBeforeSendHeaders((d, cb) => {
    const login = isLoginUrl(d.url);
    const main = d.resourceType === 'mainFrame';
    if (!login && !main && !(isYouTube(d.url) && filmAlive() && S.film.webContents.getUserAgent() === youtubeUA)) return cb({});
    const h = { ...d.requestHeaders, 'User-Agent': uaFor(d.url) };
    // Firefox Chromium-a məxsus "client hints" başlıqlarını göndərmir
    if (login) for (const k of Object.keys(h)) if (/^sec-ch-ua/i.test(k)) delete h[k];
    cb({ requestHeaders: h });
  });
  // Saytlara kamera/mikrofon/bildiriş/yer və s. verilmir — yalnız Kino pəncərəsində tam ekran
  // Birbaşa görünüşdə saytın "tam ekran"ı kameraları və düymələri örtərdi — orada pleyer onsuz da bütün sahəni tutur
  // (saytın tam ekran istəyini film-sync.js bura çatmamış tutur: rədd edilmiş istək Chromium-da açıq qalır və ondan sonra
  // nə sayt, nə də tətbiq tam ekrana keçə bilir)
  fs.setPermissionRequestHandler((wc, permission, cb, d) => cb((permission === 'fullscreen' && !S.filmView) || takeHold(wc, permission, d)));
  fs.setPermissionCheckHandler((_wc, permission) => permission === 'fullscreen');
  fs.registerPreloadScript({ type: 'frame', filePath: FILM_SYNC }); // əmr gəlməyincə heç nə etmir
  fs.setDisplayMediaRequestHandler((_req, cb) => cb({}));
  fs.on('will-download', (ev) => ev.preventDefault()); // fayl yükləmələri bloklanır
  // Reklam bloklayıcı (uBlock Origin filtrləri) — siyahılar arxa fonda yüklənir
  let pending = null;
  const changed = () => { if (!pending) pending = setTimeout(() => { pending = null; sendFilmState(); }, 300); };
  adblock.init(fs, changed).catch((e) => console.warn('adblock:', e));
  // Ekran miqyası/monitor dəyişəndə Kino yenə 16:9 və ekrana sığan qalsın
  screen.on('display-metrics-changed', () => { if (filmAlive() && (filmParked || !S.film.isVisible())) fitFilm(); });
}

function filmState() {
  if (!filmAlive()) return { open: false, adblock: adblock.state() };
  const wc = S.film.webContents;
  return {
    open: true,
    url: wc.getURL(),
    title: wc.getTitle(),
    back: wc.navigationHistory.canGoBack(),
    forward: wc.navigationHistory.canGoForward(),
    loading: wc.isLoading(),
    visible: !S.filmView && S.film.isVisible() && !filmParked,
    view: S.filmView,
    adblock: adblock.state(),
  };
}
function sendFilmState() {
  toWin('film-state', filmState());
}

// "Ayrıca pəncərə" bir dəfə göstəriləndən sonra hide() edilsə, başqa sayta keçəndə Chromium yeni
// səhifəni çəkmir (paylaşım donur). Ona görə gizlətmək = ekranın kənarına çıxarmaq (görünən qalır).
let filmParked = false;
let filmBounds = null;
function parkFilm() {
  if (!filmAlive() || S.filmView || !S.film.isVisible() || filmParked) return;
  filmBounds = S.film.getBounds();
  S.film.setFocusable(false);
  S.film.setSkipTaskbar(true);
  S.film.setPosition(-32000, -32000);
  filmParked = true;
  fitFilm();
  refreshViewport();
  sendFilmState();
}
function showFilm() {
  if (!filmAlive() || S.filmView) return;
  const film = S.film;
  if (filmParked) {
    film.setFocusable(true);
    film.setSkipTaskbar(false);
    filmParked = false;
    if (filmBounds) { film.setBounds(filmBounds); applyZoom(); } // istifadəçinin seçdiyi ölçü və yer
    else { film.setPosition(...winCenter()); fitFilm(); centerOnWin(film); } // ilk dəfə: əvvəl düz monitora, sonra ölçü, sonra ortaya
    refreshViewport();
  } else if (!film.isVisible() && winAlive()) {
    // ilk dəfə: əsas pəncərənin ortasında
    const b = S.win.getBounds(), f = film.getBounds();
    film.setPosition(Math.round(b.x + (b.width - f.width) / 2), Math.round(b.y + (b.height - f.height) / 2));
  }
  film.show();
  film.focus();
  sendFilmState();
}

function winCenter() {
  if (!winAlive()) return [0, 0];
  const b = S.win.getBounds();
  return [Math.round(b.x + b.width / 4), Math.round(b.y + b.height / 4)];
}
function centerOnWin(film) {
  if (!winAlive()) { film.center(); return; }
  const b = S.win.getBounds(), f = film.getBounds();
  film.setPosition(Math.round(b.x + (b.width - f.width) / 2), Math.round(b.y + (b.height - f.height) / 2));
}

// ---- Google girişi ----
// Google daxili brauzerlərdə (Electron) girişi "brauzer təhlükəsiz deyil" deyə bloklayır. Yalnız giriş
// səhifəsində (accounts.google.com) Kino özünü Firefox kimi təqdim edir; digər saytlar adi Chrome-u görür.
const GOOGLE_LOGIN_HOST = 'accounts.google.com';
// Firefox hər 4 həftədən bir yeni versiya çıxarır — köhnə görünməmək üçün versiya tarixdən hesablanır (128 = iyul 2024)
const firefoxUA = () => {
  const v = 128 + Math.max(0, Math.floor((Date.now() - Date.UTC(2024, 6, 9)) / (28 * 864e5)));
  const os = process.platform === 'win32' ? 'Windows NT 10.0; Win64; x64' : process.platform === 'darwin' ? 'Macintosh; Intel Mac OS X 10.15' : 'X11; Linux x86_64';
  return `Mozilla/5.0 (${os}; rv:${v}.0) Gecko/20100101 Firefox/${v}.0`;
};
let chromeUA = '';
// YouTube "Electron" sözü silinmiş adı brauzerin qalan əlamətləri ilə uyğunsuz sayıb sessiyanı təsdiqləməyə bilər —
// onda video təxminən 60-cı saniyədə dayanır (FreeTube PR #10192). Ona görə YouTube-da yalnız öz adımız silinir.
let youtubeUA = '';
const isYouTube = (u) => { try { return /(^|\.)youtube\.com$/.test(new URL(u).hostname); } catch { return false; } };
const isLoginUrl = (u) => { try { return new URL(u).hostname === GOOGLE_LOGIN_HOST; } catch { return false; } };
const uaFor = (url) => (isLoginUrl(url) ? firefoxUA() : isYouTube(url) ? youtubeUA : chromeUA);
function siteUserAgent(wc, url) {
  const want = uaFor(url);
  if (want && wc.getUserAgent() !== want) wc.setUserAgent(want);
}

// Saytların açıldığı hər görünüşün (gizli pəncərə və ya <webview>) ortaq ayarları
const sitePrefs = () => ({
  partition: FILM_PARTITION,
  preload: FILM_GUARD,
  contextIsolation: true,
  sandbox: true,
  nodeIntegration: false,
  nodeIntegrationInSubFrames: true, // guard iframe-lərdə də işləsin (film pleyerləri çox vaxt iframe-dədir)
  webSecurity: true,
  backgroundThrottling: false, // pəncərə gizli/arxada olsa da dayanmır
  autoplayPolicy: 'no-user-gesture-required',
  disableHtmlFullscreenWindowResize: true, // pleyerin "tam ekran"ı pəncərəni böyütmür, videonu çərçivəyə doldurur
  spellcheck: false,
  devTools: !app.isPackaged,
});

let vpTimer = null;
function ensureFilm() {
  if (filmAlive()) return S.film;
  filmParked = false;
  filmBounds = null;
  const film = new BrowserWindow({
    ...filmFitSize(),
    useContentSize: true,
    show: false, // gizli işləyir: səhnədə görünür, kliklər oradan ötürülür
    title: 'Synpeer — Kino',
    backgroundColor: '#000000',
    autoHideMenuBar: true,
    icon: ICON,
    webPreferences: {
      ...sitePrefs(),
      paintWhenInitiallyHidden: true,
      zoomFactor: filmZoom(),
    },
  });
  S.film = film;
  S.filmView = false;
  film.setMenuBarVisibility(false);
  perfmon.attachWindow(film, 'kino');
  diag.event('K', 'kino-open');
  // İstifadəçi ayrıca pəncərəni kiçiltsə — kiçiltmə yerinə kənara çıxar (paylaşım donmasın)
  film.on('minimize', () => { if (!filmAlive()) return; film.restore(); parkFilm(); });
  film.on('show', sendFilmState);
  film.on('hide', sendFilmState);
  // Pəncərəni bağlamaq = Kino-nu bağlamaq (paylaşım da dayanır)
  film.on('closed', () => { if (S.film === film) filmGone(); });
  film.on('resize', refreshViewport);
  wireSite(film.webContents);
  // Pəncərə əvvəldən həqiqətən "görünür", sadəcə ekranın kənarındadır. Beləcə sayt (YouTube) üçün
  // document.hidden/visibilityState-i saxtalaşdırmağa ehtiyac qalmır — YouTube belə dəyişiklikləri
  // robot əlaməti kimi görüb videonu ilk dəqiqədə dayandıra bilir.
  film.setSkipTaskbar(true);
  film.setFocusable(false);
  film.setPosition(-32000, -32000);
  film.showInactive();
  filmParked = true;
  fitFilm(); // miqyas indi dəqiq məlumdur
  return film;
}
function filmGone() {
  S.film = null;
  S.filmView = false;
  diag.event('K', 'kino-closed');
  clearInterval(vpTimer);
  vpTimer = null;
  media.stopMediaPoll();
  sendFilmState();
}

// Birgə izləmə: tətbiq pəncərəsindəki <webview> Kino-nun yerini tutur (pəncərə əməlləri yoxdur, qalan hər şey eynidir)
function adopt(wc) {
  if (filmAlive()) nav('close');
  filmParked = false;
  S.film = {
    webContents: wc,
    isDestroyed: () => wc.isDestroyed(),
    isVisible: () => true,
    getBounds: () => S.win.getBounds(),
    getContentSize: () => (filmVP ? [Math.round(filmVP.w), Math.round(filmVP.h)] : S.win.getContentSize()),
    destroy: () => { toWin('watch-closed'); if (!wc.isDestroyed()) wc.close(); },
  };
  S.filmView = true;
  diag.event('K', 'watch-view');
  wc.once('destroyed', () => { if (S.film?.webContents === wc) filmGone(); });
  wc.on('dom-ready', () => { if (isYouTube(wc.getURL())) wc.insertCSS(YT_FILL).catch(() => {}); });
  wireSite(wc);
}
// YouTube pleyeri bütün sahəni tutur; saytın başqa səhifələrinə toxunulmur
const YT_FILL = `ytd-watch-flexy:not([hidden]) #movie_player { position: fixed !important; inset: 0 !important; width: 100vw !important;
  height: 100vh !important; z-index: 2147483000 !important; background: #000 !important; }
  html:has(ytd-watch-flexy:not([hidden]) #movie_player) { overflow: hidden !important; }`;

// Saytın özünə aid hər şey: ad (user-agent), reklam sayğacı, ölçü, jurnal, pleyer yoxlaması
function wireSite(wc) {
  // Səhifə yüklənərkən icra olunan skriptlər (reklam bloklayıcı, ölçü yoxlaması) 'did-stop-loading'-i gözləyir —
  // ağır saytda (YouTube) 10-dan çox ola bilər, bu sızma deyil
  wc.setMaxListeners(50);
  for (const ev of ['did-navigate', 'did-navigate-in-page', 'page-title-updated', 'did-start-loading', 'did-stop-loading']) {
    wc.on(ev, sendFilmState);
  }
  // Yeni səhifə — bloklanan sayğac sıfırdan. 'did-navigate' yox: o, main-ə gec çatır və səhifənin
  // ilk (artıq bloklanmış) sorğularından SONRA sayğacı sıfırlayırdı (sürətli maşında 🛡️ 0 göstərirdi).
  wc.on('did-start-navigation', (e) => { if (e.isMainFrame && !e.isSameDocument) adblock.resetCount(); });
  wc.on('did-navigate', media.onNavigated);
  wc.on('did-navigate', () => { filmFS = false; });
  wc.on('enter-html-full-screen', () => { filmFS = true; });
  wc.on('leave-html-full-screen', () => { filmFS = false; });
  for (const ev of ['did-navigate', 'dom-ready']) wc.on(ev, applyZoom);
  // Saytın "tam ekran"ı səhifənin ölçüsünü dəyişə bilər — kliklər üçün real ölçünü yenilə
  for (const ev of ['did-finish-load', 'enter-html-full-screen', 'leave-html-full-screen']) {
    wc.on(ev, () => { refreshViewport(); setTimeout(refreshViewport, 300); setTimeout(refreshViewport, 1000); });
  }
  // Diaqnostika: yalnız domen yazılır
  wc.on('did-navigate', (_e, url) => diag.log('K', 'səhifə:', diag.hostOf(url)));
  wc.on('did-fail-load', (_e, code, desc, url, isMain) => {
    if (!isMain || code === -3) return; // -3: keçid ləğv edilib
    diag.log('K', 'yüklənmədi:', code, desc, diag.hostOf(url));
    toWin('film-heal', { phase: 'load-fail', code, host: diag.hostOf(url) });
  });
  wc.on('render-process-gone', (_e, d) => {
    diag.log('K', 'səhifə prosesi düşdü:', d?.reason, d?.exitCode);
    if (d?.reason === 'clean-exit' || S.quitting) return;
    // Hadisənin içindən yenidən yükləmək Electron-u çökdürə bilər
    setImmediate(() => { if (filmAlive() && S.film.webContents === wc) media.healRecover('crash'); });
  });
  wc.on('unresponsive', () => diag.log('K', 'səhifə cavab vermir'));
  wc.on('responsive', () => diag.log('K', 'səhifə yenə cavab verir'));
  wc.on('enter-html-full-screen', () => diag.log('K', 'tam ekran', S.film?.getContentSize()));
  wc.on('leave-html-full-screen', () => diag.log('K', 'tam ekrandan çıxdı'));
  let started = 0; // başlamış keçidlərin sayı
  wc.on('did-start-navigation', (e) => { if (e.isMainFrame && !e.isSameDocument) { started++; siteUserAgent(wc, e.url); } });
  // Server yönləndirməsi (məs. youtube.com → accounts.google.com) yeni keçid sayılmır, keçidin ortasında adı dəyişmək
  // isə Electron-u çökdürür. Ad fərqlidirsə, yönləndirmə dayandırılır və hədəf adi keçid kimi açılır.
  let hops = [];
  wc.on('will-redirect', (e) => {
    if (!e.isMainFrame || e.defaultPrevented || wc.getUserAgent() === uaFor(e.url)) return;
    e.preventDefault();
    // Chromium-un öz yönləndirmə həddi hər yeni keçiddə sıfırlanır — sonsuz dövrü burada kəsirik
    hops = hops.filter((x) => Date.now() - x < 30000);
    if (hops.length >= 10) { diag.log('K', 'yönləndirmə dövrü kəsildi:', diag.hostOf(e.url)); return; }
    hops.push(Date.now());
    const { url } = e;
    const n = started; // bu arada istifadəçi başqa ünvan açıbsa, köhnə yönləndirmə onu əvəz etməsin
    setImmediate(() => { if (n === started && filmAlive() && S.film.webContents === wc) wc.loadURL(url).catch(() => {}); });
  });
  filmVP = null;
  filmFS = false;
  clearInterval(vpTimer);
  vpTimer = setInterval(refreshViewport, 5000);
  media.startMediaPoll();
}

// Səhifənin real ölçüsü (DIP). Pəncərə ölçüsü ilə həmişə eyni deyil: tutulan tab "tam ekran"a keçəndə
// Chromium səhifəni tutma nisbətinə görə yenidən ölçür. Təcrid olunmuş dünyada oxunur (sayt saxtalaşdıra bilmir).
let filmVP = null;
let filmFS = false; // sayt öz "tam ekran"ındadır
async function refreshViewport() {
  if (!filmAlive()) return;
  try {
    const wc = S.film.webContents;
    const r = await wc.executeJavaScriptInIsolatedWorld(1013, [{ code: '[innerWidth, innerHeight]' }]);
    const z = wc.getZoomFactor() || 1;
    const w = Number(r?.[0]) * z, h = Number(r?.[1]) * z;
    filmVP = w >= 100 && h >= 100 && w <= 10000 && h <= 10000 ? { w, h } : null;
    applyZoom();
  } catch { filmVP = null; }
}

// Səhnədəki kliklər/yazılar gizli Kino pəncərəsinə ötürülür. Hər sahə yoxlanılır: yalnız məlum
// hadisə növləri, 0..1 aralığında koordinatlar, məhdud düymə/modifikator/klaviş adları.
const KEY_RE = /^[\x20-\x7e\u00a0-\uffff]{1,24}$/;
const MODS = new Set(['shift', 'control', 'ctrl', 'alt', 'meta', 'cmd', 'command', 'leftbuttondown', 'rightbuttondown', 'middlebuttondown']);
function toInputEvent(ev, w, h) {
  if (!ev || typeof ev !== 'object') return null;
  const mods = Array.isArray(ev.modifiers) ? ev.modifiers.filter((m) => MODS.has(m)).slice(0, 6) : [];
  const pos = () => {
    const x = Number(ev.x), y = Number(ev.y);
    if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) return null;
    return { x: Math.round(x * w), y: Math.round(y * h) };
  };
  switch (ev.type) {
    case 'mouseDown': case 'mouseUp': case 'mouseMove': case 'mouseEnter': case 'mouseLeave': {
      const p = pos();
      if (!p) return null;
      const button = ['left', 'right', 'middle'].includes(ev.button) ? ev.button : 'left';
      const clickCount = Math.min(3, Math.max(1, Number(ev.clickCount) || 1));
      return { type: ev.type, ...p, button, clickCount, modifiers: mods };
    }
    case 'mouseWheel': {
      const p = pos();
      if (!p) return null;
      const clamp = (v) => Math.max(-2000, Math.min(2000, Number(v) || 0));
      return { type: 'mouseWheel', ...p, deltaX: clamp(ev.deltaX), deltaY: clamp(ev.deltaY), canScroll: true, modifiers: mods };
    }
    case 'keyDown': case 'keyUp': case 'char':
      if (typeof ev.keyCode !== 'string' || !KEY_RE.test(ev.keyCode)) return null;
      return { type: ev.type, keyCode: ev.keyCode, modifiers: mods };
    default:
      return null;
  }
}
function forwardInput(ev) {
  if (!filmAlive() || S.filmView) return;
  const [w, h] = filmVP ? [filmVP.w, filmVP.h] : S.film.getContentSize();
  const out = toInputEvent(ev, w, h);
  if (out) S.film.webContents.sendInputEvent(out);
}

// ---- Pəncərədən gələn əmrlər (IPC yoxlamasından sonra) ----
async function open(url, hd) {
  if (S.filmView && typeof hd === 'boolean') nav('close'); // paylaşım üçün Kino ayrıca pəncərədə açılmalıdır
  if (typeof hd === 'boolean') { filmQ = hd ? 1080 : 900; if (!filmAlive() || !S.film.isVisible() || filmParked) fitFilm(); }
  const view = S.filmView && S.film;
  const page = S.page;
  await adblock.whenReady(5000); // ilk açılışda filtrlər hələ yüklənirsə, qısa gözlə
  if (view && S.film !== view) return; // gözləyərkən görünüş bağlanıb: gizli pəncərə açılmasın
  if (page !== S.page || !winAlive()) return; // gözləyərkən tətbiq səhifəsi yenilənib: Kino-nu idarə edən yoxdur
  S.filmFrom = url;
  ensureFilm().webContents.loadURL(url).catch(() => {}); // yükləmə xətası (məs. offline) — state ilə görünür
  sendFilmState();
}
function nav(action) {
  if (!filmAlive()) return false;
  const wc = S.film.webContents;
  if (action === 'back' && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
  else if (action === 'forward' && wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
  else if (action === 'reload') media.smartReload();
  else if (action === 'stop') wc.stop();
  else if (action === 'show') showFilm();
  else if (action === 'hide') parkFilm();
  else if (action === 'close') S.film.destroy();
  return true;
}
function setAdblock(on) {
  adblock.setEnabled(on);
  // Dəyişiklik dərhal görünsün (keşdəki reklam faylları da), film isə qaldığı yerdən davam etsin
  if (filmAlive()) media.smartReload({ ignoreCache: true });
  return adblock.state();
}
function diagInfo() {
  if (!filmAlive()) return null;
  const scale = filmDisplay()?.scaleFactor;
  const drawn = filmVP && scale ? [Math.round(filmVP.w * scale), Math.round(filmVP.h * scale)] : null; // real çəkilən piksel
  return { size: S.film.getContentSize(), viewport: filmVP, drawn, fullscreen: filmFS, zoom: S.film.webContents.getZoomFactor(), scale, q: filmQ, view: S.filmView, host: diag.hostOf(S.film.webContents.getURL()), parked: filmParked };
}

module.exports = { FILM_PARTITION, sitePrefs, adopt, hold, takeHold, holdSize, firefoxUA, isLoginUrl, setupFilmSession, filmState, open, nav, viewFullscreen, setAdblock, forwardInput, toInputEvent, diagInfo };
