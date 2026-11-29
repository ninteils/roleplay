// Главный процесс: окно, встроенные страницы Grok и Perchance, связь между ними
const { app, BrowserWindow, WebContentsView, ipcMain, shell, Menu, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { pathToFileURL } = require('url');
const { Storage } = require('./storage');
const { Perchance } = require('./perchance');
const i18n = require('./i18n');

// язык системы (после app ready): список предпочитаемых языков Windows и язык интерфейса
const systemLang = () => {
  let list = [];
  try { list = app.getPreferredSystemLanguages(); } catch { /* старый Electron */ }
  return i18n.detect([...list, app.getLocale()]);
};

// Где хранить данные пользователя (вход в Grok и Perchance, чаты, картинки, настройки, журнал).
// Всегда сами, без участия пользователя:
//  • обычно — папка data рядом с Roleplay.exe, программа создаёт её при первом запуске.
//    В выкладываемом архиве её нет, поэтому новая версия, распакованная поверх старой,
//    её не трогает;
//  • если там писать нельзя (Program Files, флешка только для чтения и т. п.) —
//    личная папка %APPDATA%\Roleplay, с одним предупреждением;
//  • если программу запустили прямо из архива (Windows распаковывает её во временную папку,
//    которая потом стирается) — просим сначала распаковать архив и ничего не сохраняем.
// RP_DATA_DIR и RP_GROK_URL нужны только для проверки программы на тестовой странице
const APP_DIR = app.isPackaged ? path.dirname(process.execPath) : path.join(__dirname, '..');
const LOCAL_DIR = path.join(APP_DIR, 'data');
const APPDATA_DIR = path.join(app.getPath('appData'), 'Roleplay');

function canWrite(dir) {
  const probe = path.join(dir, `.write-test-${process.pid}`);
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(probe, '');
    fs.unlinkSync(probe);
    return true;
  } catch {
    return false;
  }
}
function insideTemp(dir) {
  const norm = (p) => path.resolve(p).toLowerCase().replace(/[\\/]+$/, '') + path.sep;
  try { return norm(dir).startsWith(norm(fs.realpathSync(os.tmpdir()))) || norm(dir).startsWith(norm(os.tmpdir())); } catch { return false; }
}

if (app.isPackaged && !process.env.RP_DATA_DIR && insideTemp(APP_DIR)) {
  app.setPath('userData', path.join(os.tmpdir(), 'Roleplay-unpack-first')); // ничего не пишем в настоящие папки
  app.whenReady().then(() => {
    const L = systemLang();
    dialog.showMessageBoxSync({
      type: 'warning',
      title: i18n.t(L, 'app.name'),
      message: i18n.t(L, 'main.unpack.msg'),
      detail: i18n.t(L, 'main.unpack.detail'),
    });
    app.quit();
  });
  return; // дальше ничего не запускаем
}

let DATA = LOCAL_DIR;
let dataMode = 'local';     // local | appdata | test
let dataWarning = false;    // рядом с программой писать нельзя — данные ушли в %APPDATA%\Roleplay
if (process.env.RP_DATA_DIR) {
  DATA = process.env.RP_DATA_DIR;
  dataMode = 'test';
} else if (!canWrite(LOCAL_DIR)) {
  DATA = APPDATA_DIR;
  dataMode = 'appdata';
  dataWarning = true;
}
app.setPath('userData', path.join(DATA, 'profile'));

