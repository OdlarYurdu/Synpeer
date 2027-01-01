// Təhlükəsizlik (brauzerdə, şəbəkəsiz): təsdiqlənməmiş partnyorun mesajları atılır, partnyor filmi yalnız
// icazəli əmrlərlə idarə edir, çatda HTML işləmir; Nostr: saxta/köhnə/təkrar/başqa otağın hadisələri atılır.
'use strict';
const { chromium } = require('playwright');
const { APP_URL, PROXY, harness, human } = require('../env');
const { ok, t, done } = harness();
const DEAD = 'wss://127.0.0.1:9/peerjs?key=peerjs';

// Saxta Nostr relay: səhifənin içində, şəbəkəyə çıxmır. Abunəliyi qəbul edir, hadisələri test göndərir.
const FAKE_RELAY = () => {
  const Real = window.WebSocket;
  const R = (window.__relay = { socks: [], published: 0 });
  class Fake {
    constructor(url) {
      this.url = url; this.readyState = 0; this.sub = null; R.socks.push(this);
      setTimeout(() => { this.readyState = 1; this.onopen && this.onopen({}); }, 5);
    }
    send(text) {
      const m = JSON.parse(text);
      if (m[0] === 'REQ') { this.sub = m[1]; setTimeout(() => this.onmessage && this.onmessage({ data: JSON.stringify(['EOSE', m[1]]) }), 5); }
      else if (m[0] === 'EVENT') R.published++;
    }
    close() { this.readyState = 3; }
    inject(ev) { this.onmessage && this.onmessage({ data: JSON.stringify(['EVENT', this.sub, ev]) }); }
  }
  function WS(url, p) { return String(url).includes('fake.relay') ? new Fake(url) : (p === undefined ? new Real(url) : new Real(url, p)); }
  WS.prototype = Real.prototype;
  for (const k of ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED']) WS[k] = Real[k];
  window.WebSocket = WS;
};

(async () => {
  const b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'], proxy: PROXY });
  const ctx = await b.newContext({ viewport: { width: 1100, height: 700 } });
  await ctx.addInitScript(FAKE_RELAY);
  const p = human(await ctx.newPage());
  p.on('pageerror', (e) => ok(false, 'PAGEERROR ' + e.message));
  const room = 'sec-' + Math.random().toString(36).slice(2, 8);
  await p.goto(`${APP_URL}/index.html?room=${room}`);
  await p.waitForFunction(() => S.hasMicDevice !== undefined && window.WPSignal);
  await p.evaluate((d) => WPSignal._test({ real: d, relays: ['wss://fake.relay/'] }), DEAD);
  await p.fill('#nameInput', 'Haci');
  await p.click('#pvCam'); await p.waitForFunction(() => !S.camOn);
  await p.click('#joinBtn');
  await p.waitForFunction(() => window.__relay.socks.some((s) => s.sub), null, { timeout: 15000 });

  // Mesaj emal edən funksiyaları izləyirik (klassik skriptlərdə qlobaldır)
  const SPY = ['onChat', 'onRead', 'onTyping', 'onPeerFx', 'onNudge', 'onHeart', 'showReaction', 'setMedia', 'onPeerMediaCmd', 'startCountdown', 'tuneCamSender', 'stopShare', 'admit', 'askAdmit', 'callScreen'];
  await p.evaluate((names) => {
    window.__calls = [];
    for (const n of names) { const f = window[n]; if (typeof f === 'function') window[n] = function (...a) { window.__calls.push(n); return f.apply(this, a); }; }
  }, SPY);
  const calls = () => p.evaluate(() => window.__calls.splice(0));

  await t('təsdiqsiz', async () => {
    await p.evaluate(() => { S.role = 'host'; S.admitted = false; S.helloSeen = false; S.remoteScreen = true; S.remoteVideoOn = false; S.peerName = 'Yad'; });
    await calls();
    await p.evaluate(() => {
      for (const d of [
        { type: 'chat', text: 'salam', id: 'a1' }, { type: 'read', id: 'a1' }, { type: 'typing' }, { type: 'fx', k: 'confetti' },
        { type: 'nudge' }, { type: 'heart' }, { type: 'media', video: true, mic: true }, { type: 'react', i: 0 },
        { type: 'fm', ok: true, t: 5, d: 100, p: false }, { type: 'heal', p: 'reload' }, { type: 'fmc', a: 'toggle' },
        { type: 'cd' }, { type: 'pin', on: true }, { type: 'screen-start' }, { type: 'screen-stop' }, { type: 'av', av: { e: '😈' } },
        { type: 'welcome', name: 'Saxta host' }, // host-a "welcome" — rol uyğun deyil
      ]) onData(d);
    });
    const c = await calls();
    ok(c.length === 0, `Təsdiqlənməmiş partnyorun 17 mesajı heç bir funksiyanı çağırmadı (${c.join(',') || 'boş'})`);
    const st = await p.evaluate(() => ({ adm: S.admitted, video: S.remoteVideoOn, pinned: !!S.peerPinned, cd: !el.countdown.classList.contains('hidden') }));
    ok(!st.adm && !st.video && !st.pinned && !st.cd, `Vəziyyət dəyişmədi ${JSON.stringify(st)}`);
  });

  await t('zibil mesajlar', async () => {
    const err = await p.evaluate(() => {
      try { for (const d of [null, undefined, 5, 'chat', [], { type: 5 }, { type: null }, { type: '__proto__' }, { type: 'constructor' }, { type: 'toString' }, { type: 'chat', text: { toString: 1 } }]) onData(d); return ''; } catch (e) { return e.message; }
    });
    ok(err === '', `Səhv formatlı mesajlar xəta atmır (${err || 'ok'})`);
    ok((await calls()).length === 0, 'və heç nə emal olunmur');
  });

  await t('hello', async () => {
    await p.evaluate(() => onData({ type: 'hello', name: 'Yad<script>', token: 'saxta-token', video: true }));
    let c = await calls();
    ok(c.includes('askAdmit') && !c.includes('admit'), `Səhv tokenlə "hello" → təsdiq soruşulur, avtomatik qəbul yoxdur (${c.join(',')})`);
    await p.evaluate(() => onData({ type: 'hello', name: 'İkinci', token: '' }));
    c = await calls();
    ok(c.length === 0 && (await p.evaluate(() => S.peerName)) !== 'İkinci', 'İkinci "hello" nəzərə alınmır');
    await p.click('#admitNo').catch(() => {});
  });

  await t('çat HTML', async () => {
    await p.evaluate(() => { S.admitted = true; });
    await p.evaluate(() => onData({ type: 'chat', text: '<img src=x onerror="window.__xss=1"><b>qalın</b>' + 'a'.repeat(5000), id: 'x1' }));
    await p.waitForTimeout(200);
    const r = await p.evaluate(() => {
      const li = [...document.querySelectorAll('li')].filter((x) => x.textContent.includes('qalın')).at(-1);
      return { xss: !!window.__xss, img: !!li?.querySelector('img,b'), len: li ? li.lastChild.textContent.length : -1 };
    });
    ok(!r.xss && !r.img, 'Çatda HTML mətn kimi göstərilir (img/b elementi yaranmır, skript işləmir)');
    ok(r.len === 2000, `Uzun mesaj 2000 simvola kəsilir (${r.len})`);
    await calls();
  });

  await t('partnyor idarəsi', async () => {
    await p.evaluate(() => {
      window.__media = [];
      S.filmShare = true; S.screenStream = new MediaStream(); // "film paylaşılır" vəziyyəti (mediaLocal)
      window.desktop = { film: { media: async (a, v) => { window.__media.push([a, v]); return { ok: false }; } } };
    });
    await p.waitForTimeout(1100);
    await p.evaluate(() => {
      for (const d of [{ a: 'eval' }, { a: 'loadURL', v: 1 }, { a: 'close' }, { a: '' }, { a: 5 }, { a: 'seekTo', v: 1e12 }, { a: 'seek', v: 'abc' }, { a: 'seek', v: -Infinity }]) onData({ type: 'fmc', ...d });
    });
    let m = await p.evaluate(() => window.__media.splice(0));
    ok(JSON.stringify(m) === JSON.stringify([['seekTo', 86400], ['seek', 0], ['seek', 0]]), `Yalnız icazəli əmrlər, dəyər məhdudlaşdırılır: ${JSON.stringify(m)}`);
    await p.waitForTimeout(1100);
    await p.evaluate(() => { for (let i = 0; i < 50; i++) onData({ type: 'fmc', a: 'toggle' }); });
    m = await p.evaluate(() => window.__media.splice(0));
    ok(m.length === 8, `Flood: saniyədə 50 əmrdən ${m.length}-i icra olundu (limit 8)`);
    await p.evaluate(() => { for (let i = 0; i < 40; i++) onData({ type: 'heart' }); });
    const hearts = (await calls()).filter((x) => x === 'onHeart').length;
    ok(hearts <= 6, `Flood: 40 ürəkdən ${hearts}-i göstərildi (limit 6)`);
    await p.evaluate(() => { for (let i = 0; i < 20; i++) onData({ type: 'react', i: i % 2 ? 999 : -1 }); onData({ type: 'react', i: 1.5 }); onData({ type: 'react', i: '0' }); });
    ok(!(await calls()).includes('showReaction'), 'Mövcud olmayan reaksiya indeksi göstərilmir');
    await p.evaluate(() => { S.filmShare = false; S.screenStream = null; });
  });

  // ---- Nostr ehtiyat kanalı ----
  const nostr = (fn, arg) => p.evaluate(async ({ src, arg }) => {
    const enc = new TextEncoder();
    const b64 = (u) => btoa(String.fromCharCode(...u));
    const keyFor = async (r) => crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', enc.encode(`watchparty-key-v1|${r}`)), 'AES-GCM', false, ['encrypt']);
    const content = async (r, items) => {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await keyFor(r), enc.encode(JSON.stringify(items))));
      return `${b64(iv)}.${b64(ct)}`;
    };
    const sock = window.__relay.socks.filter((s) => s.sub).at(-1);
    const now = Math.floor(Date.now() / 1000);
    const ev = (id, c, extra = {}) => ({ id, kind: 25050, pubkey: 'ab'.repeat(32), created_at: now, tags: [], content: c, sig: '00', ...extra });
    const before = WPSignal.counters();
    await new Function('ctx', `return (async ({ sock, ev, content, now, room, arg }) => { ${src} })(ctx)`)({ sock, ev, content, now, room: S.room, arg });
    await new Promise((r) => setTimeout(r, 300));
    const after = WPSignal.counters();
    return Object.fromEntries(Object.keys(after).map((k) => [k, k === 'cache' ? after[k] : after[k] - before[k]]));
  }, { src: fn, arg });
  const SAFE = "[{ k: 'who', id: 'nobody-here', n: 'x' }]";

  await t('nostr', async () => {
    let d = await nostr(`const c = await content(room, ${SAFE}); sock.inject(ev('e1', c)); sock.inject(ev('e1', c));`);
    ok(d.ok === 1 && d.dup === 1, `Düzgün hadisə qəbul olunur, eynisi ikinci dəfə atılır ${JSON.stringify(d)}`);
    d = await nostr(`const c = await content(room, ${SAFE}); sock.inject(ev('e2', c, { created_at: now - 3600 })); sock.inject(ev('e3', c, { created_at: now + 3600 })); sock.inject(ev('e4', c, { created_at: 'now' }));`);
    ok(d.old === 3 && d.ok === 0, `Köhnə, gələcək tarixli və tarixsiz hadisələr atılır ${JSON.stringify(d)}`);
    d = await nostr(`const c = await content(room, ${SAFE}); const [iv, ct] = c.split('.'); const bad = ct[5] === 'A' ? 'B' : 'A';
      sock.inject(ev('e5', iv + '.' + ct.slice(0, 5) + bad + ct.slice(6)));
      sock.inject(ev('e6', await content(room + '-x', ${SAFE})));
      sock.inject(ev('e7', 'yox'));
      sock.inject(ev('e8', await content(room, { k: 'obyekt' })));`);
    ok(d.bad === 4 && d.ok === 0, `Saxtalaşdırılmış, başqa otağın, şifrəsiz və massiv olmayan məzmun atılır ${JSON.stringify(d)}`);
    d = await nostr(`const c = await content(room, ${SAFE}); sock.inject(ev('e9', c, { kind: 1 })); sock.inject(ev(42, c)); sock.inject(ev('x'.repeat(200), c)); sock.inject(ev('e10', 'a'.repeat(70000))); sock.inject('mətn');`);
    ok(d.bad === 5 && d.ok === 0, `Səhv növ/ID/ölçü atılır ${JSON.stringify(d)}`);
    d = await nostr(`for (let i = 0; i < 3000; i++) sock.inject(ev('f' + i, 'AAAA.AAAA'));`);
    ok(d.bad === 3000 && d.cache <= 2000, `Spam: 3000 saxta hadisə atıldı, yaddaş məhduddur (keş ${d.cache})`);
    const alive = await p.evaluate(() => typeof S === 'object' && document.querySelector('#statusText') !== null);
    ok(alive, 'Səhifə spamdan sonra işləyir');
  });

  await b.close();
  done();
})().catch((e) => { console.error(e); process.exit(1); });
