// Synpeer — Birgə izləmə: görüntü göndərilmir, hər kompüter videonu özü açır; otaq sahibinin vaxt xətti ikisini
// eyni anda eyni kadrda saxlayır (hesablamalar: lib/sync-lib.js, pleyerin yanındakı hissə: film-sync.js)
'use strict';

const canSync = !!window.desktop?.watch;
const SYNC_VER = 1;
const SYNC_MIN_SEC = 90; // bundan qısa video film deyil (reklam çarxı) — vaxt xətti onunla başlamır
const Y = {
  on: false, // <webview> açıqdır
  T: null, // vaxt xətti; `at` otaq sahibinin saatı ilədir
  page: '', user: false, // <webview>-dakı ünvan; onu istifadəçi özü seçib
  match: false, // açıq səhifə T.url-ə uyğundur
  film: null, // tapılmış pleyer (main-in yoxlaması): { d }
  key: null, // pleyer çərçivəsi
  mine: null, theirs: null, // tərəflərin vəziyyəti
  peerOk: false, peerOut: false, peerRtt: null, // partnyorun proqramı bunu bacarır / partnyor indi mənimlə birgə izləmir
  pageClock: SyncLib.clock(), hostClock: SyncLib.clock(8 * 30),
  ref: SyncLib.referee(), ask: null, trusted: new Set(), openedAt: 0,
  left: false, refused: '', // özüm çıxmışam / çıxanda və ya "Yox" deyəndə açıq olan video: onun əmrləri məni geri çağırmır
  sent: null, sentAt: 0, // otaq sahibinə təklif etdiyim, cavabı gözlənilən video: { url, d, pos }
  want: null, // qonaq: göndərdiyim son sarıma { pos, at } — cavab yolda ikən basılan növbəti "+10" onun üstünə gəlir
  beat: 0, // dövri yoxlamanın son anı (kompüter yuxuya gedib-gəlməsi bundan bilinir)
  src: null, srcAt: 0, byUser: false, // pleyerin mənbəyi / nə vaxt dəyişib / səhifədaxili keçidi istifadəçi edib
  // Sayt ünvanını səhifəni yeniləmədən dəyişib: yeni ünvan / dəyişəndən əvvəl bu pleyerdəki filmin uzunluğu; own — indiki uzunluq
  alias: '', moved: 0, own: 0, movedAt: 0, same: false, // same: dəyişəndən sonra da həmin film davam edir
  next: false, // sayt filmin sonunda başqa səhifəyə keçib: uzunluq eyni olsa da, bu, növbəti seriyadır
  newAt: 0, lateAt: 0, opens: [], nos: [], noUrl: '', quietUntil: 0, // "Yox" cavabları (askTooOften)
  len: 0, // filmin sonu: hər iki tərəfdə olan ən qısa nüsxə (reklamın uzunluğu yox)
  pageAt: 0, opening: 0, askUntil: 0, // səhifənin açıldığı an / açılan görünüşün nömrəsi / "Aç" bu ana qədər basılmır
  away: false, awayAt: 0, peerAway: false, // mən / partnyor filmi olmayan başqa səhifədədir
  peerSkip: false, // partnyorun versiyası 'skip' əmrini anlayır (2.1.4 — yox)
  skip: '', // gözlənilməyən tərəf ('host' | 'guest'): hazır olanda özü yenidən qoşulur
  holdAt: 0, told: -1, cutTold: '',
};
const syncOn = () => Y.on;
const syncHost = () => S.role === 'host';
const peerIn = () => S.admitted && Y.peerOk && !Y.peerOut;
// Vaxt xəttini kim idarə edir: birgə izləyəndə otaq sahibi, partnyor izləmirsə — hər kəs özününkünü (öz saatı ilə)
const syncBoss = () => syncHost() || !peerIn();
const hostNow = () => performance.now() + (syncBoss() ? 0 : Y.hostClock.get(performance.now())?.offset ?? 0);
// Yuxudan qalxan kompüterdə saat irəlidədir, film isə getməyib: xəttin yeri yuxudan əvvəlki ana görə hesablanır
const SLEEP_MS = 10000;
const lineNow = () => { const gap = Y.beat ? performance.now() - Y.beat : 0; return hostNow() - (gap > SLEEP_MS ? gap : 0); };
const isYT = (u) => /^https:\/\/www\.youtube\.com\/watch/.test(u || '');
const syncLead = () => SyncLib.lead(peerIn() ? (syncHost() ? Y.peerRtt : Y.hostClock.get(performance.now())?.rtt) : 0);

