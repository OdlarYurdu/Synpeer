// Renderer-ə yalnız məhdud, yoxlanılan funksiyalar açılır (contextIsolation + sandbox)
'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  platform: process.platform,
  // Diaqnostika (yaddaşdakı jurnal) və avtomatik yeniləmə
  diag: {
    log: (text) => ipcRenderer.send('diag-log', String(text).slice(0, 400)),
    get: () => ipcRenderer.invoke('diag-get'),
    // Tam diaqnostika: saniyəlik media statistikası, hadisələr, hesabat, saxlama
    snap: (part) => ipcRenderer.send('diag-snap', part),
    event: (type, data) => ipcRenderer.send('diag-event', String(type), data),
    report: (maxSnapshots) => ipcRenderer.invoke('diag-report', Number.isInteger(maxSnapshots) ? maxSnapshots : undefined),
    live: () => ipcRenderer.invoke('diag-live'),
    opts: (o) => ipcRenderer.invoke('diag-opts', { deep: o?.deep === true, signIn: o?.signIn === true }),
    ping: () => ipcRenderer.invoke('diag-ping'),
    gpuReport: (enc, dec) => ipcRenderer.invoke('gpu-report', enc === true, dec === true),
    gpuMode: (mode) => ipcRenderer.invoke('gpu-mode', String(mode)),
    gpuBoost: () => ipcRenderer.invoke('gpu-boost'),
    onGpuSuggest: (cb) => { ipcRenderer.on('gpu-suggest', (_e, g) => cb(g)); },
    save: (kind, content) => ipcRenderer.invoke('diag-save', String(kind), String(content)),
  },
  update: {
    state: () => ipcRenderer.invoke('update-state'),
    check: () => ipcRenderer.invoke('update-check'),
    install: () => ipcRenderer.invoke('update-install'),
    onState: (cb) => { ipcRenderer.on('update-state', (_e, s) => cb(s)); },
  },
  getSources: () => ipcRenderer.invoke('get-sources'),
  selectSource: (id, audio) => ipcRenderer.invoke('select-source', id, audio),
  // Birgə izləmə: sayt pəncərənin içində birbaşa açılır, pleyer ortaq vaxta bağlanır
  watch: {
    open: (url) => ipcRenderer.invoke('watch-open', String(url)),
    ping: () => ipcRenderer.invoke('watch-ping'),
    set: (key, t, free) => ipcRenderer.invoke('watch-set', String(key), t, free === true),
    onSide: (cb) => { ipcRenderer.on('watch-side', (_e, s) => cb(s)); },
    onAct: (cb) => { ipcRenderer.on('watch-act', (_e, a) => cb(a)); },
    onNav: (cb) => { ipcRenderer.on('watch-nav', (_e, n) => cb(n)); },
    onInput: (cb) => { ipcRenderer.on('watch-input', () => cb()); },
    onClosed: (cb) => { ipcRenderer.on('watch-closed', () => cb()); },
    onBlocked: (cb) => { ipcRenderer.on('watch-blocked', () => cb()); },
    onEsc: (cb) => { ipcRenderer.on('watch-esc', () => cb()); },
  },
  // Ekran şəkli: görüntünün PNG-si gedir, yerini və adını main seçir
  shot: {
    save: (png) => ipcRenderer.invoke('shot-save', png),
    view: () => ipcRenderer.invoke('shot-view'),
    show: () => ipcRenderer.invoke('shot-show'),
  },
  // Kino brauzeri
  film: {
    open: (url, hd) => ipcRenderer.invoke('film-open', String(url), typeof hd === 'boolean' ? hd : undefined),
    nav: (action) => ipcRenderer.invoke('film-nav', String(action)),
    select: () => ipcRenderer.invoke('film-select'),
    hold: () => ipcRenderer.invoke('film-hold'),
    state: () => ipcRenderer.invoke('film-state'),
    adblock: (on) => ipcRenderer.invoke('film-adblock', on === true),
    media: (action, value) => ipcRenderer.invoke('film-media', String(action), value === undefined ? undefined : Number(value)),
    onMedia: (cb) => { ipcRenderer.on('film-media', (_e, s) => cb(s)); },
    onHeal: (cb) => { ipcRenderer.on('film-heal', (_e, s) => cb(s)); },
    input: (ev) => ipcRenderer.send('film-input', ev),
    onState: (cb) => { ipcRenderer.on('film-state', (_e, s) => cb(s)); },
  },
});