// Памятка внутри папки с данными — чтобы её случайно не отправили другу вместе с программой.
// Текст — на языке программы и по-английски (имя файла английское, его поймут везде).
function writeMemo() {
  try {
    const memo = path.join(DATA, 'DO NOT SHARE THIS FOLDER.txt');
    if (dataMode === 'test' || fs.existsSync(memo)) return;
    const parts = [i18n.t(LANG, 'main.memo')];
    if (LANG !== 'en') parts.push(i18n.t('en', 'main.memo'));
    fs.writeFileSync(memo, '\uFEFF' + parts.join('\n\n----------\n\n').replace(/\n/g, '\r\n') + '\r\n', 'utf8');
  } catch { /* не страшно */ }
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

const TOOLBAR_H = 48;
const PANEL_W = 340;
const GROK_URL = process.env.RP_GROK_URL || 'https://grok.com/';
// «Поддержать автора»: те же адреса, что в QR-кодах src/assets/donate-qr*.svg
const DONATE_URLS = {
  boosty: 'https://boosty.to/alatreon/donate',
  da: 'https://www.donationalerts.com/r/ninteils',
};
const ICON = path.join(__dirname, 'assets', 'icon.ico');
const BG = '#0e0f11';      // фон окна (как в shell.html)
const BAR_BG = '#131417';  // фон верхней панели — под ним же кнопки окна

const storage = new Storage(DATA);

// Язык программы: выбранный в настройках или язык системы. Узнаём после app ready.
let LANG = storage.settings.lang || 'en';
const T = (key, vars) => i18n.t(LANG, key, vars);
function refreshLang() {
  LANG = storage.settings.lang || systemLang();
}
// слово-запрос: своё из настроек или «промт» на языке программы
const requestWord = () => storage.settings.requestText || T('req.word');

let win = null;
let grokView = null;
let perView = null;
let perchance = null;
let perchanceShown = false;
let perOptions = null;
let currentChatId = null;
let notice = null;
const candidates = new Map(); // id -> {mime, bytes}
let candSeq = 0;

const logFile = path.join(DATA, 'log.txt');
// журнал не растёт бесконечно: больше 5 МБ — старый откладывается в log.old.txt
try {
  if (fs.statSync(logFile).size > 5 * 1024 * 1024) fs.renameSync(logFile, path.join(DATA, 'log.old.txt'));
} catch { /* журнала ещё нет */ }
function log(...args) {
  const line = `[${new Date().toISOString()}] ${args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')}\n`;
  try { fs.appendFileSync(logFile, line); } catch { /* ignore */ }
}
log('start', { version: app.getVersion(), dataMode });

// ---------- раскладка окна ----------
function layout() {
  if (!win || win.isDestroyed()) return;
  const [w, h] = win.getContentSize();
  const panel = storage.settings.panelOpen ? PANEL_W : 0;
  const area = { x: 0, y: TOOLBAR_H, width: Math.max(300, w - panel), height: Math.max(200, h - TOOLBAR_H) };
  grokView.setBounds(area);
  // Скрытый Perchance лежит под Grok и «высокий», чтобы все картинки считались видимыми
  perView.setBounds(perchanceShown ? area : { ...area, height: Math.max(area.height, 2400) });
}

function setPerchanceShown(show) {
  perchanceShown = !!show;
  win.contentView.addChildView(perchanceShown ? perView : grokView); // повторное добавление поднимает вид наверх
  if (!perchanceShown) notice = null;
  layout();
  pushState();
}

// ---------- связь с верхней панелью ----------
function sendShell(channel, data) {
  if (win && !win.isDestroyed()) win.webContents.send('shell:' + channel, data);
}

function shellState() {
  return {
    lang: LANG,
    langs: i18n.LANGS,
    t: i18n.dict(LANG),
    requestWord: requestWord(),
    dataDir: DATA,
    dataMode,
    settings: storage.settings,
    options: perOptions,
    perchanceShown,
    notice,
    chatId: currentChatId,
  };
}

function pushState() {
  sendShell('state', shellState());
}

// Настройки для страницы Grok: со словом-запросом, строками языка и словами-запросами всех языков
// (по ним узнаются служебные сообщения, даже если язык программы потом поменяли)
function grokSettings() {
  return {
    ...storage.settings,
    requestText: requestWord(),
    lang: LANG,
    t: i18n.dict(LANG),
    reqWords: i18n.allValues('req.word'),
  };
}
function pushGrokSettings() {
  if (grokView && !grokView.webContents.isDestroyed()) grokView.webContents.send('rp:settings', grokSettings());
}

function galleryFor(chatId) {
  if (!chatId) return { chatId: null, scenes: [] };
  const chat = storage.getChat(chatId);
  return {
    chatId,
    scenes: (chat.scenes || []).map((s) => ({
      id: s.id,
      n: s.n,
      preview: s.preview,
      prompt: s.prompt,
      pinned: (s.pinned || []).map((p) => pathToFileURL(storage.imagePath(chatId, p.file)).href),
    })),
  };
}

function triggerPicture() {
  if (perchanceShown) {
    if (perchance.busy) {
      // Perchance ждёт проверку — не прячем его страницу
      sendShell('status', { text: T('main.perVerify'), kind: 'warn' });
      return;
    }
    setPerchanceShown(false);
  }
  grokView.webContents.send('rp:trigger');
  grokView.webContents.focus();
}

function hotkeys(wc) {
  wc.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    if (input.control && !input.alt && !input.shift && input.code === 'KeyG') {
      e.preventDefault();
      triggerPicture();
    } else if (input.key === 'F5' && !input.control) {
      e.preventDefault();
      (perchanceShown ? perView : grokView).webContents.reload();
    } else if (input.control && input.shift && input.code === 'KeyI') {
      e.preventDefault();
      (perchanceShown ? perView : grokView).webContents.openDevTools({ mode: 'detach' });
    } else if (input.key === 'Escape' && perchanceShown) {
      setPerchanceShown(false);
    }
  });
}

async function loadPerchanceOptions() {
  for (let i = 0; i < 5; i++) {
    try {
      perOptions = await perchance.options();
      pushState();
      return;
    } catch (e) {
      log('options failed', String(e && e.message || e));
    }
  }
}

