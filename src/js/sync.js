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
  sent: null, // otaq sahibinə təklif etdiyim, cavabı gözlənilən video: { url, d, pos }
  // Sayt ünvanını səhifəni yeniləmədən dəyişib: yeni ünvan / dəyişəndən əvvəl bu pleyerdəki filmin uzunluğu; own — indiki uzunluq
  alias: '', moved: 0, own: 0, movedAt: 0, same: false, // same: dəyişəndən sonra da həmin film davam edir
  newAt: 0, lateAt: 0, opens: [],
};
const syncOn = () => Y.on;
const syncHost = () => S.role === 'host';
const peerIn = () => S.admitted && Y.peerOk && !Y.peerOut;
// Vaxt xəttini kim idarə edir: birgə izləyəndə otaq sahibi, partnyor izləmirsə — hər kəs özününkünü (öz saatı ilə)
const syncBoss = () => syncHost() || !peerIn();
const hostNow = () => performance.now() + (syncBoss() ? 0 : Y.hostClock.get(performance.now())?.offset ?? 0);
const isYT = (u) => /^https:\/\/www\.youtube\.com\/watch/.test(u || '');
const syncLead = () => SyncLib.lead(peerIn() ? (syncHost() ? Y.peerRtt : Y.hostClock.get(performance.now())?.rtt) : 0);

// ---------- Görünüş ----------
async function syncView(url) {
  if (S.screenStream) stopShare();
  Y.film = null; Y.mine = null; Y.key = null; Y.openedAt = Date.now();
  const r = await window.desktop.watch.open(url);
  if (r === 'attach') {
    const w = document.createElement('webview');
    w.setAttribute('partition', 'persist:film');
    w.setAttribute('src', 'about:blank');
    el.watchView.replaceChildren(w);
  }
  Y.on = true;
  render();
}
function syncClose(tell = true) {
  if (!Y.on && !Y.T) return;
  const was = Y.on;
  Y.left = true;
  Y.refused = Y.T?.url || '';
  Y.sent = null;
  Y.on = Y.match = Y.user = false;
  Y.T = Y.mine = Y.film = Y.key = null;
  Y.page = '';
  if (was) window.desktop.film.nav('close').catch(() => {});
  el.watchView.replaceChildren();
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
  dEvent('sync-start', { host: syncHost() });
  await syncView(url);
}

// Otaqdan çıxanda: növbəti partnyor üçün hər şey sıfırdan
function syncReset() {
  syncClose();
  Y.left = Y.peerOut = Y.peerOk = false;
  Y.refused = '';
  Y.trusted.clear();
}