// ---------- Görünüş ----------
let syncOpens = 0;
async function syncView(url) {
  if (S.screenStream) stopShare();
  hideModal(el.picker);
  Y.film = null; Y.mine = null; Y.key = null; Y.openedAt = Y.pageAt = Date.now();
  const n = Y.opening = ++syncOpens;
  let r;
  try { r = await window.desktop.watch.open(url); } catch (e) { if (Y.opening === n) Y.opening = 0; throw e; }
  if (Y.opening !== n) return; // gözləyərkən bağlanıb və ya başqa video açılıb
  Y.opening = 0;
  if (!syncHost()) syncBurst();
  if (r === 'attach') {
    const w = document.createElement('webview');
    w.setAttribute('partition', 'persist:film');
    w.setAttribute('src', 'about:blank');
    w.setAttribute('allowpopups', ''); // popup açılmır: "yeni tab" linkləri main/security.js-ə çatsın deyə (eyni pəncərədə açır)
    el.watchView.replaceChildren(w);
  }
  Y.on = true;
  render();
}
// byPeer: mən çıxmamışam — partnyor ekranını paylaşmağa başlayıb; sonra yenidən birgə izləsə, adi qaydada qoşuluram
function syncClose(tell = true, byPeer = false) {
  if (!Y.on && !Y.T && !Y.opening) return;
  const was = Y.on || !!Y.opening;
  Y.left = !byPeer;
  // Sahib özü çıxmışdısa (film onsuz da dayanmışdı), bağlamaq imtina deyil
  if (byPeer) Y.refused = '';
  else if (!Y.peerOut) Y.refused = Y.T?.url || '';
  Y.opening = 0;
  Y.away = false;
  Y.sent = null;
  Y.on = Y.match = Y.user = false;
  Y.T = Y.mine = Y.film = Y.key = null;
  Y.page = '';
  if (was) window.desktop.film.nav('close').catch(() => {});
  el.watchView.replaceChildren();
  el.filmHint.classList.add('hidden');
  el.fbSkip.classList.add('hidden');
  if (tell) send({ type: 'sy-bye' });
  dEvent('sync-stop');
  setMedia(null);
  render();
}
// İstifadəçi "Birgə izləmə" ilə sayt açdı
async function startWatch(url) {
  if (S.admitted && !Y.peerOk) sys(`${S.peerName} tərəfdə Synpeer köhnədir və ya brauzerdir — birgə izləmə üçün onda da yeni Synpeer açılmalıdır.`, 'warn');
  if (S.remoteScreen) { sys(`Əvvəlcə ${S.peerName} paylaşımı dayandırmalıdır.`, 'warn'); return; }
  Y.T = Y.sent = null;
  Y.peerOut = Y.match = Y.left = false;
  Y.refused = '';
  Y.user = true;
  newFilm();
  dEvent('sync-start', { host: syncHost() });
  await syncView(url);
}

// Açıq görünüşdə ünvan sahəsindən keçid: saytdakı linkə klik kimidir — xətt qalır, partnyor səbəbini görür
function syncGo(url) {
  Y.user = true;
  Y.match = false;
  return syncView(url);
}

// Otaqdan çıxanda: növbəti partnyor üçün hər şey sıfırdan
function syncReset() {
  syncClose();
  Y.left = Y.peerOut = Y.peerOk = false;
  Y.refused = '';
  syncNewPeer();
}
// Otağa başqa adam buraxılıb: əvvəlki partnyora verilmiş icazələr ona keçmir
function syncNewPeer() {
  Y.trusted.clear();
  Y.nos = []; Y.noUrl = ''; Y.quietUntil = 0;
}

// ---------- Vaxt xətti ----------
// Olduğu yerdə dayandır (partnyor getdi və ya saat dəyişir)
function freeze() {
  if (Y.T) Y.T = { ...Y.T, v: Y.T.v + 1, play: false, hold: null, no: null, pos: SyncLib.posAt(Y.T, lineNow()) };
}
// Köhnəlmiş sual: cavabı artıq başqa filmə aid olardı
const dropAsk = () => { if (Y.ask) { Y.ask = null; hideModal(el.watchAsk); } };
const newFilm = () => { Y.alias = Y.skip = ''; Y.moved = Y.own = Y.len = Y.holdAt = 0; Y.next = Y.byUser = false; Y.want = null; };
// Təklifimdən əl çəkdim (başqa səhifəyə keçdim və ya ortaq filmə qayıtdım): sahibdəki sual bağlansın
function withdraw() {
  if (!Y.sent) return;
  Y.sent = null;
  send({ type: 'sy-back' });
}
// auto: sayt özü növbəti videoya keçib — birgə izləmədən çıxmış partnyor yenidən çağırılmır
function setLine(T, auto = false) {
  if (!T || T === Y.T) return;
  const fresh = T.url !== Y.T?.url;
  if (T.d !== Y.T?.d) Y.len = 0;
  Y.T = T;
  Y.newAt = 0;
  if (fresh) newFilm();
  if (syncHost()) {
    if (fresh) { if (!auto) Y.peerOut = false; dropAsk(); } // yeni video partnyora yenidən təklif olunur
    if (!Y.peerOut) send({ type: 'sy-line', T });
  }
  dEvent('sync-line', { v: T.v, play: T.play, hold: T.hold, pos: Math.round(T.pos * 10) / 10 });
  pushLine();
  syncUi();
}
// Video seçildi. auto: istifadəçi yox, sayt özü keçib (YouTube-un növbəti videosu)
function proposeVideo(url, d, pos = 0, auto = false) {
  Y.user = false;
  if (syncHost() || !S.admitted || !Y.peerOk || (auto && Y.peerOut)) { Y.match = true; setLine(SyncLib.open(Y.T, url, hostNow(), { d, pos }), auto); return; }
  Y.match = false; // xətt gələnə qədər köhnə filmin vaxtı bu videoya tətbiq olunmasın
  Y.sent = { url, d, pos };
  Y.sentAt = Date.now();
  send({ type: 'sy-open', url, d, pos });
}
// Otaq sahibi təklifi qəbul etmədi və ya əlaqə kəsildi: video tək davam edir
function soloOpen() {
  const o = Y.sent;
  Y.sent = null;
  if (!o || !Y.on || Y.page !== o.url) return;
  Y.match = true;
  setLine(SyncLib.open(null, o.url, hostNow(), o));
}
// Filmin sonu. Reklam gedəndə pleyer reklamın uzunluğunu göstərir — onda əvvəl bilinən uzunluq qalır
function learnLen() {
  const ds = [Y.mine, peerIn() ? Y.theirs : null].filter((s) => s && s.v === Y.T?.v && !s.ad && s.d > 0).map((s) => s.d);
  if (ds.length) Y.len = Math.min(...ds);
}
const filmEnd = () => (Y.T?.d > 0 && Y.len > 0 ? Math.min(Y.T.d, Y.len) : Y.T?.d || Y.len);
function syncCmd(a, v) {
  const T = Y.T;
  if (!T) return;
  const now = hostNow(), t = performance.now();
  const from = !syncBoss() && Y.want && t - Y.want.at < 1000 ? Y.want.pos : SyncLib.posAt(T, now);
  const c = a === 'toggle' ? { a: T.play ? 'pause' : 'play' }
    : a === 'seek' ? { a: 'seek', pos: Math.max(0, from + v) }
    : a === 'seekTo' ? { a: 'seek', pos: v } : { a, pos: v };
  if (filmEnd() && c.a === 'seek') c.pos = Math.min(c.pos, filmEnd() - 1);
  if (syncBoss()) setLine(SyncLib.command(T, c, now, syncLead(), filmEnd()));
  else {
    if (c.a === 'seek') Y.want = { pos: c.pos, at: t };
    send({ type: 'sy-cmd', a: c.a, pos: c.pos });
  }
}

