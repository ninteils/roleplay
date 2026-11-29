// Работает внутри страницы grok.com: находит сообщения, просит промт,
// показывает картинки под сценой, закрепляет выбранные, сворачивает служебные сообщения,
// ставит кнопку «Картинка» под ответом Grok и (по желанию) делает картинку после каждого ответа.
const { ipcRenderer, webFrame } = require('electron');

// Пока программа держит позицию чтения (атрибут data-rp-hold), сама страница Grok
// не может прокручивать ленту. Работает в «главном мире» страницы и затрагивает только
// вызовы Grok: прокрутка программы и ваша прокрутка колёсиком не блокируются.
// Каждую такую попытку Grok мы не просто глушим, а отвечаем ему так, как ответил бы человек:
// «чуть прокрутил колёсиком вверх». Тогда Grok сам отменяет переход вниз и «отпускает» ленту
// (его логика: прокрутка вверх пользователем = перестать прилипать к низу), и после снятия
// защиты ему нечего «досылать».
const SCROLL_GUARD = `(() => {
  if (window.__rpScrollGuard) return;
  window.__rpScrollGuard = 1;
  const SC = '[data-testid="chat-transcript-scroller"]';
  const held = () => !!document.documentElement && document.documentElement.hasAttribute('data-rp-hold');
  const isT = (el) => !!el && el.nodeType === 1 && typeof el.matches === 'function' && el.matches(SC);
  const EP = Element.prototype;
  const d = Object.getOwnPropertyDescriptor(EP, 'scrollTop');
  let lastNudge = 0;
  const nudge = (sc) => {
    if (!sc) return;
    const now = performance.now();
    if (now - lastNudge < 150) return;
    lastNudge = now;
    setTimeout(() => {
      try { sc.dispatchEvent(new WheelEvent('wheel', { deltaY: -1, deltaMode: 0, bubbles: true, cancelable: true })); } catch (e) {}
      const cur = d.get.call(sc);
      if (cur >= 1) d.set.call(sc, cur - 1);
    }, 0);
  };
  if (d && d.set) Object.defineProperty(EP, 'scrollTop', { configurable: true, enumerable: d.enumerable, get: d.get,
    set(v) { if (held() && isT(this)) { nudge(this); return; } d.set.call(this, v); } });
  for (const n of ['scrollTo', 'scroll', 'scrollBy']) {
    const o = EP[n];
    if (typeof o === 'function') EP[n] = function () { if (held() && isT(this)) { nudge(this); return; } return o.apply(this, arguments); };
  }
  for (const n of ['scrollIntoView', 'scrollIntoViewIfNeeded']) {
    const o = EP[n];
    if (typeof o === 'function') EP[n] = function () {
      const sc = held() && typeof this.closest === 'function' ? this.closest(SC) : null;
      if (sc) { nudge(sc); return; }
      return o.apply(this, arguments);
    };
  }
})()`;
try { webFrame.executeJavaScript(SCROLL_GUARD).catch(() => {}); } catch { /* ignore */ }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rlog = (...a) => { try { ipcRenderer.send('rp:log', ...a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x)))); } catch { /* ignore */ } };
const status = (text, kind = '') => ipcRenderer.send('rp:status', { text, kind });
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cleanErr = (e) => String((e && e.message) || e || T('g.error')).replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '');

// Иконки (тот же набор линий, что в верхней панели программы)
const ICONS = {
  pic: '<path d="M13 4H6.5A2.5 2.5 0 0 0 4 6.5v11A2.5 2.5 0 0 0 6.5 20h11a2.5 2.5 0 0 0 2.5-2.5V11"/><circle cx="9" cy="10" r="1.5"/><path d="M20 15.5l-3.6-3.6a1.5 1.5 0 0 0-2.1 0L6.5 19.7"/><path d="M18 2.5v5M15.5 5h5"/>',
  scene: '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M7.5 4.5v15M16.5 4.5v15M3.5 9.5h4M3.5 14.5h4M16.5 9.5h4M16.5 14.5h4"/>',
  check: '<path d="M5 12.5l4.2 4.2L19 7"/>',
  expand: '<path d="M14 4h6v6M10 20H4v-6M20 4l-6.5 6.5M4 20l6.5-6.5"/>',
  refresh: '<path d="M19.5 12a7.5 7.5 0 0 1-13.4 4.6M4.5 12a7.5 7.5 0 0 1 13.4-4.6"/><path d="M18.5 3.5v4.2h-4.2M5.5 20.5v-4.2h4.2"/>',
  pin: '<path d="M12 16.5V21"/><path d="M8.5 3.5h7l-1 5.5 3 3v2.5h-11V12l3-3z"/>',
  x: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  chevR: '<path d="M9.5 6l6 6-6 6"/>',
  chevL: '<path d="M14.5 6l-6 6 6 6"/>',
  down: '<path d="M12 5v13.5M6.5 13l5.5 5.5 5.5-5.5"/>',
  alert: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.8v4.7M12 16.2h.01"/>',
};
const ic = (name) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;

let settings = { requestText: 'prompt', promptWishes: '', promptAvoid: '', collapseService: true, autoPicture: false, t: {}, reqWords: [] };
// строки на языке программы (главный процесс присылает их вместе с настройками)
const T = (key, vars) => {
  const str = (settings.t && settings.t[key]) || key;
  return vars ? str.replace(/\{(\w+)\}/g, (m, k) => (vars[k] != null ? String(vars[k]) : m)) : str;
};
let chatId = null;
let chat = null;              // { chatId, scenes: [...] }
let flowBusy = false;         // идёт разговор с Grok за промтом
let follow = null;            // id сцены, к картинкам которой прокрутим в конце (ручной запуск)
let hold = null;              // { el, fp, top, sceneId } — сообщение, которое держим на месте экрана
let userAt = 0;               // когда пользователь сам последний раз листал
let pill = null;              // плашка «↓ Картинки готовы»
let sentSinceOpen = false;    // пользователь что-то отправил в этом чате после открытия
let lastAutoAt = 0;
let genChain = Promise.resolve();
let genSceneId = null;
const hosts = new Map();      // sceneId -> блок с картинками
const ui = new Map();         // sceneId -> состояние блока
const openSvc = new Set();    // развёрнутые служебные сообщения
const imgEls = new Map();     // url -> <img> (чтобы не перерисовывать картинки)
const oldFps = new Set();     // сообщения, которые уже были в чате при открытии
const autoDone = new Set();   // ответы, для которых авто-картинка уже запускалась
let bar = null;               // кнопка «Картинка» под ответом

// ---------------- поиск элементов страницы Grok ----------------
const MSG_SEL = '[data-testid="user-message"], [data-testid="assistant-message"], div.message-bubble';
const OUR = '.rp-host, .rp-svc, .rp-bar, .rp-lightbox, .rp-pill';
let selfSending = false;      // программа сама отправляет «промт»

function messages() {
  return [...document.querySelectorAll(MSG_SEL)].filter((el) => {
    if (el.closest(OUR)) return false;
    const up = el.parentElement && el.parentElement.closest(MSG_SEL);
    return !up;
  });
}

function roleOf(el) {
  const t = (el.getAttribute('data-testid') || '').toLowerCase();
  if (t.includes('user')) return 'user';
  if (t.includes('assistant') || t.includes('grok') || t.includes('bot')) return 'assistant';
  let p = el.parentElement;
  for (let i = 0; i < 3 && p; i++, p = p.parentElement) {
    const c = typeof p.className === 'string' ? p.className : '';
    if (/\bitems-end\b/.test(c)) return 'user';
    if (/\bitems-start\b/.test(c)) return 'assistant';
  }
  return 'assistant';
}

function textOf(el) {
  const c = el.cloneNode(true);
  c.querySelectorAll('.sr-only, [data-no-copy], button, svg, style, script, ' + OUR).forEach((n) => n.remove());
  return (c.textContent || '').replace(/\s+/g, ' ').trim();
}

