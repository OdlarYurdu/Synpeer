// Synpeer — Tətbiq fayllarının yolları (main/ qovluğundan bir səviyyə yuxarı = layihənin kökü)
'use strict';
const path = require('path');

const ROOT = path.join(__dirname, '..');
module.exports = {
  ROOT,
  INDEX_PATH: path.join(ROOT, 'src', 'index.html'),
  PRELOAD: path.join(ROOT, 'preload.js'),
  FILM_GUARD: path.join(ROOT, 'film-guard.js'),
  FILM_SYNC: path.join(ROOT, 'film-sync.js'),
  ICON: path.join(ROOT, 'build', 'icon.png'),
};