// ---------- Pleyer ----------
let pushing = false;
async function pushLine() {
  if (!Y.on || pushing) return;
  pushing = true;
  try {
    const a = performance.now();
    const p = await window.desktop.watch.ping();
    const c = performance.now();
    if (!p) { Y.key = null; Y.mine = null; return; }
    if (p.key !== Y.key) { Y.key = p.key; Y.pageClock.reset(); }
    Y.pageClock.add(a, p.now, c);
    const T = Y.T;
    const host = syncBoss() || !SyncLib.running(T) ? { offset: 0 } : Y.hostClock.get(c);
    if (!T || !Y.match || !host) {
      // Yeni səhifə səssiz açılır ki, video vaxt xəttindən əvvəl səslənməsin. Xətt gəlməyəcəksə (qısa klip, canlı yayım,
      // başqa səhifə), səs qaytarılır
      const free = (!T || !Y.match) && !Y.sent && Date.now() - Y.pageAt > 3000;
      await window.desktop.watch.set(p.key, null, free);
      return;
    }
    await window.desktop.watch.set(p.key, {
      v: T.v, play: SyncLib.running(T), pos: T.pos, at: T.at - host.offset + Y.pageClock.get(c).offset, d: T.d || 0, vol: el.filmAudio.volume,
    });
    if (T !== Y.T) setTimeout(pushLine, 0); // gözləyərkən xətt dəyişib
  } catch (e) {
    if (Y.error !== e.message) { Y.error = e.message; dEvent('sync-error', { at: 'push', msg: e.message }); } // hər saniyə təkrarlanmasın
  } finally { pushing = false; }
}
if (canSync) {
  window.desktop.watch.onSide((s) => {
    const x = SyncLib.cleanSide(s);
    if (!Y.on || !x) return;
    Y.mine = { ...x, at: hostNow() };
    if (s.n !== null && s.n !== undefined && s.n !== Y.src) { if (Y.src !== null) Y.srcAt = Date.now(); Y.src = s.n; }
    learnLen();
    if (!syncHost() && peerIn()) send({ type: 'sy-side', s: x, rtt: Y.hostClock.get(performance.now())?.rtt ?? null });
    syncUi();
  });
  // Saytın öz pleyerində basıldı
  window.desktop.watch.onAct((a) => {
    if (!Y.on || !Y.match) return;
    osd(cmdLabel(a.a === 'seek' ? 'seekTo' : a.a, a.pos, false), null);
    syncCmd(a.a === 'seek' ? 'seekTo' : a.a, a.pos);
  });
  window.desktop.watch.onNav((n) => {
    if (!Y.on || !/^https?:/.test(n.url || '')) return; // yeni görünüşün ilk about:blank-ı istifadəçinin keçidi deyil
    const url = SyncLib.videoUrl(n.url);
    const user = n.user || Y.user;
    if (!n.inPage) { Y.pageAt = Date.now(); Y.film = null; Y.src = null; }
    dEvent('sync-nav', { inPage: !!n.inPage, user, same: !!url && url === Y.T?.url, match: Y.match });
    if (url && Y.T && (url === Y.T.url || url === Y.alias)) { // eyni video (yenilənib və ya ünvana qayıdıb)
      if (url !== Y.page) { Y.movedAt = Date.now(); Y.same = false; }
      Y.page = url; Y.match = true; Y.user = false;
      if (url === Y.T.url) Y.next = Y.byUser = false; // növbəti seriyadan geri qayıdıb
      withdraw();
      pushLine();
      return;
    }
    if (url === Y.page && !n.user) return;
    Y.page = url || '';
    // Sayt ünvanını səhifəni yeniləmədən dəyişdi (seriya, ölçü, "davam et" nişanı) və ya özü başqa səhifəyə keçdi (növbəti
    // seriya, server): film həmindirsə, heç nə dəyişmir, başqasıdırsa, pickVideo onu hər ikisinə açır
    if (Y.match && Y.T && url && !isYT(url) && !isYT(Y.T.url) && (n.inPage || !user)) {
      Y.alias = url; Y.movedAt = Date.now(); Y.same = Y.user = false;
      Y.byUser = !!(n.inPage && user);
      if (Y.own || (n.inPage && user)) Y.moved ||= Y.own || Y.T.d; // pleyer hələ yoxdursa, bu, saytın açılışda öz ünvanını düzəltməsidir
      const end = filmEnd();
      if (!n.inPage && Y.own && end > 0 && SyncLib.posAt(Y.T, hostNow()) > end - Math.max(180, end * 0.05)) Y.next = true;
      return;
    }
    if (Y.sent?.url !== url) withdraw();
    Y.film = null;
    if (n.user) Y.user = true;
    if (isYT(url)) {
      // Seçilmiş video dərhal hamıda açılır; YouTube-un öz-özünə keçdiyi növbəti videonu yalnız xətti idarə edən qəbul edir
      if (Y.user || syncBoss()) proposeVideo(url, 0, 0, !Y.user);
      else { Y.match = false; setTimeout(() => { if (Y.on && Y.T && !Y.sent && Y.page !== Y.T.url) syncView(Y.T.url).catch(() => {}); }, 1500); }
    } else Y.match = false; // başqa sayt: səhifədə film pleyeri tapılanda təklif olunur (pickVideo)
    pushLine();
  });
  window.desktop.watch.onInput(() => { if (Y.on) wake(); });
  window.desktop.watch.onClosed(() => { if (Y.on) syncClose(); });
  let blockedAt = -Infinity; // sayt bunu dövrə salıb çatı doldura bilməsin
  window.desktop.watch.onBlocked(() => {
    if (Date.now() - blockedAt < 60000) return;
    blockedAt = Date.now();
    sys('Sayt ev şəbəkəsi ünvanına keçmək istədi — bloklandı.', 'warn');
  });
  // Esc: klaviatura filmdən tətbiqə qayıdır (tam ekrandadırsa, əvvəlcə ondan çıxır)
  window.desktop.watch.onEsc(() => { if (document.fullscreenElement) toggleFullscreen(); else document.activeElement?.blur(); });
}
function pickVideo(st) {
  if (!Y.on) return;
  Y.film = st?.ok ? { d: Number(st.d) || 0 } : null;
  if (!Y.film || !Y.page || isYT(Y.page) || Y.film.d < SYNC_MIN_SEC) return;
  const auto = Y.peerOut && !Y.user && !Y.byUser;
  if (Y.match) {
    // Uzunluq eynidir, amma istifadəçi linkə basıb və pleyer başqa videonu yükləyib (bərabər uzunluqlu seriyalar): iki
    // tərəf fərqli seriyaya baxmasın. Yalnız dublyaj/server dəyişibsə, film yerində qalır
    if (Y.byUser && Y.moved && Y.srcAt && Math.abs(Y.srcAt - Y.movedAt) < 5000 && Y.alias === Y.page && !SyncLib.differs(Y.film.d, { d: Y.moved })) {
      const pos = SyncLib.episode(Y.T.url, Y.page) ? 0 : SyncLib.posAt(Y.T, hostNow());
      newFilm();
      proposeVideo(Y.page, Y.film.d, pos, auto);
      return;
    }
    // Ünvanı dəyişən səhifədə başqa film başlayıb (növbəti seriya) — nə vaxt başlamasından asılı olmayaraq. Yalnız xəttin
    // uzunluğu ilə müqayisə etmək olmaz: iki tərəfdə fərqli nüsxə açılsa, səhifələr bir-birini dəyişib dövr edərdi
    if (Y.next) { newFilm(); proposeVideo(Y.page, Y.film.d, 0, auto); } else if (!Y.moved) Y.own = Y.film.d;
    else if (Math.abs(Y.film.d - Y.moved) <= 1) Y.same ||= Date.now() - Y.movedAt > 15000;
    // Film ünvan dəyişəndən sonra da davam edibsə, bir az fərqli uzunluq həmin filmin başqa nüsxəsidir (dublyaj, server)
    else if (Y.same ? SyncLib.differs(Y.film.d, Y.T) : Math.abs(Y.film.d - Y.T.d) > 1) { newFilm(); proposeVideo(Y.page, Y.film.d, 0, auto); }
    return;
  }
  if (Y.sent?.url !== Y.page) proposeVideo(Y.page, Y.film.d, 0, auto);
}