const letters = (s) => (s || '').toLowerCase().replace(/[^\p{L}]+/gu, '');
function hash(s) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

// «Отпечаток» сообщения — по буквам его текста (цифры и знаки не учитываются)
const fpCache = new WeakMap();
// когда текст сообщения впервые стал именно таким: Grok в длинном чате пересоздаёт
// строки при прокрутке, и новый элемент с тем же текстом не должен считаться «только что изменённым»
const textSince = new Map();
function fp(el) {
  const len = (el.textContent || '').length;
  const c = fpCache.get(el);
  if (c && c.len === len) return c.fp;
  const T = textOf(el);
  const L = letters(T);
  const v = L ? hash(L.slice(0, 400)) + '.' + Math.min(L.length, 400) : '';
  const full = hash(L) + '.' + L.length + '.' + T.length;
  if (!textSince.has(full)) {
    textSince.set(full, Date.now());
    if (textSince.size > 3000) textSince.delete(textSince.keys().next().value);
  }
  fpCache.set(el, { len, fp: v, letters: L.slice(0, 120), total: L.length, full });
  return v;
}

// Что программа пишет Grok: «промт» + наставления и запреты из настроек
function composeRequest() {
  const base = (settings.requestText || 'prompt').trim();
  const one = (s) => String(s || '').trim().replace(/\s+/g, ' ');
  const parts = [];
  if (one(settings.promptWishes)) parts.push(T('req.wishes') + ': ' + one(settings.promptWishes));
  if (one(settings.promptAvoid)) parts.push(T('req.avoid') + ': ' + one(settings.promptAvoid));
  return parts.length ? `${base} (${parts.join('; ')})` : base;
}
// сколько мс текст сообщения не менялся
const quietFor = (el) => { fp(el); const c = fpCache.get(el); const t = c && textSince.get(c.full); return t ? Date.now() - t : 0; };

function findEditor() {
  return document.querySelector('form .ProseMirror[contenteditable="true"]')
    || document.querySelector('.ProseMirror[contenteditable="true"]')
    || document.querySelector('[data-testid="chat-input"] [contenteditable="true"], [data-testid="chat-input"][contenteditable="true"]')
    || document.querySelector('form [contenteditable="true"]')
    || document.querySelector('form textarea');
}
const editorText = (ed) => ((ed.tagName === 'TEXTAREA' ? ed.value : ed.innerText) || '').trim();

const STOP_SEL = ['stop', 'останов', 'прерв', 'зупин', 'arrêt', 'detener', 'interromp', 'parar', 'zatrzym', 'durdur', '停止', '중지']
  .map((w) => `button[aria-label*="${w}" i]`).concat('button[data-testid*="stop" i]').join(', ');
function isStreaming() {
  const ed = findEditor();
  const scope = (ed && ed.closest('form')) || document;
  return !!scope.querySelector(STOP_SEL);
}

async function waitFor(fn, timeout, step = 250) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const v = fn();
    if (v) return v;
    await sleep(step);
  }
  return null;
}

function chatIdFromUrl() {
  const m = location.pathname.match(/\/(?:c|chat)\/([A-Za-z0-9_-]{6,})/);
  return m ? m[1] : null;
}

function scroller() {
  const s = document.querySelector('[data-testid="chat-transcript-scroller"]');
  if (s) return s;
  const m = messages()[0];
  for (let p = m && m.parentElement; p && p !== document.body; p = p.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(p).overflowY) && p.scrollHeight > p.clientHeight + 4) return p;
  }
  return document.scrollingElement;
}
function boxOf(sc) {
  if (sc === document.scrollingElement || sc === document.body) return { top: 0, bottom: innerHeight, height: innerHeight, left: 0, width: innerWidth };
  return sc.getBoundingClientRect();
}

function hostVisible(sceneId) {
  const h = hosts.get(sceneId);
  const sc = scroller();
  if (!h || !h.isConnected || !sc) return false;
  const r = h.getBoundingClientRect();
  const b = boxOf(sc);
  return r.top < b.bottom - 60 && r.bottom > b.top + 60;
}

// Плашка «↓ Картинки готовы» — когда картинки появились ниже того, что вы читаете
function hidePill() {
  if (pill) { pill.remove(); pill = null; }
}
function showPill(scene) {
  hidePill();
  const sc = scroller();
  if (!sc) return;
  const b = boxOf(sc);
  const ed = findEditor();
  const form = ed && ed.closest('form');
  const fr = form ? form.getBoundingClientRect() : null;
  pill = document.createElement('div');
  pill.className = 'rp-pill';
  pill.dataset.scene = scene.id;
  pill.innerHTML = `${ic('down')}<span>${esc(T('g.pill'))}</span><span class="rp-pill-sub">${esc(T('g.pillScene', { n: scene.n }))}</span>`;
  pill.style.bottom = (fr ? Math.max(16, innerHeight - fr.top + 12) : 120) + 'px';
  pill.style.left = Math.round(b.left + b.width / 2) + 'px';
  pill.addEventListener('click', (e) => {
    e.stopPropagation();
    const id = pill.dataset.scene;
    hidePill();
    releaseHold();
    revealHost(id, true);
  });
  document.body.appendChild(pill);
}
function checkPill() {
  if (pill && hostVisible(pill.dataset.scene)) hidePill();
}

// ---------------- прокрутка без прыжков ----------------
// Держим сообщение, которое читает пользователь, на том же месте экрана
function setHoldFlag(on) {
  const r = document.documentElement;
  if (r) r.toggleAttribute('data-rp-hold', !!on);
}

function releaseHold() {
  hold = null;
  setHoldFlag(false);
}

// мгновенная прокрутка (без плавной анимации, даже если у ленты включена плавная)
function scrollInstant(sc, d) {
  try { sc.scrollTo({ top: sc.scrollTop + d, behavior: 'instant' }); } catch { sc.scrollTop += d; }
}

// Сказать Grok «пользователь чуть отлистал вверх»: он перестаёт прилипать к низу ленты
// и не тянет её вниз, пока вы сами не долистаете до конца.
function unpinGrok() {
  const sc = scroller();
  if (!sc || sc === document.scrollingElement) return;
  try { sc.dispatchEvent(new WheelEvent('wheel', { deltaY: -1, deltaMode: 0, bubbles: true, cancelable: true })); } catch { /* ignore */ }
  if (sc.scrollTop >= 1) scrollInstant(sc, -1);
}

// Удержание длится, пока вы сами что-нибудь не сделаете (колёсико, клавиши, клик вне картинок)
function holdPosition(el, sceneId) {
  const sc = scroller();
  if (!sc || !el) { releaseHold(); return; }
  hold = { el, fp: fp(el), sceneId, top: el.getBoundingClientRect().top - boxOf(sc).top, until: Date.now() + 3600000 };
  setHoldFlag(true);
  unpinGrok();
  hold.top = el.getBoundingClientRect().top - boxOf(sc).top;
}

function applyHold() {
  if (!hold) return;
  if (Date.now() > hold.until) { releaseHold(); return; }
  if (!hold.el.isConnected) {
    const again = messages().find((m) => fp(m) === hold.fp);
    if (!again) return;
    hold.el = again;
  }
  const sc = scroller();
  if (!sc) return;
  const d = hold.el.getBoundingClientRect().top - boxOf(sc).top - hold.top;
  if (Math.abs(d) > 1) scrollInstant(sc, d);
}

