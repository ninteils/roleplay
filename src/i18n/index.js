// Языки программы. Каждый язык — отдельный файл рядом (en.js, ru.js, …) с одинаковыми ключами.
// Английский — основной: если в каком-то языке нет строки, берётся английская.
// Тексты могут содержать подстановки вида {n} — их заполняет t().

const LANGS = [
  { code: 'en', name: 'English', short: 'EN' },
  { code: 'ru', name: 'Русский', short: 'RU' },
  { code: 'uk', name: 'Українська', short: 'UA' },
  { code: 'de', name: 'Deutsch', short: 'DE' },
  { code: 'fr', name: 'Français', short: 'FR' },
  { code: 'es', name: 'Español', short: 'ES' },
  { code: 'it', name: 'Italiano', short: 'IT' },
  { code: 'pt-BR', name: 'Português (Brasil)', short: 'PT' },
  { code: 'pl', name: 'Polski', short: 'PL' },
  { code: 'tr', name: 'Türkçe', short: 'TR' },
  { code: 'ja', name: '日本語', short: 'JA' },
  { code: 'ko', name: '한국어', short: 'KO' },
  { code: 'zh-CN', name: '简体中文', short: '简中' },
  { code: 'zh-TW', name: '繁體中文', short: '繁中' },
];

const FILES = {
  en: './en', ru: './ru', uk: './uk', de: './de', fr: './fr', es: './es', it: './it',
  'pt-BR': './pt-BR', pl: './pl', tr: './tr', ja: './ja', ko: './ko', 'zh-CN': './zh-CN', 'zh-TW': './zh-TW',
};

const cache = {};
function raw(code) {
  if (!cache[code]) {
    try { cache[code] = require(FILES[code] || FILES.en); } catch { cache[code] = {}; }
  }
  return cache[code];
}

const isLang = (code) => LANGS.some((l) => l.code === code);

// Все строки языка (с английскими на месте недостающих)
function dict(code) {
  return { ...raw('en'), ...(isLang(code) ? raw(code) : {}) };
}

function format(s, vars) {
  if (!vars) return s;
  return s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : m));
}

function t(code, key, vars) {
  const d = isLang(code) ? raw(code) : {};
  const s = d[key] !== undefined ? d[key] : raw('en')[key];
  return format(s !== undefined ? s : key, vars);
}

// Язык системы → язык программы (без совпадения — английский)
function detect(locales) {
  for (const loc of locales || []) {
    const l = String(loc || '').toLowerCase().replace('_', '-');
    if (!l) continue;
    if (l.startsWith('zh')) return /(-tw|-hk|-mo|hant)/.test(l) ? 'zh-TW' : 'zh-CN';
    if (l.startsWith('pt')) return 'pt-BR';
    if (l.startsWith('be')) return 'ru';
    const two = l.slice(0, 2);
    const hit = LANGS.find((x) => x.code === two);
    if (hit) return hit.code;
  }
  return 'en';
}

// Одна и та же строка во всех языках (например, слово-запрос «prompt» на каждом языке)
function allValues(key) {
  return [...new Set(LANGS.map((l) => t(l.code, key)).filter(Boolean))];
}

module.exports = { LANGS, isLang, dict, t, detect, allValues, format };