// ---------- Partnyor ----------
const ASK_MS = 800;
// must: YouTube və icazə verilmiş sayt üçün də soruş (istifadəçi başqa işlə məşğuldur və ya özü çıxıb)
function needAsk(url, must) {
  const host = hostOf(url);
  const here = Y.on && Y.match && Y.T && hostOf(Y.T.url) === host; // bu sayta artıq birlikdə baxırıq (növbəti seriya)
  return must || !(isYT(url) || here || Y.trusted.has(host));
}
function askOpen(url, must, yes, no) {
  const host = hostOf(url);
  if (!needAsk(url, must)) { Y.ask = null; hideModal(el.watchAsk); yes(); return; }
  const same = Y.ask?.url === url;
  const shown = Y.ask?.host;
  Y.ask = { url, host, yes, no };
  if (same) return;
  // Sayt basılan anda dəyişməsin: hər yeni ad əvvəlcə bir an görünür, sonra "Aç" işləyir
  if (shown !== host) {
    Y.askUntil = performance.now() + ASK_MS;
    el.watchYes.disabled = true;
    setTimeout(() => { if (performance.now() >= Y.askUntil - 5) el.watchYes.disabled = false; }, ASK_MS);
  }
  el.watchAskText.textContent = `${S.peerName} səninlə birgə izləmək üçün bu saytı açmaq istəyir: ${host}`;
  if (el.watchAsk.classList.contains('hidden')) showModal(el.watchAsk);
}
function answerAsk(ok) {
  if (ok && performance.now() < Y.askUntil) return;
  const a = Y.ask;
  Y.ask = null;
  hideModal(el.watchAsk);
  if (!a) return;
  if (!ok) {
    const now = Date.now();
    Y.nos = [...Y.nos.filter((t) => now - t < 60000), now];
    Y.noUrl = a.url;
    if (Y.nos.length >= 3) { Y.nos = [now]; Y.quietUntil = now + 300000; sys(`${S.peerName} çox təklif göndərir — 5 dəqiqə yeni saytlar soruşulmadan rədd ediləcək.`, 'warn'); }
    a.no();
    return;
  }
  Y.nos = []; Y.noUrl = '';
  const was = Y.left;
  Y.trusted.add(a.host);
  Y.left = false;
  a.yes(was);
}
el.watchYes.onclick = () => answerAsk(true);
el.watchNo.onclick = () => answerAsk(false);
// Öz işi olan istifadəçinin səhifəsi soruşmadan dəyişdirilmir: özü çıxıb, ekran paylaşır, film seçir və ya tək izləyir
const askFirst = () => Y.left || !!S.screenStream || !el.picker.classList.contains('hidden') || el.filmForm.classList.contains('busy') || (Y.on && (Y.user || (Y.peerOut && !!Y.T?.play)));
// "Yox"dan sonra eyni sual dərhal, üç "Yox"dan sonra isə heç bir sual təkrarlanmır
// (sual lazım olmayan YouTube və icazəli saytlara yalnız birinci qayda aiddir: indicə rədd edilən film özü açılmasın)
const askTooOften = (url) => (url === Y.noUrl && Date.now() - (Y.nos.at(-1) || 0) < 20000) || (Date.now() < Y.quietUntil && needAsk(url, askFirst()));
// Partnyor ard-arda səhifə açdıra bilməsin (10 saniyədə ən çox 6)
function openBudget() {
  const now = Date.now();
  Y.opens = Y.opens.filter((t) => now - t < 10000);
  return Y.opens.push(now) <= 6;
}
function followLine(T) {
  if (!Y.hostClock.count) syncBurst(); // sahibin saatı hələ bilinmir
  const join = () => { dropAsk(); if (Y.T?.url !== T.url) newFilm(); else if (Y.T.d !== T.d) Y.len = 0; Y.refused = ''; Y.peerOut = false; Y.T = T; if (Y.page === T.url) { Y.sent = null; Y.match = true; } pushLine(); syncUi(); };
  if (Y.on && Y.T?.url === T.url) { join(); return; }
  if (Y.on && Y.page === T.url) { Y.match = true; Y.user = false; join(); return; } // bu videonu mən seçmişəm
  const no = () => { // xəttə qoşulmuram: otaq sahibi məni gözləməsin
    dropAsk();
    Y.refused = T.url;
    if (!Y.peerOut) freeze();
    Y.peerOut = true;
    send({ type: 'sy-bye' });
    soloOpen();
    pushLine(); syncUi();
  };
  if (T.url === Y.refused || (Y.ask?.url !== T.url && askTooOften(T.url))) { no(); return; }
  if (Y.ask?.url !== T.url && !openBudget()) { sys(`${S.peerName} videonu çox tez-tez dəyişdi — tək izləyirsən.`, 'warn'); no(); return; }
  askOpen(T.url, askFirst(), (was) => {
    newFilm();
    Y.refused = '';
    Y.peerOut = Y.user = false; Y.match = true; Y.sent = null; Y.page = T.url; Y.T = T;
    // Çıxmışdım və sahib məni çıxmış sayır: qayıtdığımı bildir, yoxsa film onda tək gedər
    if (was) send({ type: 'sy-open', url: T.url, d: T.d, pos: T.pos });
    syncView(T.url).catch((e) => sys('Video açılmadı: ' + e.message, 'warn'));
  }, no);
}
const ADDR_TEXT = 'Bu ünvan partnyorda açıla bilməz: birgə izləmə yalnız adi sayt ünvanları ilə işləyir (IP və ev şəbəkəsi ünvanları yox).';
const syncBudget = { t: 0, n: 0 };
function onSyncMsg(d) {
  if (!canSync) return;
  const now = performance.now();
  switch (d.type) {
    case 'sy-hi':
      if (d.v !== SYNC_VER) return;
      if (!syncHost() && !Y.peerOk && !Y.peerOut && Y.T?.play) freeze(); // bundan sonra vaxt otaq sahibinin saatı ilədir
      Y.peerOk = true;
      Y.peerSkip = d.skip === true;
      Y.away = Y.peerAway = false;
      if (syncHost()) Y.peerOut = false; // qayıdan partnyora yenidən təklif olunur; imtina edibsə, cavabı 'sy-bye' olacaq
      if (syncHost()) { if (Y.T) send({ type: 'sy-line', T: Y.T }); else send({ type: 'sy-none' }); } else syncBurst();
      return;
    case 'sy-none': // otaq sahibində hələ video yoxdur; məndə qalıbsa, onunla davam edirik
      if (!syncHost() && Y.on && Y.T && !Y.peerOut && !Y.sent) send({ type: 'sy-open', url: Y.T.url, d: Y.T.d, pos: Y.T.pos });
      return;
    case 'sy-ping':
      if (syncHost() && Number.isFinite(d.a)) send({ type: 'sy-pong', a: d.a, b: now });
      return;
    case 'sy-pong':
      if (!syncHost()) Y.hostClock.add(d.a, d.b, now);
      return;
    case 'sy-line': {
      const T = !syncHost() && SyncLib.cleanLine(d.T);
      if (!T) return;
      if (SyncLib.publicUrl(T.url)) followLine(T);
      else send({ type: 'sy-bye', why: 'addr' });
      return;
    }
    case 'sy-side': {
      const s = syncHost() && SyncLib.cleanSide(d.s);
      if (!s) return;
      Y.theirs = { ...s, at: now };
      learnLen();
      Y.peerRtt = Number.isFinite(d.rtt) ? Math.max(0, d.rtt) : null;
      return;
    }
    case 'sy-info': // otaq sahibinin vəziyyəti (yalnız göstərmək üçün)
      if (!syncHost()) { const s = SyncLib.cleanSide(d.s); if (s) { Y.theirs = { ...s, at: now }; learnLen(); } }
      return;
    case 'sy-away': // partnyor filmi olmayan başqa səhifəyə keçib (və ya qayıdıb)
      if (Y.peerAway === (d.on === true)) return;
      Y.peerAway = d.on === true;
      if (Y.peerAway) { Y.theirs = null; if (Y.on && peerIn()) sys(`${S.peerName} başqa səhifəyə keçdi — film onu gözləyir.`); }
      syncUi();
      return;
    case 'sy-back': // partnyor təklifindən əl çəkib
      if (syncHost()) dropAsk();
      return;
    case 'sy-cmd': {
      if (!syncHost() || !Y.T || !['play', 'pause', 'seek', 'skip'].includes(d.a)) return;
      if (now - syncBudget.t > 1000) { syncBudget.t = now; syncBudget.n = 0; }
      if (++syncBudget.n > 8) return;
      if (d.a === 'skip') { skipSide('host'); return; }
      const pos = Number.isFinite(d.pos) ? Math.max(0, Math.min(d.pos, filmEnd() ? filmEnd() - 1 : 1e6)) : undefined;
      osd(cmdLabel(d.a === 'seek' ? 'seekTo' : d.a, pos, false), S.peerName);
      setLine(SyncLib.command(Y.T, { a: d.a, pos }, hostNow(), syncLead(), filmEnd()));
      return;
    }
    case 'sy-open': {
      if (!syncHost() || typeof d.url !== 'string') return;
      const url = SyncLib.videoUrl(d.url);
      const no = (why) => { Y.peerOut = true; send({ type: 'sy-no', why, url }); syncUi(); };
      if (!url || !SyncLib.publicUrl(url)) { no('addr'); return; }
      if (Y.on && url === Y.T?.url) { Y.peerOut = false; send({ type: 'sy-line', T: Y.T }); return; } // partnyor həmin filmə qayıdır: davam edirik
      if (Y.ask?.url !== url && (askTooOften(url) || !openBudget())) { no('busy'); return; }
      const o = { d: SyncLib.sec(d.d), pos: SyncLib.sec(d.pos) };
      askOpen(url, askFirst(), () => {
        const have = Y.on && Y.page === url;
        Y.match = true; Y.user = false; Y.page = url;
        setLine(SyncLib.open(Y.T, url, hostNow(), o));
        if (!have) syncView(url).catch((e) => sys('Video açılmadı: ' + e.message, 'warn'));
      }, () => no('user'));
      return;
    }
    case 'sy-no': // otaq sahibi təklifimi qəbul etmədi
      if (syncHost()) return;
      if (d.url && Y.sent && d.url !== Y.sent.url) return; // əvvəlki təklifə gecikmiş cavab
      // Cavab yolda ikən ortaq filmə qayıtmışam: ayrılmırıq
      if (d.url && !Y.sent && Y.on && Y.match && Y.T && d.url !== Y.T.url) { send({ type: 'sy-open', url: Y.T.url, d: Y.T.d, pos: Y.T.pos }); return; }
      if (!Y.peerOut) freeze();
      Y.peerOut = true;
      sys(d.why === 'addr' ? ADDR_TEXT : `${S.peerName} bu videonu açmadı — tək izləyirsən.`, 'warn');
      soloOpen();
      syncUi();
      return;
    case 'sy-bye':
      if (Y.on && !Y.peerOut) sys(d.why === 'addr' ? ADDR_TEXT : `${S.peerName} birgə izləmədən çıxdı.`, d.why === 'addr' ? 'warn' : '');
      if (!syncHost() && !Y.peerOut) freeze(); // sahibin saatı ilə sonuncu yer; ▶ ilə tək davam etmək olar
      Y.peerOut = true;
      Y.theirs = null;
      Y.peerAway = false;
      dropAsk();
      pushLine();
      syncUi();
  }
}
function syncJoined() {
  Y.peerOk = false;
  Y.theirs = null;
  Y.hostClock.reset();
  if (canSync) send({ type: 'sy-hi', v: SYNC_VER, skip: true });
}
// Əlaqə kəsildi: heç kim qabağa getməsin, partnyor qayıdanda eyni yerdən davam edilir
function syncPeerGone() {
  const were = peerIn();
  if (were && Y.T?.play) { freeze(); if (Y.on) sys('Əlaqə kəsildi — film dayandırıldı.', 'warn'); }
  Y.peerOk = Y.peerAway = Y.away = false;
  Y.theirs = null;
  if (Y.sent) soloOpen();
  dropAsk();
  if (Y.on) { pushLine(); syncUi(); }
}