let keepDepth = 0;
function keepScroll(fn) {
  if (keepDepth) return fn();
  const sc = scroller();
  if (!sc) return fn();
  keepDepth++;
  try {
    const box = boxOf(sc);
    const atBottom = sc.scrollHeight - sc.scrollTop - sc.clientHeight < 30;
    const marks = [];
    for (const m of messages()) {
      if (m.closest('[data-rp-hidden]')) continue;
      const r = m.getBoundingClientRect();
      if (!r.height || r.bottom <= box.top + 4) continue;
      marks.push([m, r.top]);
      if (marks.length >= 4 || r.top > box.bottom) break;
    }
    fn();
    if (hold) { applyHold(); return; }
    if (atBottom) {
      // внизу чата небольшие добавки (кнопка) показываем, большие (картинки) — нет
      const delta = sc.scrollHeight - sc.clientHeight - sc.scrollTop;
      if (delta > 0 && delta <= 120) { scrollInstant(sc, delta); return; }
    }
    for (const [m, top0] of marks) {
      if (!m.isConnected || m.closest('[data-rp-hidden]')) continue;
      const d = m.getBoundingClientRect().top - top0;
      if (Math.abs(d) > 1) scrollInstant(sc, d);
      break;
    }
  } finally {
    keepDepth--;
  }
}

// Показать блок сцены целиком (или его верх, если он выше окна)
let lastReveal = 0;
function revealHost(sceneId, smooth) {
  const h = hosts.get(sceneId);
  const sc = scroller();
  if (!h || !h.isConnected || !sc) return;
  const r = h.getBoundingClientRect();
  const b = boxOf(sc);
  const room = b.bottom - b.top;
  let dy = 0;
  if (r.top < b.top + 8 || r.height > room - 24) dy = r.top - b.top - 12;
  else if (r.bottom > b.bottom - 8) dy = r.bottom - b.bottom + 16;
  if (Math.abs(dy) > 2) {
    lastReveal = Date.now();
    sc.scrollBy({ top: dy, behavior: smooth ? 'smooth' : 'auto' });
  }
}

// ---------------- отправка запроса и ожидание ответа ----------------
async function sendToGrok(text) {
  const ed = findEditor();
  if (!ed) throw new Error(T('g.err.noEditor'));
  if (editorText(ed)) throw new Error(T('g.err.editorBusy'));
  if (isStreaming()) throw new Error(T('g.err.streaming'));
  ed.focus();
  if (ed.tagName !== 'TEXTAREA') {
    const sel = window.getSelection();
    const r = document.createRange();
    r.selectNodeContents(ed);
    r.collapse(false);
    sel.removeAllRanges();
    sel.addRange(r);
  }
  try { document.execCommand('insertText', false, text); } catch { /* ignore */ }
  await sleep(200);
  if (!editorText(ed).includes(text.slice(0, 5))) {
    await ipcRenderer.invoke('rp:insertText', text);
    await sleep(300);
  }
  if (!editorText(ed)) throw new Error(T('g.err.typeFail'));
  await sleep(300);
  const form = ed.closest('form');
  const btn = (form && form.querySelector('button[type="submit"]')) || document.querySelector('button[data-testid="chat-submit"]');
  if (btn && btn.matches(STOP_SEL)) throw new Error(T('g.err.streaming'));
  selfSending = true;
  try {
    if (btn && !btn.disabled) btn.click();
    else await ipcRenderer.invoke('rp:pressEnter');
    await sleep(300);
  } finally {
    selfSending = false;
  }
}

// Новое сообщение: их стало больше, или последнее сообщение — другое
function newestAfter(role, prevCount, prevLastEl, prevLastFp) {
  const list = messages().filter((m) => roleOf(m) === role);
  const el = list[list.length - 1];
  if (!el) return null;
  if (list.length > prevCount) return el;
  if (el !== prevLastEl && fp(el) !== prevLastFp) return el;
  return null;
}

async function waitForReply(prevAsstCount, prevLastEl, prevLastFp) {
  const t0 = Date.now();
  let last = null;
  let lastChange = Date.now();
  while (Date.now() - t0 < 240000) {
    await sleep(500);
    const el = newestAfter('assistant', prevAsstCount, prevLastEl, prevLastFp);
    if (!el) continue;
    const t = el.textContent || '';
    if (t !== last) { last = t; lastChange = Date.now(); continue; }
    if (!t.trim()) continue;
    const quiet = Date.now() - lastChange;
    if (isStreaming()) { if (quiet > 30000) return el; continue; }
    if (el.querySelector('pre, code') ? quiet > 1500 : quiet > 6000) return el;
  }
  throw new Error(T('g.err.timeout'));
}

