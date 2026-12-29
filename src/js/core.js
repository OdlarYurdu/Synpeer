// Synpeer — renderer (Electron və brauzerdə eyni kod işləyir)
//
// Renderer bir neçə fayla bölünüb (src/js/*.js). Hamısı index.html-də adi <script> kimi
// ARDICILLIQLA yüklənir və ümumi qlobal sahəni paylaşır (S, el, M və funksiyalar).
// Qayda: faylın yüklənmə anında işləyən kodu yalnız ÖZÜNDƏN ƏVVƏLKİ fayllardakı adlara
// müraciət edə bilər; düymə/hadisə handler-ləri isə istənilən fayldakı funksiyanı çağıra bilər.
// Bu qayda tests/unit/load-order.test.js ilə yoxlanılır.
//
// Otaq modeli (PeerJS):
//   otaq kodu "ab3k-9xmp-q7rt" → host ID "wparty-v1-ab3k-9xmp-q7rt"
//   İlk gələn bu ID-ni qeydiyyatdan keçirir (host). İkinci gələn "unavailable-id" alır və
//   təsadüfi ID ilə qonaq kimi hosta qoşulur. Host çıxarsa, qonaq özü host olur.
//
// Təhlükəsizlik:
//   Qonaq "hello" göndərir → host təsdiqləyir (və ya əvvəlki sessiyadan qalan token avtomatik
//   tanınır) → "welcome" + token. Təsdiqə qədər heç bir media zəngi qəbul edilmir.
//   Token özü yox, bağlantıya bağlı sübutu göndərilir; zənglər yalnız çatla eyni sertifikatla qəbul olunur (lib/trust-lib.js).
//
// Bağlantılar:
//   DataConnection     → hello/welcome, çat, reaksiya, kamera/mikrofon vəziyyəti, ekran siqnalları, ping
//   MediaCall "cam"    → kamera + mikrofon (iki tərəfli, həmişə qonaq başladır)
//   MediaCall "screen" → ekran + sistem səsi (bir tərəfli, paylaşandan izləyənə)
'use strict';

const ID_PREFIX = 'wparty-v1-';
const ROOM_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MIN_ROOM_CHARS = 8;
const REACTIONS = ['😂', '❤️', '😮', '😢', '👏', '🔥', '🍿', '😱'];
const MAX_CHAT_ITEMS = 300;
const PEER_OPEN_TIMEOUT = 10000; // signaling serverə bu müddətdə qoşula bilməsə — yenidən
const isDesktop = typeof window.desktop === 'object' && window.desktop !== null;
const canShare = !!navigator.mediaDevices?.getDisplayMedia;
const hasFilm = isDesktop && typeof window.desktop.film === 'object';

// ---------- Diaqnostika jurnalı ----------
// Son hadisələr yaddaşda saxlanılır (Electron-da main prosesin jurnalına da gedir). Heç yerə göndərilmir —
// yalnız istifadəçi "Diaqnostikanı kopyala" basanda mətn kimi verilir. Çat mesajları və tokenlər yazılmır.
const DIAG = [];
// Bu işə salınmada görünən bütün adlar (əvvəlki partnyorlar da) — jurnala yazılmazdan əvvəl silinir ki,
// sonrakı partnyora göndərilən hesabata və sessiya faylına düşməsin
const seenNames = new Set();
function noNames(text) {
  try { for (const n of [S.name, S.peerName]) if (n) seenNames.add(n); } catch {} // S hələ yaranmayıbsa
  return DiagLib.hideNames(text, seenNames, '[ad]');
}
function diag(...parts) {
  let text = parts.map((x) => (x instanceof Error ? `${x.name}: ${x.message}` : typeof x === 'string' ? x : (() => { try { return JSON.stringify(x); } catch { return String(x); } })()))
    .join(' ').replace(/\s+/g, ' ');
  // Otaq kodu jurnala düşməsin (PeerJS xətalarında ID-nin içindədir)
  text = text.replace(/wparty-v1-[a-z0-9-]+/g, 'wparty-v1-…');
  try { if (S.room) text = text.split(S.room).join('…'); } catch {} // S hələ yaranmayıbsa
  text = noNames(text).slice(0, 400); // kəsmə sonda: adın yarısı qalmasın
  DIAG.push(`${new Date().toISOString().slice(11, 23)} R ${text}`);
  if (DIAG.length > 300) DIAG.shift();
  try { window.desktop?.diag?.log(text); } catch {}
}
for (const k of ['warn', 'error']) {
  const orig = console[k].bind(console);
  console[k] = (...a) => { diag(`[${k}]`, ...a); orig(...a); };
}
// Strukturlu diaqnostika hadisəsi (zaman xətti üçün): main-ə gedir; brauzer versiyasında yerli saxlanılır
const DEVENTS = [];
function dEvent(type, data) {
  if (typeof data === 'string') data = noNames(data);
  const e = { t: Date.now(), src: 'R', type };
  if (data !== undefined) e.data = data;
  DEVENTS.push(e);
  if (DEVENTS.length > 3000) DEVENTS.shift();
  try { window.desktop?.diag?.event(type, data); } catch {}
}
window.addEventListener('error', (e) => dEvent('js-error', `${e.message} @${String(e.filename || '').split('/').pop()}:${e.lineno}`.slice(0, 300)));
window.addEventListener('unhandledrejection', (e) => dEvent('js-rejection', String(e.reason?.message || e.reason).slice(0, 300)));
window.addEventListener('error', (e) => diag('[xəta]', e.message, `${String(e.filename || '').split('/').pop()}:${e.lineno}`));
window.addEventListener('unhandledrejection', (e) => diag('[promise]', e.reason));