// ---------- Dövri işlər ----------
const syncPing = () => { if (!syncHost() && peerIn() && (Y.on || Y.T || Y.opening)) send({ type: 'sy-ping', a: performance.now() }); };
function syncBurst() { for (let i = 0; i < 10; i++) setTimeout(syncPing, i * 120); }
if (canSync) {
  setInterval(syncPing, 1000);
  setInterval(pushLine, 1000);
  setInterval(() => {
    if (Y.on && Y.T && syncBoss() && SyncLib.running(Y.T) && Y.beat && performance.now() - Y.beat > SLEEP_MS) {
      const T = Y.T;
      dEvent('sync-sleep', { sec: Math.round((performance.now() - Y.beat) / 1000) });
      freeze();
      const cold = Y.T;
      Y.T = T; // setLine yeni xətti hamıya göndərsin
      Y.beat = performance.now();
      setLine(cold);
      sys('Kompüter yuxuda idi — film dayandırıldı. ▶ ilə davam et.', 'warn');
      return;
    }
    Y.beat = performance.now();
    if (!Y.on || !Y.T || !syncBoss()) return;
    const now = hostNow();
    const me = syncHost() ? 'host' : 'guest';
    let sides = [Y.match && Y.mine ? { ...Y.mine, who: me } : null];
    if (!peerIn()) Y.skip = '';
    else {
      sides.push(Y.theirs && { ...Y.theirs, who: 'guest' }); // birgə izləyəndə xətti yalnız sahib idarə edir: [sahib, qonaq]
      if (Y.skip && SyncLib.caught(sides[Y.skip === 'host' ? 0 : 1], Y.T, now)) { dEvent('sync-skip', { back: Y.skip }); Y.skip = ''; }
      if (Y.skip) sides = [sides[Y.skip === 'host' ? 1 : 0]];
    }
    // Hamıda eyni, amma başqa uzunluqda film gedir (uzun treylerdən sonra əsl film, növbəti seriya): xətt ona keçir
    const d = SyncLib.otherFilm(Y.T, sides, SYNC_MIN_SEC);
    if (!d) Y.newAt = 0;
    else if (now - (Y.newAt ||= now) > 5000) { setLine(SyncLib.open(Y.T, Y.T.url, now, { d, pos: Math.min(...sides.map((x) => x.t)) })); return; }
    // Partnyor hələ köhnə xəttə baxır (əmr ona çatmayıb və ya səhifəsi başqadır): yenidən göndər
    if (!peerIn() || !Y.theirs || Y.theirs.v === Y.T.v) Y.lateAt = now;
    else if (now - Y.lateAt > 3000) { Y.lateAt = now; send({ type: 'sy-line', T: Y.T }); }
    const T = Y.ref.tick(Y.T, sides, now, syncLead());
    if (T) setLine(T);
  }, 100);
  setInterval(() => { if (syncHost() && peerIn() && Y.mine) send({ type: 'sy-info', s: Y.mine }); }, 1000);
}

