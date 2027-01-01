// Ehtiyat siqnal kanalı testi: server işləyir / server ölüdür / relay-lər ölüdür / qarışıq
const { chromium } = require('playwright');
const { OUT: SP, ROOT, APP_URL, FILM_URL, PROXY, electronNetArgs, human } = require('../env'); // eslint-disable-line no-unused-vars
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const DEAD = 'wss://127.0.0.1:9/peerjs?key=peerjs';
// Testin öz Nostr relay-ləri: hər ünvan ayrı relay-dir, hadisə yalnız həmin relay-in uyğun abunələrinə gedir (saxlanılmır)
const hubs = new Map(); // ünvan → Set({ ws, subs })
const localRelays = (ctx) => ctx.routeWebSocket(/^wss:\/\/(offchain\.pub|nos\.lol|relay\.damus\.io|relay\.primal\.net)\/?$/, (ws) => {
  const url = ws.url().replace(/\/$/, ''), me = { ws, subs: new Map() };
  if (!hubs.has(url)) hubs.set(url, new Set());
  const hub = hubs.get(url);
  hub.add(me);
  ws.onClose(() => hub.delete(me));
  ws.onMessage((raw) => {
    const [type, a, filter] = JSON.parse(raw);
    if (type === 'REQ') { me.subs.set(a, filter); ws.send(JSON.stringify(['EOSE', a])); }
    if (type === 'CLOSE') me.subs.delete(a);
    if (type !== 'EVENT') return;
    ws.send(JSON.stringify(['OK', a.id, true, '']));
    const topics = a.tags.filter((x) => x[0] === 't').map((x) => x[1]);
    for (const c of hub) for (const [id, f] of c.subs) if (f.kinds.includes(a.kind) && f['#t'].some((x) => topics.includes(x))) c.ws.send(JSON.stringify(['EVENT', id, a]));
  });
});
(async () => {
  const b = await chromium.launch({
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
    proxy: PROXY,
  });
  const mk = async (room, name, cfg, local) => {
    const ctx = await b.newContext({ viewport: { width: 1100, height: 700 } });
    if (local) await localRelays(ctx);
    const p = human(await ctx.newPage());
    p.on('pageerror', (e) => { console.log(name, 'PAGEERROR', e.message); fails++; });
    await p.goto(`${APP_URL}/index.html?room=${room}`);
    await p.waitForFunction(() => S.hasMicDevice !== undefined && window.WPSignal, null, { timeout: 10000 });
    if (cfg) await p.evaluate((c) => WPSignal._test(c), cfg);
    await p.fill('#nameInput', name);
    await p.click('#pvCam'); await p.waitForFunction(() => !S.camOn);
    await p.click('#joinBtn');
    return p;
  };
  const scenario = async (label, cfgA, cfgB, expect = true, local = false) => {
    const room = 'sig-' + Math.random().toString(36).slice(2, 8);
    const t0 = Date.now();
    const A = await mk(room, 'Haci', cfgA, local);
    try { await A.waitForFunction(() => S.role === 'host' && S.peer?.open, null, { timeout: 20000 }); } catch { ok(false, `${label}: A host olmadı`); }
    const tHost = Date.now() - t0;
    const B = await mk(room, 'Stark', cfgB, local);
    let connected = false;
    try {
      await A.waitForSelector('#admit:not(.hidden)', { timeout: 30000 });
      await A.click('#admitYes');
      await B.waitForFunction(() => document.querySelector('#statusText').textContent.includes('Haci ilə bağlıdır'), null, { timeout: 20000 });
      connected = true;
    } catch {}
    const st = await Promise.all([A, B].map((p) => p.evaluate(() => ({ role: S.role, sig: WPSignal.status() }))));
    if (expect) {
      ok(connected, `${label}: bağlandı (host ${tHost} ms, cəmi ${Date.now() - t0} ms) A=${JSON.stringify(st[0])} B=${JSON.stringify(st[1])}`);
      if (connected) {
        await A.click('#chatBtn'); await A.fill('#chatInput', 'salam ' + label); await A.press('#chatInput', 'Enter');
        try { await B.waitForFunction((x) => [...document.querySelectorAll('#messages li')].some((l) => l.textContent.includes(x)), 'salam ' + label, { timeout: 8000 }); ok(true, `${label}: çat mesajı çatdı`); }
        catch { ok(false, `${label}: çat mesajı çatmadı`); }
        const dup = await B.evaluate((x) => [...document.querySelectorAll('#messages li')].filter((l) => l.textContent.includes(x)).length, 'salam ' + label);
        ok(dup === 1, `${label}: mesaj təkrarlanmır (${dup})`);
      }
    } else ok(!connected, `${label}: gözlənildiyi kimi bağlanmadı`);
    await A.context().close(); await B.context().close();
  };
  await scenario('Normal (server+nostr)', null, null);
  await scenario('PeerJS serveri ölü', { real: DEAD }, { real: DEAD });
  await scenario('Nostr ölü (yalnız server)', { relays: [] }, { relays: [] });
  await scenario('Qarışıq: B-də server ölü', null, { real: DEAD });
  await scenario('Qarışıq: A-da server ölü', { real: DEAD }, null);
  // Relay-lərin yalnız biri ortaqdır və B-də o, ən son açılır (CI-də damus 503 qaytaranda olduğu kimi):
  // sorğu hər yeni açılan relay-də təkrarlanmasa, ikisi də "host" olur və bir-birini tapmır
  // İctimai relay-lər vaxtaşırı çökür, ona görə bu ssenaridə relay-lər testin içindədir (bax: localRelays)
  await scenario('Qarışıq: A-da server ölü, ortaq relay B-də gec açılır', { real: DEAD, relays: ['wss://offchain.pub', 'wss://nos.lol'] },
    { relays: ['wss://relay.damus.io', 'wss://relay.primal.net', 'wss://offchain.pub'], delay: { 'wss://offchain.pub': 1500 } }, true, true);
  await b.close();
  console.log(fails ? `\n${fails} FAIL` : '\nALL PASS');
  process.exit(fails ? 1 : 0);
})();