// ---------- создание окна ----------
function createWindow() {
  win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 960,
    minHeight: 540,
    backgroundColor: BG,
    title: T('app.name'),
    icon: ICON,
    show: false,
    // верхняя панель программы и есть заголовок окна; кнопки «свернуть/развернуть/закрыть» — поверх её правого края
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: BAR_BG, symbolColor: '#a3a6ad', height: TOOLBAR_H - 1 },
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload-shell.js'),
      contextIsolation: true,
    },
  });
  Menu.setApplicationMenu(null);
  // окно показываем, когда панель уже нарисована (без белой вспышки); запасной таймер — на всякий случай
  const showWin = () => {
    if (!win || win.isDestroyed() || win.isVisible()) return;
    win.show();
    // предупреждаем один раз для каждого места, где лежит программа, а не при каждом запуске
    const marker = path.join(APPDATA_DIR, 'notice-shown.txt');
    let shown = '';
    try { shown = fs.readFileSync(marker, 'utf8'); } catch { /* ещё не показывали */ }
    if (dataWarning && shown !== LOCAL_DIR) {
      try { fs.writeFileSync(marker, LOCAL_DIR, 'utf8'); } catch { /* не страшно */ }
      dialog.showMessageBox(win, {
        type: 'info',
        title: T('app.name'),
        message: T('main.fallback.msg'),
        detail: T('main.fallback.detail', { appDir: APP_DIR, dataDir: APPDATA_DIR }),
      }).catch(() => {});
    }
  };
  win.once('ready-to-show', showWin);
  setTimeout(showWin, 4000);
  win.loadFile(path.join(__dirname, 'shell.html'));

  perView = new WebContentsView({
    webPreferences: { partition: 'persist:perchance', backgroundThrottling: false, contextIsolation: true },
  });
  grokView = new WebContentsView({
    webPreferences: {
      partition: 'persist:grok',
      preload: path.join(__dirname, 'preload-grok.js'),
      contextIsolation: true,
      backgroundThrottling: false,
    },
  });
  perView.setBackgroundColor('#ffffff');
  grokView.setBackgroundColor(BG);
  win.contentView.addChildView(perView);
  win.contentView.addChildView(grokView);

  perchance = new Perchance(perView, {
    log,
    t: T,
    needUser: () => {
      notice = T('main.perNotice');
      setPerchanceShown(true);
    },
    doneUser: () => { if (perchanceShown) setPerchanceShown(false); },
  });

  // Grok: ссылки наружу — в обычный браузер, окна входа — внутри программы
  const AUTH_HOSTS = /(^|\.)(x\.ai|x\.com|twitter\.com|google\.com|apple\.com|microsoftonline\.com|live\.com)$/i;
  grokView.webContents.setWindowOpenHandler(({ url }) => {
    let host = '';
    try { host = new URL(url).hostname; } catch { /* ignore */ }
    if (/(^|\.)grok\.com$/i.test(host)) {
      grokView.webContents.loadURL(url);
      return { action: 'deny' };
    }
    if (url === 'about:blank' || AUTH_HOSTS.test(host)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          parent: win, width: 520, height: 720, autoHideMenuBar: true, icon: ICON,
          webPreferences: { partition: 'persist:grok' },
        },
      };
    }
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  perView.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  const css = fs.readFileSync(path.join(__dirname, 'grok-inject.css'), 'utf8');
  grokView.webContents.on('dom-ready', () => { grokView.webContents.insertCSS(css).catch(() => {}); });
  perView.webContents.on('did-finish-load', () => { setTimeout(loadPerchanceOptions, 1500); });

  for (const wc of [win.webContents, grokView.webContents, perView.webContents]) hotkeys(wc);

  for (const ev of ['resize', 'maximize', 'unmaximize', 'restore', 'enter-full-screen', 'leave-full-screen']) win.on(ev, layout);
  win.webContents.on('did-finish-load', () => { layout(); pushState(); });
  win.on('closed', () => { win = null; });

  grokView.webContents.loadURL(GROK_URL);
  perchance.load();
  layout();
}