// ---------- Gözləmədən davam ----------
// Partnyorda film açılmırsa (sayt işləmir, başqa səhifədədir), hazır olan tərəf təkbaşına davam edə bilər. Partnyor hazır olan kimi
// film gedə-gedə yenidən qoşulur (SyncLib.caught).
function skipSide(who) {
  if (!syncBoss() || !peerIn() || !Y.T?.hold) return;
  const now = hostNow(), s = { host: Y.match ? Y.mine : null, guest: Y.theirs };
  if ((Y.T.no !== who && SyncLib.ready(s[who], Y.T, now)) || !SyncLib.ready(s[who === 'host' ? 'guest' : 'host'], Y.T, now)) return;
  Y.skip = who;
  dEvent('sync-skip', { who });
}
function syncSkip() {
  if (Y.sent) { // otaq sahibi təklifimə cavab vermir: seçdiyimi tək izləyirəm
    Y.peerOut = true;
    send({ type: 'sy-bye' });
    soloOpen();
    syncUi();
    return;
  }
  if (syncHost()) skipSide('guest');
  else send({ type: 'sy-cmd', a: 'skip' });
}
el.fbSkip.onclick = syncSkip;
const theirsFresh = () => !!Y.theirs && performance.now() - Y.theirs.at < SyncLib.W.staleMs;
// Film partnyora görə nə qədər gözləyəndən sonra "onsuz davam et" təklif olunur (reklam özü bitir)
const SKIP_MS = 10000;
const skipAfter = () => (Y.peerAway || Y.T?.no ? 0 : Y.theirs?.ad ? 30000 : SKIP_MS);
function canSkip() {
  if (Y.sent) return Date.now() - Y.sentAt > SKIP_MS;
  if (!Y.T?.hold || !Y.T.play || !peerIn() || !(syncHost() || Y.peerSkip) || !Y.holdAt || Date.now() - Y.holdAt < skipAfter()) return false;
  const now = hostNow(), me = syncHost() ? 'host' : 'guest';
  if (Y.T.no === me) return false;
  return SyncLib.ready(Y.mine && { ...Y.mine, at: now }, Y.T, now) && (!!Y.T.no || !(theirsFresh() && SyncLib.ready({ ...Y.theirs, at: now }, Y.T, now)));
}
if (canSync) setInterval(() => {
  if (!Y.on) return;
  const T = Y.T, now = Date.now();
  // Partnyor bilsin ki, mən başqa səhifədəyəm: yoxsa filmi səbəbsiz donmuş görünürdü. Ani keçidlər (yönləndirmə) sayılmır
  const away = !!T && !Y.match && !Y.sent;
  if (away === Y.away || !peerIn()) Y.awayAt = now;
  else if (!away || now - Y.awayAt > 1500) { Y.away = away; send({ type: 'sy-away', on: away }); dEvent('sync-away', { on: away }); }
  if (!T?.hold) Y.holdAt = 0;
  else {
    Y.holdAt ||= now;
    // Uzanan gözləmənin səbəbi bir dəfə yazılır
    if (T.play && peerIn() && now - Y.holdAt > 15000 && Y.told !== T.v) {
      Y.told = T.v;
      dEvent('sync-wait', { hold: T.hold, mine: Y.mine ? { rs: Y.mine.rs, ad: Y.mine.ad } : null, theirs: theirsFresh() ? { rs: Y.theirs.rs, ad: Y.theirs.ad } : null, away: Y.away, peerAway: Y.peerAway });
      sys(`Film gözləyir: ${syncText()}${canSkip() ? ' Yuxarıdakı paneldə "Onsuz davam et" düyməsi var.' : ''}`, 'warn');
    }
  }
  // İki tərəfdə eyni filmin fərqli nüsxəsi açılıb
  if (T?.d && peerIn() && Y.cutTold !== T.url && theirsFresh() && [Y.mine, Y.theirs].every((s) => s && s.v === T.v && !s.ad && s.rs >= 3) && SyncLib.differs(Y.theirs.d, { d: Y.mine.d })) {
    Y.cutTold = T.url;
    dEvent('sync-cut', { mine: Math.round(Y.mine.d), theirs: Math.round(Y.theirs.d) });
    sys(`Filmin uzunluğu fərqlidir (səndə ${fmtTime(Y.mine.d)}, ${S.peerName} tərəfdə ${fmtTime(Y.theirs.d)}): vaxt eynidir, amma səhnələr fərqlənə bilər. Eyni dublyaj və seriya seçildiyinə baxın.`, 'warn');
  }
  el.filmHint.classList.toggle('hidden', document.activeElement?.tagName !== 'WEBVIEW');
  syncUi();
}, 500);

