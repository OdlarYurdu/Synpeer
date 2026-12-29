// Synpeer — Görünüş: mövzu, avatar, son otaqlar, Kino əlfəcinləri/tarixçə, səs bildirişləri, ambient işıq
'use strict';

// =====================================================================
// Görünüş: mövzu, avatar, son otaqlar, Kino əlfəcinləri (hamısı yalnız bu kompüterdə saxlanır)
// =====================================================================
const readJson = (k, d) => { try { const v = JSON.parse(store.get(k) || 'null'); return v ?? d; } catch { return d; } };
const writeJson = (k, v) => store.set(k, JSON.stringify(v));

// ---------- Mövzu ----------
const THEMES = [
  { id: 'cinema', name: 'Kino', sw: '#d9363e', bg: 'linear-gradient(135deg, #1a0d10, #0b0b10)' },
  { id: 'night', name: 'Gecə', sw: '#2f6df0', bg: 'linear-gradient(135deg, #0d1730, #0a0e18)' },
  { id: 'amoled', name: 'AMOLED', sw: '#e11d48', bg: '#000' },
  { id: 'violet', name: 'Bənövşə', sw: '#8750f0', bg: 'linear-gradient(135deg, #24133f, #0e0a18)' },
];
function applyTheme(id) {
  const t = THEMES.find((x) => x.id === id) || THEMES[0];
  document.documentElement.dataset.theme = t.id;
  store.set('wp-theme', t.id);
  for (const b of el.themeList.children) b.setAttribute('aria-pressed', String(b.dataset.theme === t.id));
}
el.themeList.replaceChildren(...THEMES.map((t) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.dataset.theme = t.id;
  b.style.setProperty('--sw', t.sw);
  b.style.setProperty('--sw-bg', t.bg);
  b.append(document.createElement('i'), document.createTextNode(t.name));
  b.onclick = () => applyTheme(t.id);
  return b;
}));
applyTheme(store.get('wp-theme'));

// ---------- Avatar (emoji + rəng) ----------
const AV_EMOJIS = ['', '🦊', '🐼', '🐱', '🐶', '🦁', '🐸', '🐧', '🦄', '🐻', '🐨', '🐯', '🐙', '🦋',
  '🌸', '🍿', '🎬', '🌙', '⭐', '🔥', '👾', '🤖', '😎', '🥰', '👻', '🍕', '🎧', '🚀'];
const AV_COLORS = [['#3a2a52', '#5b2335'], ['#9a3412', '#d97706'], ['#065f46', '#0d9488'], ['#1e40af', '#7c3aed'],
  ['#9d174d', '#e11d48'], ['#334155', '#111827'], ['#854d0e', '#ca8a04'], ['#075985', '#06b6d4']];
const avBg = (c) => `linear-gradient(135deg, ${AV_COLORS[c][0]}, ${AV_COLORS[c][1]})`;
function cleanAv(a) {
  if (!a || typeof a !== 'object') return { e: '', c: 0 };
  return { e: AV_EMOJIS.includes(a.e) ? a.e : '', c: Number.isInteger(a.c) && a.c >= 0 && a.c < AV_COLORS.length ? a.c : 0 };
}
let myAv = cleanAv(readJson('wp-avatar', null));
S.peerAv = cleanAv(null);
function paintAvatar(node, name, av) {
  if (!node) return;
  node.textContent = av.e || initial(name);
  node.classList.toggle('emoji', !!av.e);
  node.style.setProperty('--av', avBg(av.c));
}
const myName = () => (S.inRoom ? S.name : el.nameInput.value);
function paintMine() {
  for (const n of [el.previewAvatar, el.avatarPreview, el.localAvatar]) paintAvatar(n, myName(), myAv);
  for (const b of el.avatarEmojis.children) b.setAttribute('aria-pressed', String(b.dataset.e === myAv.e));
  for (const b of el.avatarColors.children) b.setAttribute('aria-pressed', String(Number(b.dataset.c) === myAv.c));
  const letter = el.avatarEmojis.querySelector('.letter');
  if (letter) letter.textContent = initial(myName());
}
function paintPeer() {
  for (const n of [el.remoteAvatar, el.stageAvatarInitial, el.chatPeerAvatar]) paintAvatar(n, S.peerName, S.peerAv);
}
function setMyAv(patch) {
  myAv = cleanAv({ ...myAv, ...patch });
  writeJson('wp-avatar', myAv);
  paintMine();
  if (S.admitted) send({ type: 'av', av: myAv });
}
el.avatarEmojis.replaceChildren(...AV_EMOJIS.map((e) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.dataset.e = e;
  if (e) b.textContent = e; else b.className = 'letter';
  b.title = e ? `Avatar ${e}` : 'Adının ilk hərfi';
  b.onclick = () => setMyAv({ e });
  return b;
}));
el.avatarColors.replaceChildren(...AV_COLORS.map((_c, i) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.dataset.c = String(i);
  b.style.setProperty('--av', avBg(i));
  b.setAttribute('aria-label', `Rəng ${i + 1}`);
  b.onclick = () => setMyAv({ c: i });
  return b;
}));
// Toast və "yazır" baloncuğu üçün kiçik avatar
function miniAvatar(who) {
  const s = Object.assign(document.createElement('span'), { className: 'avatar xs' });
  if (who === S.peerName) paintAvatar(s, who, S.peerAv);
  else if (who === 'Sən') paintAvatar(s, S.name, myAv);
  else { s.textContent = who.slice(0, 2); s.classList.add('emoji'); }
  return s;
}

