// Synpeer — Ekran/pəncərə/Kino tutma: getDisplayMedia yalnız istifadəçinin seçicidə seçdiyi mənbəni alır
'use strict';
const { desktopCapturer } = require('electron');
const { S, filmAlive } = require('./state');
const { isAppUrl } = require('./security');

const PICK_TTL_MS = 15000; // seçimdən sonra getDisplayMedia bu müddətdə çağırılmalıdır
let pendingSource = null; // { id, audio, t } | { film: true, t } — renderer seçdikdən sonra doldurulur
let lastSources = new Map(); // seçicidə göstərilən mənbələr (id → DesktopCapturerSource)

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Bəzi sistemlərdə (xüsusən Linux) ilk çağırış boş siyahı qaytara bilir — bir neçə dəfə yoxlayırıq
async function listSources(opts) {
  for (let i = 0; i < 4; i++) {
    const sources = await desktopCapturer.getSources(opts);
    if (sources.length) return sources;
    await sleep(250);
  }
  return [];
}

// navigator.mediaDevices.getDisplayMedia() çağırılanda bura gəlir
function setupDisplayMedia(ses) {
  ses.setDisplayMediaRequestHandler(async (request, callback) => {
    const choice = pendingSource;
    pendingSource = null; // bir seçim = bir tutma
    const frameUrl = request?.frame?.url;
    if (!choice || Date.now() - choice.t > PICK_TTL_MS || (frameUrl && !isAppUrl(frameUrl))) return callback({});
    if (choice.film) {
      if (!filmAlive()) return callback({});
      // Sayt birbaşa tutulur (tab capture): yalnız filmin səsi gedir, pəncərə gizli olsa da kadr axır.
      // Tutularkən gizli pəncərənin öz səsi susur (enableLocalEcho: false): tutulan səsi tətbiq özü çalır (ui.js, filmAudio),
      // ona görə paylaşan da səsi yalnız özündə dəyişə bilir.
      const frame = S.film.webContents.mainFrame;
      return callback({ video: frame, audio: frame, enableLocalEcho: false });
    }
    try {
      let video = lastSources.get(choice.id);
      if (!video) {
        const sources = await listSources({ types: ['screen', 'window'] });
        video = sources.find((s) => s.id === choice.id);
      }
      if (!video) return callback({});
      // 'loopback' = bütün sistem səsi (yalnız Windows-da dəstəklənir)
      if (choice.audio && process.platform === 'win32') callback({ video, audio: 'loopback' });
      else callback({ video });
    } catch (e) {
      console.error(e);
      callback({});
    }
  });
}

// Seçici üçün mənbələr (öz pəncərəmiz göstərilmir)
async function getSources() {
  const sources = await listSources({ types: ['screen', 'window'], thumbnailSize: { width: 320, height: 180 } });
  let ownId = null;
  try { ownId = S.win?.getMediaSourceId() ?? null; } catch {}
  const visible = sources.filter((s) => s.id !== ownId && s.name !== 'Synpeer');
  lastSources = new Map(visible.map((s) => [s.id, s]));
  return visible.map((s) => ({
    id: s.id,
    name: s.name,
    thumb: s.thumbnail.isEmpty() ? '' : s.thumbnail.toDataURL(),
    isScreen: s.id.startsWith('screen:'),
  }));
}
function selectSource(id, audio) {
  const sid = String(id);
  if (!lastSources.has(sid)) throw new Error('unknown source'); // yalnız seçicidə göstərilən mənbə
  pendingSource = { id: sid, audio: audio === true, t: Date.now() };
}
function selectFilm() {
  if (!filmAlive()) throw new Error('no film');
  pendingSource = { film: true, t: Date.now() };
}

module.exports = { setupDisplayMedia, getSources, selectSource, selectFilm, PICK_TTL_MS };