const $ = (s) => document.getElementById(s);
const el = new Proxy({}, { get: (cache, id) => cache[id] || (cache[id] = $(id)) });

const S = {
  peer: null, role: null, conn: null, connStartedAt: 0,
  camCall: null, screenOut: null, screenIn: null,
  localStream: new MediaStream(), micOn: true, camOn: true, hasMicDevice: false,
  screenStream: null, shareStartedAt: 0,
  remoteCam: null, remoteScreen: null, remoteVideoOn: false, remoteMicOn: true,
  name: '', room: '', peerName: 'Partnyor',
  admitted: false, helloSeen: false, pendingAdmit: false, denied: false,
  retryTimer: null, reconnectTimer: null, connectTimer: null, hbTimer: null,
  lastSeen: 0, retryN: 0, fullTries: 0, failMsgs: 0,
  leaving: false, unread: 0, inRoom: false, retryAt: 0, statusBase: '',
  peerFp: '', // partnyorun bağlantısının barmaq izi: zənglər yalnız onunla qəbul olunur (calls.js)
  sigTitle: '', // siqnal yollarının vəziyyəti (status düyməsinin izahı)
  pinCam: false, peerPinned: false, // kamera ↔ film yer dəyişməsi (mən / partnyor)
  filmShare: false, filmKeys: false, film: { open: false }, // Kino brauzeri
};

// =====================================================================
// Kiçik köməkçilər
// =====================================================================
const SYNTH = new WeakSet(); // süni (səssiz/qara) track-lər
let AC = null;
function audioCtx() {
  if (!AC) AC = new (window.AudioContext || window.webkitAudioContext)();
  if (AC.state === 'suspended') AC.resume().catch(() => {});
  return AC;
}
const store = {
  get: (k, d = null) => { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
};
function setIcon(btn, name) {
  const u = btn.querySelector('use'), href = `#i-${name}`;
  if (u && u.getAttribute('href') !== href) u.setAttribute('href', href);
}
function randomHex(bytes) {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, '0')).join('');
}
function randomCode() {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789'; // qarışıq simvollar yoxdur (0/o, 1/l/i)
  const out = [];
  while (out.length < 12) {
    for (const b of crypto.getRandomValues(new Uint8Array(16))) {
      if (b < 248 && out.length < 12) out.push(alphabet[b % 31]); // modul meyli olmasın
    }
  }
  return `${out.slice(0, 4).join('')}-${out.slice(4, 8).join('')}-${out.slice(8).join('')}`;
}
function normRoom(v) {
  return v.trim().toLowerCase().replace(/[\s_]+/g, '-').replace(/[^a-z0-9-]/g, '')
    .replace(/-+/g, '-').replace(/^-|-$/g, '');
}
const cleanName = (n) => (typeof n === 'string' ? n : '').replace(/\s+/g, ' ').trim().slice(0, 32) || 'Partnyor';
const initial = (n) => (n || '?').trim().charAt(0).toUpperCase() || '?';
const tokenKey = () => `wp-token:${S.room}`;
const getToken = () => { const t = store.get(tokenKey()); return /^[a-f0-9]{32}$/.test(t || '') ? t : null; };
const setToken = (t, safe = false) => { store.set(tokenKey(), t); store.set(`${tokenKey()}:safe`, safe ? '1' : '0'); };
// Hər iki tərəf açarı yalnız sübut kimi göndərə bilir: belə açar heç vaxt çılpaq göndərilmir və çılpaq qəbul edilmir
const tokenSafe = () => store.get(`${tokenKey()}:safe`) === '1';