// ---------- Vaxt xətti ----------
// Olduğu yerdə dayandır (partnyor getdi və ya saat dəyişir)
function freeze() {
  if (Y.T) Y.T = { ...Y.T, v: Y.T.v + 1, play: false, hold: null, pos: SyncLib.posAt(Y.T, hostNow()) };
}
// Köhnəlmiş sual: cavabı artıq başqa filmə aid olardı
const dropAsk = () => { if (Y.ask) { Y.ask = null; hideModal(el.watchAsk); } };
const newFilm = () => { Y.alias = ''; Y.moved = Y.own = 0; };
function setLine(T) {
  if (!T || T === Y.T) return;
  const fresh = T.url !== Y.T?.url;
  Y.T = T;
  Y.newAt = 0;
  if (fresh) newFilm();
  if (syncHost()) {
    if (fresh) { Y.peerOut = false; dropAsk(); } // yeni video partnyora yenidən təklif olunur
    if (!Y.peerOut) send({ type: 'sy-line', T });
  }
  dEvent('sync-line', { v: T.v, play: T.play, hold: T.hold, pos: Math.round(T.pos * 10) / 10 });
  pushLine();
  syncUi();
}
// Video seçildi. auto: istifadəçi yox, sayt özü keçib (YouTube-un növbəti videosu)
function proposeVideo(url, d, pos = 0, auto = false) {
  Y.user = false;
  if (syncHost() || !S.admitted || !Y.peerOk || (auto && Y.peerOut)) { Y.match = true; setLine(SyncLib.open(Y.T, url, hostNow(), { d, pos })); return; }
  Y.match = false; // xətt gələnə qədər köhnə filmin vaxtı bu videoya tətbiq olunmasın
  Y.sent = { url, d, pos };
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
const filmEnd = () => Y.T?.d || Y.mine?.d || 0;
function syncCmd(a, v) {
  const T = Y.T;
  if (!T) return;
  const now = hostNow();
  const c = a === 'toggle' ? { a: T.play ? 'pause' : 'play' }
    : a === 'seek' ? { a: 'seek', pos: Math.max(0, SyncLib.posAt(T, now) + v) }
    : a === 'seekTo' ? { a: 'seek', pos: v } : { a, pos: v };
  if (filmEnd() && c.a === 'seek') c.pos = Math.min(c.pos, filmEnd() - 1);
  if (syncBoss()) setLine(SyncLib.command(T, c, now, syncLead(), filmEnd()));
  else send({ type: 'sy-cmd', a: c.a, pos: c.pos });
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
    if (!T || !Y.match || !host) { await window.desktop.watch.set(p.key, null); return; }
    await window.desktop.watch.set(p.key, {
      v: T.v, play: SyncLib.running(T), pos: T.pos, at: T.at - host.offset + Y.pageClock.get(c).offset, d: T.d || 0, vol: el.filmAudio.volume,
    });
    if (T !== Y.T) setTimeout(pushLine, 0); // gözləyərkən xətt dəyişib
  } catch {} finally { pushing = false; }
}
if (canSync) {
  window.desktop.watch.onSide((s) => {
    const x = SyncLib.cleanSide(s);
    if (!Y.on || !x) return;
    Y.mine = { ...x, at: hostNow() };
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
    if (!Y.on) return;
    const url = SyncLib.videoUrl(n.url);
    if (url && Y.T && (url === Y.T.url || url === Y.alias)) { // eyni video (yenilənib və ya ünvana qayıdıb)
      if (url !== Y.page) { Y.movedAt = Date.now(); Y.same = false; }
      Y.page = url; Y.match = true; Y.user = false;
      pushLine();
      return;
    }
    if (url === Y.page && !n.user) return;
    Y.page = url || '';
    // Sayt səhifəni yeniləmədən ünvanını dəyişdi (seriya, ölçü, "davam et" nişanı): film həmindirsə, heç nə dəyişmir
    if (n.inPage && Y.match && Y.T && url && !isYT(url)) {
      Y.alias = url; Y.movedAt = Date.now(); Y.same = false;
      if (Y.own || n.user) Y.moved ||= Y.own || Y.T.d; // pleyer hələ yoxdursa, bu, saytın açılışda öz ünvanını düzəltməsidir
      return;
    }
    Y.film = Y.sent = null;
    if (n.user) Y.user = true;
    if (isYT(url)) {
      // Seçilmiş video dərhal hamıda açılır; YouTube-un öz-özünə keçdiyi növbəti videonu yalnız xətti idarə edən qəbul edir
      if (Y.user || syncBoss()) proposeVideo(url, 0, 0, !Y.user);
      else { Y.match = false; setTimeout(() => { if (Y.on && Y.T && !Y.sent && Y.page !== Y.T.url) syncView(Y.T.url).catch(() => {}); }, 1500); }
    } else if (Y.user || !Y.T) Y.match = false; // başqa sayt: səhifədə film pleyeri tapılanda təklif olunur (pickVideo)
    pushLine();
  });
  window.desktop.watch.onInput(() => { if (Y.on) wake(); });
  window.desktop.watch.onClosed(() => syncClose());
}
function pickVideo(st) {
  if (!Y.on) return;
  Y.film = st?.ok ? { d: Number(st.d) || 0 } : null;
  if (!Y.film || !Y.page || isYT(Y.page) || Y.film.d < SYNC_MIN_SEC) return;
  if (Y.match) {
    // Ünvanı dəyişən səhifədə başqa film başlayıb (növbəti seriya) — nə vaxt başlamasından asılı olmayaraq. Yalnız xəttin
    // uzunluğu ilə müqayisə etmək olmaz: iki tərəfdə fərqli nüsxə açılsa, səhifələr bir-birini dəyişib dövr edərdi
    if (!Y.moved) Y.own = Y.film.d;
    else if (Math.abs(Y.film.d - Y.moved) <= 1) Y.same ||= Date.now() - Y.movedAt > 15000;
    // Film ünvan dəyişəndən sonra da davam edibsə, bir az fərqli uzunluq həmin filmin başqa nüsxəsidir (dublyaj, server)
    else if (Y.same ? SyncLib.differs(Y.film.d, Y.T) : Math.abs(Y.film.d - Y.T.d) > 1) { newFilm(); proposeVideo(Y.page, Y.film.d); }
    return;
  }
  if (Y.sent?.url !== Y.page) proposeVideo(Y.page, Y.film.d);
}

