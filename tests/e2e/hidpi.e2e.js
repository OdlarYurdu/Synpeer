// Electron E2E — HiDPI / tam ekran: partnyorun siçanı (normallaşdırılmış koordinat) saytda düz hədəfə düşürmü?
// WP_DSF=1,2.5 (vergüllə). 2.5 üçün böyük virtual ekran lazımdır: xvfb-run -s "-screen 0 3840x2400x24"
const { _electron: electron } = require('playwright');
const { OUT: SP, ROOT, APP_URL, FILM_URL, PROXY, electronNetArgs } = require('../env'); // eslint-disable-line no-unused-vars
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
async function run(dsf) {
  const app = await electron.launch({
    executablePath: require(ROOT + '/node_modules/electron'),
    args: ['--no-sandbox', `--force-device-scale-factor=${dsf}`, '--use-fake-device-for-media-stream', '--proxy-bypass-list=*', ROOT],
    cwd: ROOT,
  });
  const win = await app.firstWindow();
  await win.waitForSelector('#joinBtn');
  await win.evaluate(() => window.desktop.film.open('http://127.0.0.1:8766/fs/'));
  await win.waitForTimeout(1500);
  await win.evaluate(() => window.desktop.film.select());
  await win.evaluate(async () => {
    const s = await navigator.mediaDevices.getDisplayMedia({ video: { width: { ideal: 1600 }, height: { ideal: 900 }, frameRate: { ideal: 30 } }, audio: true });
    const v = document.createElement('video'); v.muted = true; v.srcObject = s; await v.play(); window.__v = v;
  });
  const fw = (fn, arg) => app.evaluate(({ BrowserWindow }, [fn, arg]) => { const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().startsWith('http')); return eval(fn)(w, arg); }, [fn.toString(), arg]);
  const measure = async (label) => {
    await win.waitForTimeout(1200);
    const m = await fw(async (w) => ({ content: w.getContentSize(), bounds: w.getBounds(), fs: w.isFullScreen(), zoom: w.webContents.getZoomFactor(),
      page: await w.webContents.executeJavaScript('({iw: innerWidth, ih: innerHeight, dpr: devicePixelRatio, r: document.getElementById("t").getBoundingClientRect().toJSON(), fsEl: !!document.fullscreenElement})') }));
    const f = await win.evaluate(() => { const v = window.__v; const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight; const x = c.getContext('2d'); x.drawImage(v, 0, 0); const d = x.getImageData(0, 0, c.width, c.height).data;
      let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1; for (let y = 0; y < c.height; y += 1) for (let xx = 0; xx < c.width; xx += 1) { const i = (y * c.width + xx) * 4; if (d[i] > 200 && d[i + 2] > 200 && d[i + 1] < 80) { x0 = Math.min(x0, xx); y0 = Math.min(y0, y); x1 = Math.max(x1, xx); y1 = Math.max(y1, y); } }
      return { vw: v.videoWidth, vh: v.videoHeight, box: [x0, y0, x1, y1] }; });
    // where mapping thinks target is: normalized frame bbox * content size
    const [cw, ch] = m.content;
    const mapped = [f.box[0] / f.vw * cw, f.box[1] / f.vh * ch, (f.box[2] + 1) / f.vw * cw, (f.box[3] + 1) / f.vh * ch].map(Math.round);
    // uçdan-uca: hədəfin kadrdakı mərkəzinə app-in öz ötürməsi ilə siçan apar
    const nx = (f.box[0] + f.box[2]) / 2 / f.vw, ny = (f.box[1] + f.box[3]) / 2 / f.vh;
    await fw((w) => w.webContents.executeJavaScript('window.__hit=0'));
    for (let i = 0; i < 3; i++) { await win.evaluate(([x, y]) => window.desktop.film.input({ type: 'mouseMove', x: x + 0.001 * Math.random(), y, modifiers: [] }), [nx, ny]); await win.waitForTimeout(80); }
    const hit = await fw((w) => w.webContents.executeJavaScript('window.__hit||0'));
    ok(hit > 0, `${label} siçan hədəfə düşür ` + JSON.stringify({ content: m.content, fs: m.fs, page: { iw: m.page.iw, ih: m.page.ih, dpr: m.page.dpr, fsEl: m.page.fsEl }, frame: [f.vw, f.vh], realTarget: [m.page.r.left, m.page.r.top, m.page.r.right, m.page.r.bottom].map(Math.round), mappedTarget: mapped }));
  };
  await measure(`dsf=${dsf} normal:`);
  const px = await fw(async (w) => { const p = await w.webContents.executeJavaScript('[innerWidth, innerHeight, devicePixelRatio]'); return { css: p.slice(0, 2), dpr: p[2], content: w.getContentSize() }; });
  const real = Math.round(px.content[0] * Number(dsf));
  ok(px.css[0] >= 1200 && real <= 1620, `dsf=${dsf}: sayt ${px.css.join('x')}, real çəkilən en ${real} px (≤1600, artıq piksel yoxdur) ` + JSON.stringify(px));
  await fw((w) => w.webContents.executeJavaScript('document.getElementById("p").requestFullscreen().then(()=>1)', true));
  await measure(`dsf=${dsf} fullscreen:`);
  const fsw = await fw((w) => w.webContents.executeJavaScript('innerWidth'));
  ok(fsw >= 1400 && fsw <= 1700, `dsf=${dsf}: saytın tam ekranında səhifə eni ${fsw} (düymələr kiçilmir)`);
  await fw((w) => w.webContents.executeJavaScript('document.exitFullscreen().then(()=>1)', true));
  await measure(`dsf=${dsf} exit:`);
  // Ayrıca pəncərə: istifadəçinin verdiyi ölçü gizlədib-göstərəndən sonra qalır, gizlidə isə sayt yenə öz enindədir
  const nav = (a) => win.evaluate((a) => window.desktop.film.nav(a), a);
  await nav('show'); await win.waitForTimeout(700);
  const z1 = await fw((w) => w.webContents.getZoomFactor());
  await fw((w) => w.setBounds({ x: 200, y: 150, width: 720, height: 460 })); await win.waitForTimeout(500);
  const a = await fw((w) => w.getBounds());
  await nav('hide'); await win.waitForTimeout(700);
  const hid = await fw((w) => w.webContents.executeJavaScript('innerWidth'));
  await nav('show'); await win.waitForTimeout(700);
  const b = await fw((w) => w.getBounds());
  ok(Math.abs(z1 - 1) < 0.01 && Math.abs(a.width - b.width) <= 4 && Math.abs(a.height - b.height) <= 4 && Math.abs(a.x - b.x) <= 4, `dsf=${dsf}: ayrıca pəncərənin ölçüsü və yeri qalır ` + JSON.stringify([a, b]));
  ok(hid >= 1200 && hid <= 1620, `dsf=${dsf}: gizlədiləndə sayt eni ${hid}`);
  await app.close();
}
(async () => {
  for (const dsf of (process.env.WP_DSF || '1').split(',')) await run(dsf.trim());
  console.log(fails ? `\n${fails} FAIL` : '\nALL PASS'); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
