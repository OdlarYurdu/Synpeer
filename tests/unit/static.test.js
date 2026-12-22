// Brauzersiz yoxlamalar: sintaksis, IPC kanallarının uyğunluğu, paketə düşən fayllar, avtomatik yeniləmə konfiqi
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const acorn = require('acorn');

const ROOT = path.resolve(__dirname, '../..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const pkg = JSON.parse(read('package.json'));
const MAIN_FILES = ['main.js', 'preload.js', 'film-guard.js', 'film-sync.js', ...fs.readdirSync(path.join(ROOT, 'main')).filter((f) => f.endsWith('.js')).map((f) => 'main/' + f)];
const mainSrc = () => MAIN_FILES.filter((f) => f === 'main.js' || f.startsWith('main/')).map(read).join('\n');

test('bütün JS faylları parse olunur', () => {
  const list = [...MAIN_FILES, 'src/signal.js', ...fs.readdirSync(path.join(ROOT, 'src/js')).map((f) => 'src/js/' + f)];
  for (const f of list) {
    assert.doesNotThrow(() => acorn.parse(read(f), { ecmaVersion: 'latest', sourceType: 'script', allowHashBang: true }), f);
  }
});

test('preload-un istifadə etdiyi hər IPC kanalı main-də var (və əksinə)', () => {
  const pre = read('preload.js');
  const main = mainSrc();
  const all = (re, s) => new Set([...s.matchAll(re)].map((m) => m[1]));
  const invoked = all(/ipcRenderer\.invoke\('([\w-]+)'/g, pre);
  const sent = all(/ipcRenderer\.send\('([\w-]+)'/g, pre);
  const listened = all(/ipcRenderer\.on\('([\w-]+)'/g, pre);
  const handled = all(/ipcMain\.handle\('([\w-]+)'/g, main);
  const onMain = all(/ipcMain\.on\('([\w-]+)'/g, main);
  const pushed = all(/(?:webContents\.send|toWin)\('([\w-]+)'/g, main);
  for (const c of invoked) assert.ok(handled.has(c), `ipcMain.handle('${c}') yoxdur`);
  for (const c of sent) assert.ok(onMain.has(c), `ipcMain.on('${c}') yoxdur`);
  for (const c of handled) assert.ok(invoked.has(c), `'${c}' main-də var, preload-da istifadə olunmur`);
  for (const c of listened) assert.ok(pushed.has(c), `main heç vaxt '${c}' göndərmir`);
});

test('main prosesin bütün lokal faylları paketə düşür (build.files)', () => {
  const files = new Set(pkg.build.files);
  const packed = (f) => files.has(f) || [...files].some((g) => g.endsWith('/**/*') && f.startsWith(g.slice(0, -4)));
  for (const f of MAIN_FILES) {
    assert.ok(packed(f), `${f} build.files-da yoxdur`);
    for (const m of read(f).matchAll(/require\('(\.{1,2}\/[\w/.-]+)'\)/g)) {
      const dep = path.posix.normalize(path.posix.join(path.posix.dirname(f), m[1])) + (m[1].endsWith('.js') ? '' : '.js');
      assert.ok(fs.existsSync(path.join(ROOT, dep)), `${f} → ${m[1]} tapılmadı`);
      assert.ok(packed(dep), `${f} → ${dep} build.files-da yoxdur`);
    }
  }
  assert.strictEqual(pkg.main, 'main.js');
  assert.ok(files.has('src/**/*'), 'src/**/* build.files-da olmalıdır');
});

test('avtomatik yeniləmə: GitHub publish konfiqi və asılılıq', () => {
  assert.ok(pkg.dependencies['electron-updater'], 'electron-updater dependencies-də olmalıdır (devDependencies yox)');
  const pub = [].concat(pkg.build.publish || [])[0];
  assert.strictEqual(pub?.provider, 'github');
  assert.strictEqual(pub?.owner, 'OdlarYurdu');
  assert.strictEqual(pub?.repo, 'HR-Show');
  assert.match(pkg.build.artifactName, /^[^\s]+$/, 'artifactName-də boşluq olmamalıdır (GitHub boşluğu nöqtəyə çevirir → latest.yml uyğun gəlmir)');
  const wf = read('.github/workflows/build.yml');
  for (const f of ['dist/*.exe', 'dist/*.blockmap', 'dist/latest.yml']) {
    assert.ok(wf.split(f).length >= 3, `build.yml ${f}-i həm artifact-a, həm release-ə yükləməlidir`);
  }
});

test('index.html-də istinad edilən hər element id-si mövcuddur (el.X)', () => {
  const html = read('src/index.html');
  const ids = new Set([...html.matchAll(/\sid="([\w-]+)"/g)].map((m) => m[1]));
  const missing = new Set();
  for (const f of fs.readdirSync(path.join(ROOT, 'src/js'))) {
    for (const m of read('src/js/' + f).matchAll(/\bel\.([a-zA-Z]\w*)\b/g)) if (!ids.has(m[1])) missing.add(`${f}: el.${m[1]}`);
  }
  assert.deepStrictEqual([...missing], []);
});
