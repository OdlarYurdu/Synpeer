// Synpeer — Main prosesin ortaq vəziyyəti: əsas pəncərə və Kino brauzeri pəncərəsi
'use strict';

const S = {
  win: null, // tətbiq pəncərəsi
  film: null, // Kino brauzeri (gizli işləyir, görüntüsü səhnəyə tutulur)
  filmFrom: '', // Kino-da açılan (açılmış) səhifənin ünvanı: ev şəbəkəsinə yönləndirmə yoxlanışı üçün
  filmView: false, // Birgə izləmə: Kino ayrıca pəncərə deyil, tətbiq pəncərəsinin içindəki <webview>-dur
  page: 0, // tətbiq səhifəsinin neçənci yüklənməsidir: gözləmə zamanı yenilənibsə, köhnə istək icra olunmur
  quitting: false,
};
const winAlive = () => !!S.win && !S.win.isDestroyed();
const filmAlive = () => !!S.film && !S.film.isDestroyed();
const isFilm = (wc) => filmAlive() && wc === S.film.webContents;
// Tətbiq pəncərəsinə xəbər (pəncərə bağlanıbsa — heç nə)
function toWin(channel, payload) {
  if (winAlive()) S.win.webContents.send(channel, payload);
}

module.exports = { S, winAlive, filmAlive, isFilm, toWin };