function extractPrompt(el) {
  const pick = (node) => {
    const c = node.cloneNode(true);
    c.querySelectorAll('button, .sr-only, [data-no-copy], svg').forEach((n) => n.remove());
    return (c.textContent || '').trim();
  };
  const tidy = (t) => t.replace(/^["'«“`]+|["'»”`]+$/g, '').replace(/[ \t]+\n/g, '\n').trim().slice(0, 3000);
  const pres = [...el.querySelectorAll('pre')];
  for (let i = pres.length - 1; i >= 0; i--) {
    const t = pick(pres[i].querySelector('code') || pres[i]);
    if (t.length > 3) return tidy(t);
  }
  const codes = [...el.querySelectorAll('code')].map(pick).filter((t) => t.length > 25).sort((a, b) => b.length - a.length);
  if (codes.length) return tidy(codes[0]);
  const quotes = [...el.querySelectorAll('blockquote')].map(pick).filter((t) => t.length > 25);
  if (quotes.length) return tidy(quotes[quotes.length - 1]);
  let t = textOf(el);
  const words = [...new Set(['prompt', 'промт', 'промпт', settings.requestText, ...(settings.reqWords || [])].filter(Boolean))]
    .map((w) => String(w).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const m = t.match(new RegExp(`(?:${words.join('|')})[^:：\\n]{0,30}[:：]\\s*([\\s\\S]+)$`, 'i'));
  if (m) t = m[1];
  return tidy(t);
}

// Убираем из промта то, что модели только мешает:
//  • «perfect hands», «5 fingers each», «natural anatomy», «no artifacts», «without extra fingers» —
//    упоминание рук/пальцев/артефактов в промте наоборот притягивает внимание модели к ним
//    (эти запреты стоят в негативном промте Perchance);
//  • слова «photorealistic/realistic photo» при рисованном стиле и «anime style» при фото-стиле.
function cleanPrompt(prompt) {
  const removed = [];
  const TARGET = /\b(hands?|fingers?|anatom(y|ical|ically)|limbs?|proportions?|artifacts?|deform\w*|mutat\w*|distort\w*)\b/i;
  const QUALITY = /\b(perfect|correct|proper|natural|realistic|accurate|anatomically|flawless|well[- ]?drawn|normal|good|clean|detailed)\b/i;
  const NEGATION = /^(no|without|not|never|avoid|zero)\b/i;
  const style = String(settings.artStyle || '');
  const drawn = /anime|manga|cartoon|comic|waifu|ghibli|pixel|drawn|sketch|illustration|painting|painterly|furry|pokemon|figurine|clay|crayon|pencil|watercolor|pulp|disney|yugioh|nihonga|tattoo|icon/i.test(style);
  const photo = /photo|cinematic/i.test(style);
  const parts = String(prompt).split(/\s*[,;]\s*|\.\s+(?=[A-Za-z])/).map((x) => x.trim()).filter(Boolean);
  const keep = [];
  for (let p of parts) {
    const quality = TARGET.test(p) && (QUALITY.test(p) || /\b(5|five)\b/i.test(p) || NEGATION.test(p));
    if (quality || /\bartifacts?\b/i.test(p) || (NEGATION.test(p) && /\b(extra|bad|blur\w*|watermark|text|ugly|low)\b/i.test(p))) {
      removed.push(p);
      continue;
    }
    if (drawn) p = p.replace(/\b(photo-?realistic|hyper-?realistic|ultra-?realistic|realistic photo(graph)?|raw photo|dslr|photograph of)\b/gi, '').trim();
    if (photo) p = p.replace(/\b(in\s+)?(anime|manga|cartoon)\s+(style|art)\b/gi, '').trim();
    if (p) keep.push(p);
  }
  return { prompt: keep.join(', ').replace(/\s{2,}/g, ' ').replace(/\.$/, ''), removed };
}

// ---------------- конец ленты ----------------
// В длинном чате Grok держит в странице только строки возле экрана ([data-plane-row]).
// Если вы отлистали вверх, «последнее сообщение в странице» — старое, а не последний ответ.
// Кнопка «Картинка» и «Авто» относятся только к настоящему последнему ответу.
let endEl = null;
const planeRowOf = (el) => (el && el.closest ? el.closest('[data-plane-row]') : null);
function endVisible(last) {
  const row = planeRowOf(last);
  if (!row) return true;                       // обычная лента: все сообщения в странице
  const sc = scroller();
  if (sc && sc !== document.scrollingElement && sc.scrollHeight - sc.scrollTop - sc.clientHeight < 8) return true;   // вы в самом низу
  // сразу за последней строкой Grok ставит строку-отступ под полем ввода
  const spacer = row.parentElement && row.parentElement.querySelector(':scope > [data-plane-row-kind="submit-spacer"]');
  return !!spacer && spacer.getBoundingClientRect().top - row.getBoundingClientRect().bottom < 80;
}
function chatEnd(ms) {
  const last = ms[ms.length - 1] || null;
  if (!last) { endEl = null; return null; }
  if (!planeRowOf(last)) return last;
  if (!endEl || !endEl.isConnected) endEl = null;
  // после конца появились сообщения — это новые сообщения чата
  else if (last !== endEl && (endEl.compareDocumentPosition(last) & Node.DOCUMENT_POSITION_FOLLOWING)) endEl = last;
  if (endVisible(last)) endEl = last;
  return endEl === last ? last : null;
}

// ---------------- разбор чата ----------------
// Служебные сообщения: наш запрос «промт» и ответ Grok сразу после него.
function analyze() {
  const ms = messages();
  const roles = ms.map(roleOf);
  const fps = ms.map(fp);
  // слово-запрос — текущее или слово «промт» на любом языке программы (язык могли поменять)
  const reqs = [...new Set([settings.requestText, ...(settings.reqWords || [])].map(letters).filter(Boolean))];
  const svcF = new Set();
  for (const sc of (chat && chat.scenes) || []) for (const f of sc.service || []) svcF.add(f);
  // запрос: начинается со слова-запроса («промт») и короткий (наставления/запреты могут меняться)
  const isReq = ms.map((m, i) => {
    if (roles[i] !== 'user') return false;
    if (svcF.has(fps[i])) return true;
    const c = fpCache.get(m) || {};
    return !!c.letters && reqs.some((r) => c.letters.startsWith(r) && (c.total || 0) <= r.length + 700);
  });
  const svc = ms.map((m, i) => (roles[i] === 'user' ? isReq[i] : (svcF.has(fps[i]) || (i > 0 && isReq[i - 1]))));
  // последнее «настоящее» сообщение Grok — текущая сцена (если конец чата сейчас в странице)
  const atEnd = !!chatEnd(ms);
  let target = null;
  for (let i = ms.length - 1; atEnd && i >= 0; i--) {
    if (svc[i]) continue;
    if (roles[i] === 'assistant') target = { el: ms[i], idx: i };
    break;
  }
  return { ms, roles, fps, svc, target, atEnd };
}

function sceneByFp(f) {
  if (!chat || !f) return null;
  for (let i = chat.scenes.length - 1; i >= 0; i--) if (chat.scenes[i].anchorFp === f) return chat.scenes[i];
  return null;
}

// сцена, к которой относится служебное сообщение i
function sceneBefore(i, A) {
  for (let j = i - 1; j >= 0; j--) {
    if (A.roles[j] === 'assistant' && !A.svc[j]) return (A.byEl && A.byEl.get(A.ms[j])) || sceneByFp(A.fps[j]);
  }
  return null;
}

// Какая сцена под каким сообщением. Только точное совпадение отпечатка текста,
// и строго одна сцена на одно сообщение (при повторе отпечатка — самое свежее сообщение).
// Похожее начало текста НЕ считается: у Grok многие ответы начинаются одинаково
// (одна и та же вступительная фраза в десятке ответов подряд), а в длинном чате Grok держит на странице
// только последние 7–11 сообщений — раньше картинки выгруженных сцен «узнавали себя»
// в новом ответе, несколько блоков спорили за одно место и лента дёргалась.
function assignScenes(A) {
  const bySc = new Map();   // sceneId -> сообщение
  const byEl = new Map();   // сообщение -> сцена
  if (!chat) return { bySc, byEl };
  const byFp = new Map();
  for (let i = chat.scenes.length - 1; i >= 0; i--) {
    const sc = chat.scenes[i];
    if (sc.anchorFp && !byFp.has(sc.anchorFp)) byFp.set(sc.anchorFp, sc);
  }
  for (let i = A.ms.length - 1; i >= 0; i--) {
    if (A.roles[i] !== 'assistant' || A.svc[i]) continue;
    const sc = byFp.get(A.fps[i]);
    if (!sc || bySc.has(sc.id)) continue;
    bySc.set(sc.id, A.ms[i]);
    byEl.set(A.ms[i], sc);
  }
  return { bySc, byEl };
}

// ---------------- данные чата ----------------
async function saveChat(c) {
  if (!c || !c.chatId) return;
  try { await ipcRenderer.invoke('rp:saveChat', c.chatId, c); } catch (e) { rlog('save failed', cleanErr(e)); }
}

function st(sceneId) {
  let s = ui.get(sceneId);
  if (!s) {
    s = { cands: [], pinUrls: new Map(), loading: new Set(), missing: new Set(), status: null, error: null, hint: null, hintWarn: false, draft: null, promptOpen: false, queued: false };
    ui.set(sceneId, s);
  }
  return s;
}

function revoke(url) {
  if (!url) return;
  URL.revokeObjectURL(url);
  imgEls.delete(url);
}

function imgFor(url) {
  let i = imgEls.get(url);
  if (!i) {
    i = new Image();
    i.alt = '';
    i.decoding = 'async';
    i.src = url;
    imgEls.set(url, i);
  }
  return i;
}

function resetUi() {
  for (const h of hosts.values()) h.remove();
  hosts.clear();
  for (const s of ui.values()) {
    s.cands.forEach((c) => revoke(c.url));
    s.pinUrls.forEach((u) => revoke(u));
  }
  ui.clear();
  openSvc.clear();
  oldFps.clear();
  autoDone.clear();
  sentSinceOpen = false;
  follow = null;
  endEl = null;
  releaseHold();
  hidePill();
  if (bar) bar.remove();
  document.querySelectorAll('.rp-svc').forEach((n) => n.remove());
  document.querySelectorAll('[data-rp-hidden]').forEach((n) => n.removeAttribute('data-rp-hidden'));
}

let syncing = null;
async function syncChat() {
  const id = chatIdFromUrl();
  if (id === chatId && (chat || !id)) return;
  if (syncing) return syncing;
  syncing = (async () => {
    resetUi();
    chatId = id;
    chat = null;
    let loaded = null;
    try { loaded = await ipcRenderer.invoke('rp:getChat', id); } catch (e) { rlog('getChat failed', cleanErr(e)); }
    if (chatId === id && id) {
      chat = loaded && Array.isArray(loaded.scenes) ? loaded : { chatId: id, scenes: [] };
      chat.chatId = id;
    }
    scheduleReconcile(0);
  })();
  try { await syncing; } finally { syncing = null; }
  if (chatIdFromUrl() !== chatId) return syncChat();
}

// ---------------- блок с картинками под сценой ----------------
function hostFor(scene) {
  let h = hosts.get(scene.id);
  if (!h) {
    h = document.createElement('div');
    h.className = 'rp-host';
    h.dataset.scene = scene.id;
    h.addEventListener('click', (e) => onHostClick(e, scene.id));
    for (const t of ['keydown', 'keyup', 'keypress', 'beforeinput', 'input', 'paste']) h.addEventListener(t, (e) => e.stopPropagation());
    hosts.set(scene.id, h);
  }
  return h;
}

function sceneVisible(scene) {
  const s = st(scene.id);
  return !!(s.status || s.error || s.cands.length || (scene.pinned || []).length);
}

function loadPinned(scene) {
  const s = st(scene.id);
  const cid = chat && chat.chatId;
  for (const p of scene.pinned || []) {
    if (s.pinUrls.has(p.file) || s.loading.has(p.file) || s.missing.has(p.file)) continue;
    s.loading.add(p.file);
    ipcRenderer.invoke('rp:readImage', cid, p.file).then((r) => {
      s.loading.delete(p.file);
      if (r && r.bytes) s.pinUrls.set(p.file, URL.createObjectURL(new Blob([r.bytes], { type: r.mime })));
      else s.missing.add(p.file);
      if (chat && chat.chatId === cid) renderScene(scene);
    }).catch(() => { s.loading.delete(p.file); s.missing.add(p.file); });
  }
}

const ratio = (w, h) => (w > 0 && h > 0 ? ` style="aspect-ratio:${w} / ${h}"` : '');

function renderInto(scene) {
  const h = hostFor(scene);
  const s = st(scene.id);
  const pinned = scene.pinned || [];
  let html = `<div class="rp-head"><span class="rp-tag">${ic('scene')}${esc(T('g.scene', { n: scene.n }))}</span>`;
  if (s.status) html += `<span class="rp-status"><span class="rp-spin"></span><span class="rp-status-text">${esc(s.status)}</span></span>`;
  html += '</div>';
  if (s.error) html += `<div class="rp-error">${ic('alert')}<span>${esc(s.error)}</span></div>`;

  if (s.cands.length) {
    const nSel = s.cands.filter((c) => c.sel).length;
    html += `<div class="rp-grid${nSel ? ' rp-has-sel' : ''}">` + s.cands.map((c, i) => {
      const im = imgEls.get(c.url);
      return `<div class="rp-cand${c.sel ? ' rp-sel' : ''}" data-act="toggle" data-i="${i}" title="${esc(c.sel ? T('g.unmark') : T('g.mark'))}"${im && im.naturalWidth ? ratio(im.naturalWidth, im.naturalHeight) : ''}>`
        + `<span class="rp-imgslot" data-url="${esc(c.url)}"></span><span class="rp-check">${ic('check')}</span>`
        + `<span class="rp-btn rp-small rp-zoom" data-act="zoomc" data-i="${i}" title="${esc(T('g.zoom'))}">${ic('expand')}</span></div>`;
    }).join('') + '</div>';
    html += '<div class="rp-actions">'
      + `<span class="rp-btn rp-primary" data-act="pin">${ic('pin')}${esc(T('g.pinSel'))}${nSel ? `<span class="rp-num">${nSel}</span>` : ''}</span>`
      + `<span class="rp-btn" data-act="again" title="${esc(T('g.againTitle'))}">${ic('refresh')}${esc(T('g.again'))}</span>`
      + `<span class="rp-btn" data-act="drop" title="${esc(T('g.dropTitle'))}">${ic('x')}${esc(T('g.drop'))}</span>`
      + `<span class="rp-hint${s.hintWarn ? ' rp-warn' : ''}">${esc(s.hint || T('g.hintMark'))}</span>`
      + '</div>';
  }

  if (pinned.length) {
    html += `<div class="rp-pins${pinned.length === 1 ? ' rp-one' : ''}">` + pinned.map((p, i) => {
      const u = s.pinUrls.get(p.file);
      const inner = u ? `<span class="rp-imgslot" data-url="${esc(u)}"></span>`
        : `<div class="rp-hint">${esc(s.missing.has(p.file) ? T('g.fileMissing') : T('g.loading'))}</div>`;
      return `<div class="rp-pin" data-act="zoomp" data-i="${i}" title="${esc(T('g.zoom'))}"${ratio(p.w, p.h)}>${inner}`
        + `<span class="rp-btn rp-small rp-unpin" data-act="unpin" data-i="${i}">${ic('x')}${esc(T('g.unpin'))}</span></div>`;
    }).join('') + '</div>';
    if (!s.cands.length && !s.status) {
      html += `<div class="rp-actions"><span class="rp-btn" data-act="again" title="${esc(T('g.againTitle'))}">${ic('refresh')}${esc(T('g.more'))}</span></div>`;
    }
  }

  if (scene.prompt && (s.cands.length || pinned.length || s.error) && !s.status) {
    html += `<details class="rp-prompt"${s.promptOpen ? ' open' : ''}><summary>${ic('chevR')}${esc(T('g.prompt'))}</summary>`
      + `<textarea spellcheck="false">${esc(s.draft != null ? s.draft : scene.prompt)}</textarea>`
      + ((scene.removed || []).length ? `<div class="rp-hint">${esc(T('g.removed', { list: scene.removed.join('; ') }))}</div>` : '')
      + `<span class="rp-btn" data-act="redraw">${ic('pic')}${esc(T('g.redraw'))}</span></details>`;
  }

  h.innerHTML = html;
  h.querySelectorAll('.rp-imgslot').forEach((slot) => slot.replaceWith(imgFor(slot.dataset.url)));
  const ta = h.querySelector('textarea');
  if (ta) ta.addEventListener('input', () => { s.draft = ta.value; });
  const det = h.querySelector('details');
  if (det) det.addEventListener('toggle', () => { s.promptOpen = det.open; });
  loadPinned(scene);
}

function renderScene(scene) {
  keepScroll(() => renderInto(scene));
}

function setSceneStatus(scene, text) {
  const s = st(scene.id);
  s.status = text;
  const h = hosts.get(scene.id);
  const span = h && h.querySelector('.rp-status-text');
  if (span && text) span.textContent = text;
  else renderScene(scene);
}

async function onHostClick(e, sceneId) {
  e.stopPropagation();
  const a = e.target.closest('[data-act]');
  if (!a) return;
  e.preventDefault();
  const scene = chat && chat.scenes.find((x) => x.id === sceneId);
  if (!scene) return;
  const s = st(sceneId);
  const i = Number(a.dataset.i);
  switch (a.dataset.act) {
    case 'toggle':
      if (s.cands[i]) s.cands[i].sel = !s.cands[i].sel;
      s.hint = null; s.hintWarn = false;
      renderScene(scene);
      break;
    case 'zoomc':
      lightbox(s.cands.map((c) => c.url), i);
      break;
    case 'zoomp': {
      const list = (scene.pinned || []).map((p) => s.pinUrls.get(p.file));
      const urls = list.filter(Boolean);
      lightbox(urls, Math.max(0, urls.indexOf(list[i])));
      break;
    }
    case 'unpin': await unpin(scene, i); break;
    case 'pin': await pinSelected(scene); break;
    case 'drop': dropCands(scene); break;
    case 'again': generate(scene, scene.prompt); break;
    case 'redraw': {
      const ta = hosts.get(sceneId) && hosts.get(sceneId).querySelector('textarea');
      const p = (ta && ta.value.trim()) || scene.prompt;
      scene.prompt = p;
      s.draft = null;
      await saveChat(chat);
      generate(scene, p);
      break;
    }
    default: break;
  }
}

ipcRenderer.on('rp:progress', (e, { done, total }) => {
  const scene = genSceneId && chat && chat.scenes.find((x) => x.id === genSceneId);
  if (scene) setSceneStatus(scene, T('g.drawingN', { done, total }));
});

// Рисование идёт по очереди: следующая сцена ждёт, пока Perchance закончит предыдущую
function generate(scene, prompt) {
  const s = st(scene.id);
  if (!prompt) { s.error = T('g.noPrompt'); renderScene(scene); scheduleReconcile(0); return; }
  if (s.queued) { s.hint = T('g.alreadyDrawing'); s.hintWarn = false; renderScene(scene); return; }
  s.queued = true;
  s.error = null; s.hint = null; s.hintWarn = false;
  s.status = genSceneId ? T('g.queued') : T('g.drawing');
  renderScene(scene);
  scheduleReconcile(0);
  const c = chat;
  const run = async () => {
    genSceneId = scene.id;
    if (chat === c) setSceneStatus(scene, T('g.drawing'));
    try {
      const imgs = await ipcRenderer.invoke('rp:generate', { prompt });
      const keep = s.cands.filter((x) => x.sel);
      const drop = s.cands.filter((x) => !x.sel);
      drop.forEach((x) => revoke(x.url));
      if (drop.length) ipcRenderer.invoke('rp:dropCandidates', drop.map((x) => x.id));
      const fresh = imgs.map((im) => ({ id: im.id, url: URL.createObjectURL(new Blob([im.bytes], { type: im.mime })), sel: false }));
      // дождёмся, пока картинки декодируются, чтобы блок сразу был нужной высоты
      await Promise.all(fresh.map((x) => imgFor(x.url).decode().catch(() => {})));
      s.cands = keep.concat(fresh);
      if (keep.length) s.hint = T('g.keptHint');
      status(T('g.choose', { n: scene.n }), 'ok');
    } catch (err) {
      s.error = cleanErr(err);
      status(s.error, 'error');
    } finally {
      s.status = null;
      s.queued = false;
      genSceneId = null;
      if (chat === c) {
        renderScene(scene);
        reconcile();
        if (follow === scene.id) {
          // нажали «Картинка» сами — плавно показываем готовые картинки
          follow = null;
          releaseHold();
          requestAnimationFrame(() => revealHost(scene.id, true));
        } else {
          // авто: место чтения не трогаем и защиту не снимаем — её снимет ваше собственное действие
          if (hold) applyHold();
          if (s.cands.length && !hostVisible(scene.id)) showPill(scene);
        }
      }
    }
  };
  genChain = genChain.then(run, run);
}

async function pinSelected(scene) {
  const s = st(scene.id);
  const sel = s.cands.filter((c) => c.sel);
  if (!sel.length) {
    s.hint = T('g.markFirst'); s.hintWarn = true;
    renderScene(scene);
    return;
  }
  const c = chat;
  let files = [];
  try {
    files = await ipcRenderer.invoke('rp:pin', { chatId: c.chatId, sceneN: scene.n, ids: sel.map((x) => x.id) });
  } catch (err) {
    s.error = T('g.saveFail', { err: cleanErr(err) });
    renderScene(scene);
    return;
  }
  scene.pinned = scene.pinned || [];
  sel.forEach((cand, i) => {
    const f = files[i];
    if (!f) { revoke(cand.url); return; }
    const im = imgEls.get(cand.url);
    scene.pinned.push({ file: f, at: Date.now(), w: im ? im.naturalWidth : 0, h: im ? im.naturalHeight : 0 });
    s.pinUrls.set(f, cand.url);
  });
  const rest = s.cands.filter((x) => !x.sel);
  rest.forEach((x) => revoke(x.url));
  if (rest.length) ipcRenderer.invoke('rp:dropCandidates', rest.map((x) => x.id));
  s.cands = []; s.hint = null; s.hintWarn = false; s.error = null;
  await saveChat(c);
  status(T('g.pinned', { n: scene.n, count: sel.length }), 'ok');
  renderScene(scene);
  scheduleReconcile(0);
}

async function unpin(scene, i) {
  const s = st(scene.id);
  const p = (scene.pinned || [])[i];
  if (!p) return;
  scene.pinned.splice(i, 1);
  const u = s.pinUrls.get(p.file);
  if (u) { revoke(u); s.pinUrls.delete(p.file); }
  try { await ipcRenderer.invoke('rp:unpin', chat.chatId, p.file); } catch { /* ignore */ }
  await saveChat(chat);
  renderScene(scene);
  scheduleReconcile(0);
}

function dropCands(scene) {
  const s = st(scene.id);
  s.cands.forEach((c) => revoke(c.url));
  if (s.cands.length) ipcRenderer.invoke('rp:dropCandidates', s.cands.map((c) => c.id));
  s.cands = []; s.error = null; s.hint = null; s.hintWarn = false;
  renderScene(scene);
  scheduleReconcile(0);
}

function lightbox(urls, start) {
  if (!urls.length) return;
  let i = Math.max(0, Math.min(start || 0, urls.length - 1));
  const multi = urls.length > 1;
  const box = document.createElement('div');
  box.className = 'rp-lightbox' + (multi ? ' rp-multi' : '');
  const img = document.createElement('img');
  const cap = document.createElement('div');
  cap.className = 'rp-lb-cap';
  const show = () => {
    img.src = urls[i];
    cap.innerHTML = multi ? `<b>${i + 1} / ${urls.length}</b><span>${esc(T('g.lbBrowse'))}</span><span>${esc(T('g.lbEsc'))}</span>` : `<span>${esc(T('g.lbEscClick'))}</span>`;
  };
  const go = (d) => { i = (i + d + urls.length) % urls.length; show(); };
  const close = () => { box.remove(); document.removeEventListener('keydown', onKey, true); };
  const onKey = (e) => {
    if (e.key === 'Escape') close();
    else if (e.key === 'ArrowRight') go(1);
    else if (e.key === 'ArrowLeft') go(-1);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const btn = (cls, icon, title, fn) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'rp-lb-btn ' + cls;
    b.title = title;
    b.innerHTML = ic(icon);
    b.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
    return b;
  };
  box.addEventListener('click', (e) => { e.stopPropagation(); close(); });
  document.addEventListener('keydown', onKey, true);
  box.append(img, cap, btn('rp-lb-close', 'x', T('g.lbClose'), close));
  if (multi) box.append(btn('rp-lb-prev', 'chevL', T('g.lbPrev'), () => go(-1)), btn('rp-lb-next', 'chevR', T('g.lbNext'), () => go(1)));
  document.body.appendChild(box);
  show();
}

// ---------------- кнопка «Картинка» под ответом Grok ----------------
function barEl() {
  if (!bar) {
    bar = document.createElement('div');
    bar.className = 'rp-bar';
    bar.innerHTML = `<span class="rp-btn rp-picbtn" data-act="pic" title="${esc(T('g.barTitle'))}">${ic('pic')}${esc(T('pic.btn'))}</span>`
      + '<span class="rp-kbd"><kbd>Ctrl</kbd><kbd>G</kbd></span>';
    bar.addEventListener('click', (e) => {
      e.stopPropagation();
      if (e.target.closest('[data-act="pic"]')) onTrigger(false);
    });
  }
  return bar;
}

// ---------------- расстановка блоков, сворачивание служебных сообщений ----------------
function rowOf(msgEl) {
  const p = msgEl.parentElement;
  if (p && p !== document.body && p.querySelectorAll(MSG_SEL).length === 1) return p;
  return msgEl;
}

function toggleSvc(key) {
  if (openSvc.has(key)) openSvc.delete(key); else openSvc.add(key);
  reconcile();
}

function setHidden(el, hide, ops) {
  const has = el.getAttribute('data-rp-hidden') === '1';
  if (hide && !has) ops.push(() => el.setAttribute('data-rp-hidden', '1'));
  if (!hide && el.hasAttribute('data-rp-hidden')) ops.push(() => el.removeAttribute('data-rp-hidden'));
}

let recTimer = null;
function scheduleReconcile(delay = 250) {
  if (recTimer) { if (delay > 0) return; clearTimeout(recTimer); }
  recTimer = setTimeout(() => {
    recTimer = null;
    try { reconcile(); } catch (e) { rlog('reconcile error', String((e && e.stack) || e)); }
  }, Math.max(0, delay));
}
// сразу, без паузы: Grok только что подгрузил сообщения — картинки встают на место
// до отрисовки кадра, и Grok сразу меряет строку вместе с ними
function reconcileNow() {
  if (recTimer) { clearTimeout(recTimer); recTimer = null; }
  try { reconcile(); } catch (e) { rlog('reconcile error', String((e && e.stack) || e)); }
}

// Grok двигает строки ленты сам (style: translateY) и поправляет прокрутку, когда строка
// выше экрана меняет высоту. Пока программа держит место чтения, его поправка прокрутки
// заблокирована, поэтому поправляем сами — в том же кадре.
let rowsObs = null;
let rowsObsOn = null;
function watchRows() {
  const sc = scroller();
  if (!sc || sc === document.scrollingElement || sc === rowsObsOn) return;
  if (rowsObs) rowsObs.disconnect();
  rowsObsOn = sc;
  rowsObs = new MutationObserver(() => { if (hold) applyHold(); });
  rowsObs.observe(sc, { attributes: true, attributeFilter: ['style'], subtree: true });
}

function reconcile() {
  if (!chat || !chatId) { if (bar && bar.isConnected) bar.remove(); return; }
  const A = analyze();
  const { ms, roles, fps, svc } = A;
  if (!sentSinceOpen) fps.forEach((f) => f && oldFps.add(f));
  const ops = [];
  const M = assignScenes(A);
  A.byEl = M.byEl;

  // 1) блоки с картинками под сценами
  for (const sc of chat.scenes) {
    const h = hostFor(sc);
    const anchor = sceneVisible(sc) ? M.bySc.get(sc.id) || null : null;
    if (!anchor) { if (h.isConnected) ops.push(() => h.remove()); continue; }
    if (anchor.nextElementSibling !== h) ops.push(() => anchor.insertAdjacentElement('afterend', h));
    if (!h.firstChild) ops.push(() => renderInto(sc));
  }

  // 2) служебные сообщения: запрос промта и ответ с промтом
  const collapse = settings.collapseService !== false;
  ms.forEach((m, i) => {
    const row = rowOf(m);
    const line = row.querySelector(':scope > .rp-svc');
    if (!collapse || !svc[i]) {
      if (line) ops.push(() => line.remove());
      setHidden(row, false, ops);
      if (row.querySelector(':scope > [data-rp-hidden]')) {
        for (const ch of row.children) setHidden(ch, false, ops);
      }
      return;
    }
    if (roles[i] === 'user') {
      // запрос прячем, пока его ответ свёрнут (или пока ответа ещё нет)
      let key = null;
      if (i + 1 < ms.length && roles[i + 1] === 'assistant' && svc[i + 1]) {
        const sc = sceneBefore(i + 1, A);
        key = sc ? sc.id : 'f' + fps[i + 1];
      } else if (i + 1 < ms.length) {
        setHidden(row, false, ops);
        return;
      }
      setHidden(row, !(key && openSvc.has(key)), ops);
      return;
    }
    // ответ Grok с промтом: строка «Промт · сцена N» внутри его строки, остальное прячем
    const sc = sceneBefore(i, A);
    const key = sc ? sc.id : 'f' + fps[i];
    const open = openSvc.has(key);
    const label = (open ? T('g.svcHide') : T('g.svcShow')) + (sc ? ' · ' + T('g.svcScene', { n: sc.n }) : '');
    setHidden(row, false, ops);
    if (!line) {
      ops.push(() => {
        const l = document.createElement('div');
        l.className = 'rp-svc' + (open ? ' rp-open' : '');
        l.dataset.key = key;
        l.textContent = label;
        l.addEventListener('click', (ev) => { ev.stopPropagation(); toggleSvc(l.dataset.key); });
        row.prepend(l);
      });
    } else {
      if (line.textContent !== label) ops.push(() => { line.textContent = label; });
      if (line.classList.contains('rp-open') !== open) ops.push(() => { line.classList.toggle('rp-open', open); });
      if (line.dataset.key !== key) ops.push(() => { line.dataset.key = key; });
    }
    for (const ch of row.children) if (!ch.classList.contains('rp-svc')) setHidden(ch, !open, ops);
  });

  // 3) кнопка «Картинка» под последним ответом Grok
  let want = null;
  if (A.target && !flowBusy) {
    const q = quietFor(A.target.el);
    if (q >= 1500 && !isStreaming()) want = A.target.el;
    else scheduleReconcile(1600 - q);
    // «Авто» вот-вот само попросит промт к этому ответу — кнопку не показываем, чтобы не мелькала
    if (want && autoPending(A)) want = null;
  }
  if (want) {
    const sc = M.byEl.get(want);
    const h = sc && sceneVisible(sc) ? hostFor(sc) : null;
    const ref = h || want;
    const b = barEl();
    if (!b.isConnected || ref.nextElementSibling !== b || (h && want.nextElementSibling !== h)) {
      ops.push(() => (h && h.isConnected ? h : want).insertAdjacentElement('afterend', b));
    }
  } else if (bar && bar.isConnected) {
    ops.push(() => bar.remove());
  }

  if (ops.length) keepScroll(() => ops.forEach((f) => f()));

  // во время работы держим на месте сообщение, которое читает пользователь
  applyHold();
  checkPill();

  maybeAuto(A);
}

// ---------------- авто-картинка после каждого ответа Grok ----------------
// к последнему ответу «Авто» ещё будет просить промт
function autoPending(A) {
  if (!settings.autoPicture || !A.target || !sentSinceOpen) return false;
  if (A.target.idx !== A.ms.length - 1) return false;
  const f = A.fps[A.target.idx];
  if (!f || oldFps.has(f) || autoDone.has(f)) return false;
  const sc = sceneByFp(f);
  return !(sc && sc.prompt);
}

let autoWarnFp = null;
function maybeAuto(A) {
  if (!settings.autoPicture || flowBusy || !A.target || !sentSinceOpen) return;
  const { el, idx } = A.target;
  if (idx !== A.ms.length - 1) return;                 // после ответа уже что-то есть
  const f = A.fps[idx];
  if (!f || oldFps.has(f) || autoDone.has(f)) return;
  if (sceneByFp(f) && sceneByFp(f).prompt) { autoDone.add(f); return; }
  if (quietFor(el) < 2500 || isStreaming()) return;    // Grok ещё пишет
  if (Date.now() - lastAutoAt < 8000) return;
  const ed = findEditor();
  if (ed && editorText(ed)) {
    if (autoWarnFp !== f) { autoWarnFp = f; status(T('g.autoWait'), 'warn'); }
    return;
  }
  autoDone.add(f);
  lastAutoAt = Date.now();
  onTrigger(true);
}

// ---------------- главная кнопка «Картинка» ----------------
function diag() {
  const ms = messages();
  const ed = findEditor();
  const form = ed && ed.closest('form');
  return {
    path: location.pathname,
    messages: ms.length,
    roles: ms.map((m) => (roleOf(m) === 'user' ? 'U' : 'A')).join('').slice(-40),
    testids: [...new Set([...document.querySelectorAll('[data-testid]')].map((e) => e.getAttribute('data-testid')))].slice(0, 60),
    editor: ed ? ed.className.toString().slice(0, 60) : null,
    buttons: form ? [...form.querySelectorAll('button')].map((b) => `${b.type}:${b.getAttribute('aria-label') || ''}`) : [],
    streaming: isStreaming(),
  };
}

async function onTrigger(auto = false) {
  if (flowBusy) { if (!auto) status(T('g.busy'), 'warn'); return; }
  try { rlog('trigger', { auto, ...diag() }); } catch { /* ignore */ }
  await syncChat();
  if (!chatId || !chat) { status(T('g.openChat'), 'error'); return; }
  if (isStreaming()) { status(T('g.waitEnd'), 'warn'); return; }
  const c = chat;
  let A = analyze();
  if (!A.atEnd && A.ms.length) {
    // вы отлистали далеко вверх, и Grok убрал конец чата со страницы — сначала вниз, к последнему ответу
    const sc = scroller();
    if (sc) {
      scrollInstant(sc, sc.scrollHeight);
      await waitFor(() => analyze().atEnd, 3000, 100);
      A = analyze();
    }
  }
  if (!A.target) {
    status(A.ms.length ? T('g.waitReply') : T('g.noScene'), 'warn');
    return;
  }
  const ed = findEditor();
  if (ed && editorText(ed)) { status(T('g.editorText'), 'warn'); return; }

  flowBusy = true;
  let scene = null;
  let gotPrompt = false;
  try {
    const last = A.target.el;
    const lastFp = A.fps[A.target.idx];
    autoDone.add(lastFp);
    scene = sceneByFp(lastFp);
    if (!scene) {
      scene = {
        id: 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
        n: c.scenes.reduce((mx, x) => Math.max(mx, x.n || 0), 0) + 1,
        anchorFp: lastFp,
        previewKey: (fpCache.get(last) || {}).letters || '',
        preview: textOf(last).slice(0, 200),
        prompt: '',
        pinned: [],
        service: [],
        createdAt: Date.now(),
      };
      c.scenes.push(scene);
      await saveChat(c);
    }
    const s = st(scene.id);
    s.error = null;
    s.status = T('g.writing');
    // ручной запуск — в конце покажем картинки; авто — ничего не прокручиваем
    follow = auto ? null : scene.id;
    holdPosition(last, scene.id);
    hidePill();
    renderScene(scene);
    reconcile();
    status(T('g.writingScene', { n: scene.n }), 'busy');

    const asst = A.ms.filter((m, i) => A.roles[i] === 'assistant');
    const users = A.ms.filter((m, i) => A.roles[i] === 'user');
    const lastUser = users[users.length - 1] || null;
    const lastUserFp = lastUser ? fp(lastUser) : '';
    const lastAsst = asst[asst.length - 1];
    const lastAsstFp = lastAsst ? fp(lastAsst) : '';
    const request = composeRequest();
    rlog('request', request);
    await sendToGrok(request);
    const userMsg = await waitFor(() => newestAfter('user', users.length, lastUser, lastUserFp), 10000);
    if (!userMsg) throw new Error(T('g.err.notSent'));
    const reply = await waitForReply(asst.length, lastAsst, lastAsstFp);
    rlog('reply', { pre: reply.querySelectorAll('pre').length, code: reply.querySelectorAll('code').length });
    let prompt = extractPrompt(reply);
    if (!prompt) throw new Error(T('g.err.noPrompt'));
    rlog('prompt', prompt.slice(0, 400));
    scene.removed = [];
    if (settings.cleanPrompt !== false) {
      const c = cleanPrompt(prompt);
      if (c.prompt && c.prompt !== prompt) {
        scene.removed = c.removed;
        prompt = c.prompt;
        rlog('prompt cleaned', { removed: c.removed, result: prompt.slice(0, 400) });
      }
    }

    scene.service = scene.service || [];
    for (const f of [fp(userMsg), fp(reply)]) if (f && !scene.service.includes(f)) scene.service.push(f);
    scene.prompt = prompt;
    s.draft = null;
    s.status = null;
    await saveChat(c);
    gotPrompt = true;
  } catch (err) {
    const msg = cleanErr(err);
    rlog('trigger failed', msg);
    follow = null;
    releaseHold();
    if (scene) {
      const s = st(scene.id);
      s.status = null;
      s.error = msg;
      if (chat === c && chat.scenes.includes(scene)) { renderScene(scene); scheduleReconcile(0); }
    }
    status(msg, 'error');
  } finally {
    flowBusy = false;
  }
  if (gotPrompt && chat === c) {
    status(T('g.drawingScene', { n: scene.n }), 'busy');
    generate(scene, scene.prompt);
  } else if (gotPrompt) {
    follow = null;
    releaseHold();
  }
}

ipcRenderer.on('rp:trigger', () => { onTrigger(false); });

// язык поменяли — перерисовываем блоки картинок, кнопку «Картинка» и плашку на новом языке
function relabel() {
  if (bar) { bar.remove(); bar = null; }
  hidePill();
  for (const sc of (chat && chat.scenes) || []) {
    const h = hosts.get(sc.id);
    if (h && h.firstChild) renderScene(sc);
  }
}

ipcRenderer.on('rp:settings', (e, s) => {
  const wasAuto = !!settings.autoPicture;
  const oldLang = settings.lang;
  settings = s || settings;
  if (oldLang && settings.lang !== oldLang) relabel();
  if (!wasAuto && settings.autoPicture && chat) {
    // включили «Авто» — уже готовый ответ не трогаем, ждём следующий
    const A = analyze();
    if (A.target) autoDone.add(A.fps[A.target.idx]);
  }
  scheduleReconcile(0);
});

ipcRenderer.on('rp:scrollTo', (e, id) => {
  const sc = chat && chat.scenes.find((x) => x.id === id);
  if (!sc) return;
  reconcile();
  const h = hosts.get(id);
  if (!h || !h.isConnected) {
    status(T('g.sceneHidden'), 'warn');
    return;
  }
  h.scrollIntoView({ block: 'center', behavior: 'smooth' });
  h.classList.remove('rp-flash');
  void h.offsetWidth;
  h.classList.add('rp-flash');
});

// ---------------- запуск ----------------
function watchUser() {
  // пользователь сам листает — перестаём удерживать позицию и не прокручиваем за него
  // учитываем только настоящие действия человека (сигналы, которые программа подаёт Grok, — не в счёт)
  const userScroll = (e) => { if (e && e.isTrusted === false) return; userAt = Date.now(); follow = null; releaseHold(); };
  document.addEventListener('wheel', userScroll, { capture: true, passive: true });
  document.addEventListener('touchmove', userScroll, { capture: true, passive: true });
  document.addEventListener('keydown', (e) => {
    if (!e.isTrusted) return;
    const t = e.target;
    const typing = t && t.closest && t.closest('form, [contenteditable="true"], textarea, input');
    if (['PageUp', 'PageDown', 'Home', 'End'].includes(e.key) || (!typing && ['ArrowUp', 'ArrowDown', ' '].includes(e.key))) userScroll();
    // отправка сообщения: всё, что появится дальше, — новое
    if (e.key === 'Enter' && !e.shiftKey && typing && t.closest('form, [contenteditable="true"]') && !selfSending) {
      sentSinceOpen = true;
      userScroll();
    }
  }, true);
  // клик мышью где угодно, кроме блоков программы (картинки, кнопка, плашка), — тоже ваше действие
  document.addEventListener('pointerdown', (e) => {
    if (!e.isTrusted) return;
    const t = e.target;
    if (t && t.closest && t.closest(OUR)) return;
    userScroll(e);
  }, true);
  document.addEventListener('click', (e) => {
    if (e.target && e.target.closest && e.target.closest('button')) sentSinceOpen = true;
  }, true);
  // Grok сам прокрутил ленту (например, после нашего «промт») — возвращаем как было
  document.addEventListener('scroll', () => {
    if (hold && Date.now() - userAt > 700) applyHold();
    checkPill();
  }, true);
}

async function start() {
  try { settings = (await ipcRenderer.invoke('rp:getSettings')) || settings; } catch { /* ignore */ }
  watchUser();
  await syncChat();
  const isOurNode = (n) => !!n && n.nodeType === 1 && typeof n.matches === 'function' && n.matches(OUR);
  const bringsMessages = (n) => !!n && n.nodeType === 1 && !isOurNode(n) && typeof n.matches === 'function'
    && (n.matches(MSG_SEL) || n.matches('[data-plane-row]') || !!n.querySelector(MSG_SEL));
  new MutationObserver((muts) => {
    let need = false;
    let mounted = false;
    for (const m of muts) {
      const t = m.target;
      if (t && t.nodeType === 1 && t.closest && t.closest(OUR)) continue;
      if (m.type === 'childList') {
        const nodes = [...m.addedNodes, ...m.removedNodes];
        if (nodes.length && nodes.every(isOurNode)) continue;   // это вставила или убрала сама программа
        if (!mounted) for (const n of m.addedNodes) if (bringsMessages(n)) { mounted = true; break; }
      }
      need = true;
    }
    if (mounted) reconcileNow();
    else if (need) scheduleReconcile();
  }).observe(document.body, { childList: true, subtree: true, characterData: true });
  watchRows();
  setInterval(() => {
    watchRows();
    if (chatIdFromUrl() !== chatId) syncChat();
    else scheduleReconcile();
  }, 1000);
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
else start();