// ---------- Son otaqlar ----------
const RECENT_MAX = 5;
function getRecent() {
  const list = readJson('wp-recent', []);
  return Array.isArray(list) ? list.filter((r) => r && typeof r.room === 'string' && ROOM_RE.test(r.room)).slice(0, RECENT_MAX)
    .map((r) => ({ ...r, peer: typeof r.peer === 'string' ? r.peer : '' })) : [];
}
function addRecent(room, peer) {
  const old = getRecent();
  const prev = old.find((r) => r.room === room);
  const item = { room, peer: peer ? cleanName(peer) : prev?.peer || '', av: peer ? S.peerAv : prev?.av || null, t: Date.now() };
  writeJson('wp-recent', [item, ...old.filter((r) => r.room !== room)].slice(0, RECENT_MAX));
  renderRecent();
}
function ago(t) {
  const m = Math.max(0, Math.round((Date.now() - (Number(t) || 0)) / 60000));
  if (m < 1) return 'indicə';
  if (m < 60) return `${m} dəq əvvəl`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} saat əvvəl`;
  const d = Math.round(h / 24);
  return d < 30 ? `${d} gün əvvəl` : 'çoxdan';
}
function renderRecent() {
  const list = getRecent();
  el.recentWrap.classList.toggle('hidden', !list.length);
  el.recentList.replaceChildren(...list.map((r) => {
    const item = document.createElement('div');
    item.className = 'recent-item';
    item.tabIndex = 0;
    item.setAttribute('role', 'button');
    item.title = `${r.room} otağına qoşul`;
    const av = Object.assign(document.createElement('span'), { className: 'avatar sm' });
    paintAvatar(av, r.peer || '#', cleanAv(r.av));
    const main = Object.assign(document.createElement('div'), { className: 'ri-main' });
    main.append(Object.assign(document.createElement('b'), { textContent: r.peer ? `${r.peer} ilə` : 'Otaq' }),
      Object.assign(document.createElement('small'), { textContent: `${r.room} · ${ago(r.t)}` }));
    const del = Object.assign(document.createElement('button'), { type: 'button', className: 'ri-del', title: 'Siyahıdan sil' });
    del.innerHTML = '<svg class="i"><use href="#i-x"/></svg>';
    del.onclick = (e) => {
      e.stopPropagation();
      writeJson('wp-recent', getRecent().filter((x) => x.room !== r.room));
      renderRecent();
    };
    const go = Object.assign(document.createElement('span'), { className: 'ri-go' });
    go.innerHTML = '<svg class="i"><use href="#i-fwd"/></svg>';
    const open = () => { el.roomInput.value = r.room; join(); };
    item.onclick = open;
    item.onkeydown = (e) => { if (e.target === item && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); open(); } }; // içindəki × düyməsi öz işini görür
    item.append(av, main, del, go);
    return item;
  }));
}

// ---------- Kino: əlfəcinlər və tarixçə ----------
const BM_MAX = 12;
const HIST_MAX = 8;
const BM_SUGGEST = [
  { u: 'https://www.youtube.com/', t: 'YouTube' },
  { u: 'https://www.google.com/', t: 'Google' },
];
const isWebUrl = (u) => typeof u === 'string' && /^https?:\/\//i.test(u) && u.length <= 2048;
const cleanList = (k, max) => {
  const l = readJson(k, []);
  return Array.isArray(l) ? l.filter((x) => x && isWebUrl(x.u)).map((x) => ({ u: x.u, t: String(x.t || '').slice(0, 120) })).slice(0, max) : [];
};
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } };
const sameUrl = (a, b) => String(a || '').replace(/\/$/, '') === String(b || '').replace(/\/$/, '');
const hashColor = (s) => { let h = 0; for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return h % AV_COLORS.length; };
function isBookmarked(u) { return cleanList('wp-bm', BM_MAX).some((b) => sameUrl(b.u, u)); }
function toggleBookmark(u, t) {
  if (!isWebUrl(u)) return false;
  const list = cleanList('wp-bm', BM_MAX);
  const on = !list.some((b) => sameUrl(b.u, u));
  writeJson('wp-bm', on ? [{ u, t: String(t || '').slice(0, 120) }, ...list].slice(0, BM_MAX) : list.filter((b) => !sameUrl(b.u, u)));
  renderLibrary();
  return on;
}
function addHistory(u, t) {
  if (!isWebUrl(u) || /^https?:\/\/(www\.)?google\.[a-z.]+\/?$/i.test(u)) return;
  const title = String(t || '').slice(0, 120);
  const list = cleanList('wp-hist', HIST_MAX).filter((h) => !sameUrl(h.u, u) && !(title && h.t === title && hostOf(h.u) === hostOf(u)));
  writeJson('wp-hist', [{ u, t: String(t || '').slice(0, 120) }, ...list].slice(0, HIST_MAX));
  renderLibrary();
}
function bmCard(b, suggest) {
  const host = hostOf(b.u);
  const card = document.createElement('div');
  card.className = `bm${suggest ? ' suggest' : ''}`;
  card.tabIndex = 0;
  card.setAttribute('role', 'button');
  card.title = b.u;
  const ic = Object.assign(document.createElement('span'), { className: 'bm-ic', textContent: host.charAt(0) || '?' });
  ic.style.setProperty('--bm', avBg(hashColor(host)));
  const txt = Object.assign(document.createElement('span'), { className: 'bm-t' });
  txt.append(Object.assign(document.createElement('b'), { textContent: b.t || host }),
    Object.assign(document.createElement('small'), { textContent: host }));
  card.append(ic, txt);
  if (!suggest) {
    const x = Object.assign(document.createElement('button'), { type: 'button', className: 'bm-x', title: 'Əlfəcini sil' });
    x.innerHTML = '<svg class="i"><use href="#i-x"/></svg>';
    x.onclick = (e) => { e.stopPropagation(); toggleBookmark(b.u); renderFilmBar(); };
    card.append(x);
  }
  card.onclick = () => startFilm(b.u);
  card.onkeydown = (e) => { if (e.target === card && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); startFilm(b.u); } };
  return card;
}
function renderLibrary() {
  const bms = cleanList('wp-bm', BM_MAX);
  const sugg = BM_SUGGEST.filter((s) => !bms.some((b) => sameUrl(b.u, s.u)));
  el.bmList.replaceChildren(...bms.map((b) => bmCard(b, false)), ...sugg.map((b) => bmCard(b, true)));
  const hist = cleanList('wp-hist', HIST_MAX);
  el.histWrap.classList.toggle('hidden', !hist.length);
  el.histList.replaceChildren(...hist.map((h) => {
    const row = Object.assign(document.createElement('button'), { type: 'button', className: 'hist', title: h.u });
    row.innerHTML = '<svg class="i"><use href="#i-clock"/></svg>';
    row.append(Object.assign(document.createElement('b'), { textContent: h.t || hostOf(h.u) }),
      Object.assign(document.createElement('small'), { textContent: hostOf(h.u) }));
    row.onclick = () => startFilm(h.u);
    return row;
  }));
}

async function copyText(text, btn) {
  try {
    await navigator.clipboard.writeText(text);
    if (btn) {
      const use = btn.querySelector('use');
      const old = use?.getAttribute('href');
      use?.setAttribute('href', '#i-check');
      btn.classList.add('done');
      setTimeout(() => { if (old) use.setAttribute('href', old); btn.classList.remove('done'); }, 1400);
    }
  } catch {
    prompt('Bunu partnyoruna göndər:', text);
    Y.beat = performance.now(); // system.js ask() kimi: sual pəncərəsi yuxu sayılmasın
  }
}
const inviteText = (room) => (isDesktop ? room : `${location.origin}${location.pathname}?room=${encodeURIComponent(room)}`);

// ---------- Səs səviyyəsi ölçən (danışma göstəricisi) ----------
function createMeter(track) {
  try {
    const ctx = audioCtx();
    const src = ctx.createMediaStreamSource(new MediaStream([track]));
    const an = ctx.createAnalyser();
    an.fftSize = 512;
    src.connect(an);
    const buf = new Uint8Array(an.fftSize);
    return {
      track,
      level() {
        an.getByteTimeDomainData(buf);
        let sum = 0;
        for (const v of buf) sum += (v - 128) * (v - 128);
        return Math.sqrt(sum / buf.length) / 128; // 0..1
      },
      stop() { try { src.disconnect(); } catch {} },
    };
  } catch {
    return null;
  }
}

// ---------- Səs bildirişləri (fayl yoxdur, WebAudio ilə sintez) ----------
const Sound = {
  on: store.get('wp-sound') !== '0',
  play(kind) {
    if (!this.on) return;
    const seq = {
      join: [[523, 0], [784, 0.12]],
      leave: [[784, 0], [523, 0.12]],
      msg: [[988, 0]],
      knock: [[659, 0], [880, 0.15], [659, 0.3]],
      tick: [[880, 0]],
      nudge: [[196, 0], [233, 0.07], [196, 0.14], [233, 0.21]],
      go: [[660, 0], [880, 0.1], [1320, 0.2]],
    }[kind];
    if (!seq) return;
    try {
      const ctx = audioCtx();
      const t0 = ctx.currentTime + 0.01;
      for (const [f, dt] of seq) {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = 'sine';
        o.frequency.value = f;
        g.gain.setValueAtTime(0, t0 + dt);
        g.gain.linearRampToValueAtTime(0.07, t0 + dt + 0.015);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + dt + 0.24);
        o.connect(g).connect(ctx.destination);
        o.start(t0 + dt);
        o.stop(t0 + dt + 0.26);
      }
    } catch {}
  },
};

// =====================================================================
// Görünüş ayarları: ambient işıq, böyük reaksiyalar, çat başlığı
// =====================================================================
function renderChatPeer() {
  el.chatPeerName.textContent = S.admitted ? S.peerName : 'Çat';
  const st = !S.admitted ? 'partner gözlənilir' : S.peerTyping ? 'yazır…' : 'onlayn';
  el.chatPeerStatus.textContent = st;
  el.chatPeerStatus.className = !S.admitted ? '' : S.peerTyping ? 'typing-st' : 'on';
  el.chatPeerAvatar.classList.toggle('hidden', !S.admitted);
}

// Ambient: filmin kənar rəngləri səhnənin arxasına yayılır (32×18 piksel, saniyədə ~4 dəfə — demək olar ki, yük yoxdur)
el.ambientCheck.checked = store.get('wp-ambient') === '1';
el.fxCheck.checked = store.get('wp-fx') !== '0';
el.fxCheck.onchange = () => store.set('wp-fx', el.fxCheck.checked ? '1' : '0');
el.ambientCheck.onchange = () => { store.set('wp-ambient', el.ambientCheck.checked ? '1' : '0'); ambientTick(); };
const AMB = { timer: null, ctx: null };
function ambientOn() {
  const screen = S.remoteScreen || S.screenStream;
  return el.ambientCheck.checked && S.inRoom && !!screen && !S.pinCam && !document.hidden;
}
function ambientTick() {
  const on = ambientOn();
  el.ambient.classList.toggle('hidden', !on);
  if (on && !AMB.timer) AMB.timer = setInterval(ambientDraw, 250);
  if (!on && AMB.timer) { clearInterval(AMB.timer); AMB.timer = null; }
}
function ambientDraw() {
  if (!ambientOn()) { ambientTick(); return; }
  const v = el.stageVideo;
  if (v.readyState < 2) return;
  const n = v.getVideoPlaybackQuality?.().totalVideoFrames; // film dayanıbsa, eyni kadr təkrar çəkilmir
  if (n && n === AMB.frames && v.srcObject === AMB.src) return;
  AMB.frames = n;
  AMB.src = v.srcObject;
  try {
    AMB.ctx ||= el.ambient.getContext('2d', { alpha: false });
    AMB.ctx.drawImage(v, 0, 0, el.ambient.width, el.ambient.height);
  } catch {}
}
