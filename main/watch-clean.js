// Synpeer — Birgə izləmə: tətbiq ↔ pleyer çərçivəsi mesajlarının yoxlanması (təmiz funksiyalar; testlərdəki simulyasiya da
// məhz bunlardan keçir ki, bir tərəfin göndərdiyi, o biri tərəfin isə atdığı sahə gizli qalmasın)
'use strict';
const num = (x) => typeof x === 'number' && Number.isFinite(x);

// Tətbiqdən pleyerə əmr: { v, play, pos, at, d, vol }; null — pleyer sərbəstdir; səhv əmr — xəta
function cleanTarget(t) {
  if (t === null) return null;
  if (!(t && Number.isInteger(t.v) && typeof t.play === 'boolean' && num(t.pos) && num(t.at) && num(t.d) && num(t.vol))) throw new Error('bad target');
  return { v: t.v, play: t.play, pos: t.pos, at: t.at, d: t.d, vol: t.vol };
}
// Pleyerin vəziyyəti
function cleanState(s) {
  if (!s || typeof s !== 'object') return null;
  const out = {};
  for (const k of ['v', 't', 'd', 'rs', 'ahead', 'e', 'rate', 'n']) out[k] = num(s[k]) ? s[k] : null;
  return { ...out, ad: s.ad === true, busy: s.busy === true };
}
// İstifadəçinin saytın pleyerindəki hərəkəti
const cleanAct = (a) => (['play', 'pause', 'seek'].includes(a?.a) && num(a.pos) ? { a: a.a, pos: a.pos } : null);

module.exports = { cleanTarget, cleanState, cleanAct };