// ---------- Göstərici ----------
function syncText() {
  const T = Y.T;
  if (Y.sent) return `${S.peerName} gözlənilir…`;
  if (T && !Y.match) return 'Başqa səhifədəsən';
  if (!T) return isYT(Y.page) || !Y.page ? 'Video seç' : Y.film && Date.now() - Y.pageAt > 3000 ? 'Qısa və ya canlı video — birgə izlənmir' : 'Filmi aç və ▶ bas';
  if (T.hold) {
    const mineOk = SyncLib.ready(Y.mine && { ...Y.mine, at: hostNow() }, T, hostNow());
    if (Y.mine?.ad) return 'Reklam bitsin…';
    if (T.no) return T.no === (syncHost() ? 'host' : 'guest') ? 'Pleyerdə ▶ bas' : `${S.peerName}: pleyer oynamır`;
    if (!mineOk && !(Y.mine?.rs >= 3) && Date.now() - Y.openedAt > 8000) return Y.film || Y.mine ? 'Pleyerdə ▶ bas' : 'Səhifədə pleyer tapılmadı';
    if (!mineOk) return 'Yüklənir…';
    if (Y.peerAway) return `${S.peerName} başqa səhifədədir`;
    if (peerIn() && Date.now() - Y.holdAt > 8000 && !theirsFresh()) return `${S.peerName}: pleyer açılmayıb`;
    return Y.theirs?.ad ? `${S.peerName}: reklam` : `${S.peerName} gözlənilir…`;
  }
  if (!peerIn()) return !S.admitted ? 'Tək' : Y.peerOk ? `${S.peerName} izləmir` : `${S.peerName}: köhnə Synpeer`;
  if (Y.skip === (syncHost() ? 'guest' : 'host')) return `${S.peerName} hələ qoşulmayıb`;
  if (!T.play) return 'Birgə';
  const a = Y.mine?.e, b = Y.theirs?.e;
  return Number.isFinite(a) && Number.isFinite(b) ? `Fərq ${Math.round(Math.abs(a - b) * 1000)} ms` : 'Birgə';
}
function syncUi() {
  if (!Y.on) return;
  const T = Y.T;
  el.fbSync.textContent = syncText();
  el.fbSkip.classList.toggle('hidden', !canSkip());
  if (!T || T.hold) wake(); // gözləmənin səbəbi görünsün
  // Düymə istifadəçilərin istəyini göstərir: gözləmədə film getmir, amma ⏸ qalır (basanda həqiqətən pauza olur)
  setMedia(T ? { ok: true, t: SyncLib.posAt(T, hostNow()), d: filmEnd(), paused: !T.play, held: !SyncLib.running(T) } : null);
}