// ---------- сообщения от верхней панели ----------
ipcMain.handle('shell:getState', () => shellState());
ipcMain.handle('shell:getGallery', () => galleryFor(currentChatId));
ipcMain.on('shell:trigger', () => triggerPicture());
ipcMain.handle('shell:setSetting', (e, key, value) => {
  storage.setSetting(key, value);
  if (key === 'panelOpen') layout();
  if (key === 'lang') {
    refreshLang();
    if (win && !win.isDestroyed()) win.setTitle(T('app.name'));
    log('language', LANG);
  }
  pushGrokSettings();
  return shellState();
});
ipcMain.handle('shell:applyRecommended', () => {
  storage.applyRecommended(LANG);
  pushGrokSettings();
  return shellState();
});
ipcMain.on('shell:togglePerchance', () => setPerchanceShown(!perchanceShown));
ipcMain.on('shell:openFolder', () => {
  shell.openPath(currentChatId ? storage.chatImagesDir(currentChatId) : storage.imagesDir);
});
// адреса зашиты здесь, панель только называет сервис — чужую ссылку так в браузер не отправить
ipcMain.on('shell:donate', (e, which) => {
  const url = Object.prototype.hasOwnProperty.call(DONATE_URLS, which) ? DONATE_URLS[which] : DONATE_URLS.boosty;
  if (win && e.sender === win.webContents) shell.openExternal(url).catch(() => {});
});
ipcMain.on('shell:reloadGrok', () => grokView.webContents.reload());
ipcMain.on('shell:reloadPerchance', () => { perOptions = null; pushState(); perView.webContents.reload(); });
ipcMain.on('shell:scrollTo', (e, sceneId) => {
  if (perchanceShown) setPerchanceShown(false);
  grokView.webContents.send('rp:scrollTo', sceneId);
});

// ---------- сообщения от страницы Grok ----------
const fromGrok = (e) => grokView && e.sender === grokView.webContents;

ipcMain.handle('rp:getSettings', () => grokSettings());

ipcMain.handle('rp:getChat', (e, chatId) => {
  if (!fromGrok(e)) return null;
  currentChatId = chatId || null;
  pushState();
  sendShell('gallery', galleryFor(currentChatId));
  return chatId ? storage.getChat(chatId) : null;
});

ipcMain.handle('rp:saveChat', (e, chatId, data) => {
  if (!fromGrok(e) || !chatId) return false;
  storage.saveChat(chatId, data);
  if (chatId === currentChatId) sendShell('gallery', galleryFor(chatId));
  return true;
});

ipcMain.handle('rp:readImage', (e, chatId, file) => {
  if (!fromGrok(e)) return null;
  try { return storage.readImage(chatId, file); } catch { return null; }
});

ipcMain.handle('rp:insertText', (e, text) => {
  if (!fromGrok(e)) return false;
  grokView.webContents.focus();
  grokView.webContents.insertText(String(text));
  return true;
});

ipcMain.handle('rp:pressEnter', (e) => {
  if (!fromGrok(e)) return false;
  const wc = grokView.webContents;
  wc.focus();
  wc.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' });
  wc.sendInputEvent({ type: 'char', keyCode: '\r' });
  wc.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' });
  return true;
});

ipcMain.handle('rp:generate', async (e, { prompt }) => {
  if (!fromGrok(e)) return [];
  log('generate', { prompt: String(prompt).slice(0, 300), settings: storage.settings });
  sendShell('status', { text: T('main.drawing'), kind: 'busy' });
  try {
    const images = await perchance.generate(String(prompt), storage.settings, (done, total) => {
      grokView.webContents.send('rp:progress', { done, total });
      sendShell('status', { text: T('main.drawingN', { done, total }), kind: 'busy' });
    });
    sendShell('status', { text: T('main.done', { n: images.length }), kind: 'ok' });
    return images.map((img) => {
      const id = 'c' + (++candSeq);
      candidates.set(id, img);
      while (candidates.size > 96) candidates.delete(candidates.keys().next().value);
      return { id, mime: img.mime, bytes: img.bytes };
    });
  } catch (err) {
    const msg = String(err && err.message || err);
    log('generate failed', msg);
    sendShell('status', { text: msg, kind: 'error' });
    throw new Error(msg);
  }
});

ipcMain.handle('rp:pin', (e, { chatId, sceneN, ids }) => {
  if (!fromGrok(e)) return [];
  return (ids || []).map((id) => {
    const c = candidates.get(id);
    if (!c) return null;
    candidates.delete(id);
    return storage.saveImage(chatId, sceneN, c.bytes, c.mime);
  });
});

ipcMain.handle('rp:dropCandidates', (e, ids) => {
  if (!fromGrok(e)) return false;
  for (const id of ids || []) candidates.delete(id);
  return true;
});

ipcMain.handle('rp:unpin', (e, chatId, file) => {
  if (!fromGrok(e)) return false;
  storage.unpinImage(chatId, file);
  return true;
});

ipcMain.on('rp:status', (e, status) => {
  if (fromGrok(e)) sendShell('status', status);
});

ipcMain.on('rp:log', (e, ...args) => {
  if (fromGrok(e)) log('[grok]', ...args);
});

// ---------- запуск ----------
app.on('second-instance', () => {
  if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
});

app.whenReady().then(() => {
  refreshLang();
  log('language', LANG);
  writeMemo();
  createWindow();
});
app.on('window-all-closed', () => app.quit());