// ---------- Partnyor ----------
// must: YouTube və icazə verilmiş sayt üçün də soruş (istifadəçi başqa işlə məşğuldur və ya özü çıxıb)
function askOpen(url, must, yes, no) {
  const host = hostOf(url);
  const here = Y.on && Y.match && Y.T && hostOf(Y.T.url) === host; // bu sayta artıq birlikdə baxırıq (növbəti seriya)
  if (!must && (isYT(url) || here || Y.trusted.has(host))) { Y.ask = null; hideModal(el.watchAsk); yes(); return; }
  const same = Y.ask?.url === url;
  Y.ask = { url, host, yes, no };
  if (same) return;
  el.watchAskText.textContent = `${S.peerName} səninlə birgə izləmək üçün bu saytı açmaq istəyir: ${host}`;
  if (el.watchAsk.classList.contains('hidden')) showModal(el.watchAsk);
}
function answerAsk(ok) {
  const a = Y.ask;
  Y.ask = null;
  hideModal(el.watchAsk);
  if (!a) return;
  if (!ok) { a.no(); return; }
  const was = Y.left;
  Y.trusted.add(a.host);
  Y.left = false;
  a.yes(was);
}
el.watchYes.onclick = () => answerAsk(true);
el.watchNo.onclick = () => answerAsk(false);
// Öz işi olan istifadəçinin səhifəsi soruşmadan dəyişdirilmir: özü çıxıb, ekran paylaşır, film seçir və ya tək izləyir
const askFirst = () => Y.left || !!S.screenStream || (Y.on && (Y.user || (Y.peerOut && !!Y.T?.play)));
// Partnyor saniyədə onlarla səhifə açdıra bilməsin
function openBudget() {
  const now = Date.now();
  Y.opens = Y.opens.filter((t) => now - t < 10000);
  return Y.opens.push(now) <= 6;
}
// Partnyorun seçdiyi səhifə: yalnız ictimai sayt ünvanı (kompüterin və ev şəbəkəsinin ünvanları yox)
const publicUrl = (u) => {
  try { const h = new URL(u).hostname; return /\.[a-z][a-z0-9-]*$/i.test(h) && !/\.(local|localhost|internal|lan|home|arpa)$/i.test(h); } catch { return false; }
};
function followLine(T) {
  const join = () => { dropAsk(); if (Y.T?.url !== T.url) newFilm(); Y.peerOut = false; Y.T = T; if (Y.page === T.url) Y.sent = null; pushLine(); syncUi(); };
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
  if (T.url === Y.refused) { no(); return; }
  if (Y.ask?.url !== T.url && !openBudget()) { sys(`${S.peerName} videonu çox tez-tez dəyişdi — tək izləyirsən.`, 'warn'); no(); return; }
  askOpen(T.url, askFirst(), (was) => {
    newFilm();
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
      if (publicUrl(T.url)) followLine(T);
      else send({ type: 'sy-bye', why: 'addr' });
      return;
    }
    case 'sy-side': {
      const s = syncHost() && SyncLib.cleanSide(d.s);
      if (!s) return;
      Y.theirs = { ...s, at: now };
      Y.peerRtt = Number.isFinite(d.rtt) ? Math.max(0, d.rtt) : null;
      return;
    }
    case 'sy-info': // otaq sahibinin vəziyyəti (yalnız göstərmək üçün)
      if (!syncHost()) Y.theirs = { ...SyncLib.cleanSide(d.s), at: now };
      return;
    case 'sy-cmd': {
      if (!syncHost() || !Y.T || !['play', 'pause', 'seek'].includes(d.a)) return;
      if (now - syncBudget.t > 1000) { syncBudget.t = now; syncBudget.n = 0; }
      if (++syncBudget.n > 8) return;
      const pos = Number.isFinite(d.pos) ? Math.max(0, Math.min(d.pos, filmEnd() ? filmEnd() - 1 : 1e6)) : undefined;
      osd(cmdLabel(d.a === 'seek' ? 'seekTo' : d.a, pos, false), S.peerName);
      setLine(SyncLib.command(Y.T, { a: d.a, pos }, hostNow(), syncLead(), filmEnd()));
      return;
    }
    case 'sy-open': {
      if (!syncHost() || typeof d.url !== 'string') return;
      const url = SyncLib.videoUrl(d.url);
      const no = (why) => { Y.peerOut = true; send({ type: 'sy-no', why }); syncUi(); };
      if (!url || !publicUrl(url)) { no('addr'); return; }
      if (Y.on && url === Y.T?.url) { Y.peerOut = false; send({ type: 'sy-line', T: Y.T }); return; } // partnyor həmin filmə qayıdır: davam edirik
      if (Y.ask?.url !== url && !openBudget()) { no('busy'); return; }
      const o = { d: d.d > 0 && d.d < 1e6 ? d.d : 0, pos: d.pos > 0 && d.pos < 1e6 ? d.pos : 0 };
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
      if (Y.ask) { Y.ask = null; hideModal(el.watchAsk); }
      pushLine();
      syncUi();
  }
}
function syncJoined() {
  Y.peerOk = false;
  Y.theirs = null;
  Y.hostClock.reset();
  if (canSync) send({ type: 'sy-hi', v: SYNC_VER });
}
// Əlaqə kəsildi: heç kim qabağa getməsin, partnyor qayıdanda eyni yerdən davam edilir
function syncPeerGone() {
  const were = peerIn();
  if (were && Y.T?.play) { freeze(); if (Y.on) sys('Əlaqə kəsildi — film dayandırıldı.', 'warn'); }
  Y.peerOk = false;
  Y.theirs = null;
  if (Y.sent) soloOpen();
  if (Y.ask) { Y.ask = null; hideModal(el.watchAsk); }
  if (Y.on) { pushLine(); syncUi(); }
}

// ---------- Dövri işlər ----------
const syncPing = () => { if (!syncHost() && peerIn()) send({ type: 'sy-ping', a: performance.now() }); };
function syncBurst() { for (let i = 0; i < 10; i++) setTimeout(syncPing, i * 120); }
if (canSync) {
  setInterval(syncPing, 1000);
  setInterval(pushLine, 1000);
  setInterval(() => {
    if (!Y.on || !Y.T || !syncBoss()) return;
    const sides = [Y.match ? Y.mine : null];
    if (peerIn()) sides.push(Y.theirs);
    const now = hostNow();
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

// ---------- Göstərici ----------
function syncText() {
  const T = Y.T;
  if (Y.sent) return `${S.peerName} gözlənilir…`;
  if (!T) return isYT(Y.page) || !Y.page ? 'Video seç' : 'Filmi aç və ▶ bas';
  if (T.hold) {
    const mineOk = SyncLib.ready(Y.mine && { ...Y.mine, at: hostNow() }, T, hostNow());
    if (Y.mine?.ad) return 'Reklam bitsin…';
    if (!mineOk && !(Y.mine?.rs >= 3) && Date.now() - Y.openedAt > 8000) return 'Pleyerdə ▶ bas';
    if (!mineOk) return 'Yüklənir…';
    return Y.theirs?.ad ? `${S.peerName}: reklam` : `${S.peerName} gözlənilir…`;
  }
  if (!peerIn()) return !S.admitted ? 'Tək' : Y.peerOk ? `${S.peerName} izləmir` : `${S.peerName}: köhnə Synpeer`;
  if (!T.play) return 'Birgə';
  const a = Y.mine?.e, b = Y.theirs?.e;
  return Number.isFinite(a) && Number.isFinite(b) ? `Fərq ${Math.round(Math.abs(a - b) * 1000)} ms` : 'Birgə';
}
function syncUi() {
  if (!Y.on) return;
  const T = Y.T;
  el.fbSync.textContent = syncText();
  if (!T || T.hold) wake(); // gözləmənin səbəbi görünsün
  setMedia(T ? { ok: true, t: SyncLib.posAt(T, hostNow()), d: T.d || Y.mine?.d || 0, paused: !SyncLib.running(T) } : null);
}
