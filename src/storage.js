// Хранение настроек, сцен и закреплённых картинок в папке данных (data рядом с программой или %APPDATA%\Roleplay)
const fs = require('fs');
const path = require('path');
const i18n = require('./i18n');

// Рекомендованный негативный промт против артефактов (кнопка «Вписать рекомендованные»).
// Он уходит прямо в Perchance и пишется по-английски на любом языке программы.
// Рекомендованные наставления и запреты для Grok — в языковых файлах (rec.wishes / rec.avoid).
const RECOMMENDED_NEGATIVE = 'bad anatomy, deformed, disfigured, mutated, extra limbs, missing limbs, fused fingers, extra fingers, '
  + 'missing fingers, malformed hands, poorly drawn hands, poorly drawn face, distorted face, asymmetrical eyes, '
  + 'long neck, twisted torso, contorted body, bad proportions, merged bodies, duplicate, blurry, lowres, '
  + 'low quality, jpeg artifacts, watermark, text, signature, child, childlike';

// По умолчанию поля наставлений, запретов и негативного промта пустые.
// requestText пустой = слово «промт» на выбранном языке программы (prompt, промт, 提示词…);
// lang пустой = язык системы.
const DEFAULT_SETTINGS = {
  lang: '',                  // язык программы ('' — как в системе)
  requestText: '',           // что программа пишет Grok, когда просит промт ('' — слово на языке программы)
  promptWishes: '',          // наставления для промта (передаются Grok вместе с запросом)
  promptAvoid: '',           // запреты для промта (передаются Grok вместе с запросом)
  negativePrompt: '',        // негативный промт — прямо в Perchance
  cleanPrompt: true,         // убирать из промта Grok «perfect hands», «no artifacts» и т. п.
  artStyle: 'Cinematic',
  shape: 'Square',
  numImages: '4',
  collapseService: true,     // сворачивать запрос промта и ответ с промтом
  autoPicture: false,        // картинка после каждого ответа Grok
  panelOpen: false,
};

// слово-запрос по умолчанию на любом из языков считается «не изменённым» и меняется вместе с языком
const DEFAULT_WORDS = new Set(i18n.allValues('req.word').map((w) => w.toLowerCase()));
const isDefaultWord = (v) => !String(v || '').trim() || DEFAULT_WORDS.has(String(v).trim().toLowerCase());

class Storage {
  constructor(dataDir) {
    this.dir = dataDir;
    this.chatsDir = path.join(dataDir, 'chats');
    this.imagesDir = path.join(dataDir, 'images');
    this.unpinnedDir = path.join(dataDir, 'unpinned');
    for (const d of [this.dir, this.chatsDir, this.imagesDir, this.unpinnedDir]) {
      fs.mkdirSync(d, { recursive: true });
    }
    this.settingsFile = path.join(dataDir, 'settings.json');
    this.settings = { ...DEFAULT_SETTINGS, ...this._readJson(this.settingsFile, {}) };
    if (isDefaultWord(this.settings.requestText)) this.settings.requestText = '';
    if (this.settings.lang && !i18n.isLang(this.settings.lang)) this.settings.lang = '';
  }

  _readJson(file, fallback) {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
  }

  _writeJson(file, data) {
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmp, file);
  }

  static safeId(id) {
    return String(id || 'unknown').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80) || 'unknown';
  }

  setSetting(key, value) {
    if (!(key in DEFAULT_SETTINGS)) return this.settings;
    if (key === 'requestText' && isDefaultWord(value)) value = '';
    if (key === 'lang' && value && !i18n.isLang(value)) value = '';
    this.settings[key] = value;
    this._writeJson(this.settingsFile, this.settings);
    return this.settings;
  }

  // «Вписать рекомендованные»: наставления и запреты — на языке программы, негативный промт — английский
  applyRecommended(lang) {
    Object.assign(this.settings, {
      requestText: '',
      promptWishes: i18n.t(lang, 'rec.wishes'),
      promptAvoid: i18n.t(lang, 'rec.avoid'),
      negativePrompt: RECOMMENDED_NEGATIVE,
    });
    this._writeJson(this.settingsFile, this.settings);
    return this.settings;
  }

  getChat(chatId) {
    const id = Storage.safeId(chatId);
    return this._readJson(path.join(this.chatsDir, id + '.json'), { chatId: id, scenes: [] });
  }

  saveChat(chatId, data) {
    const id = Storage.safeId(chatId);
    this._writeJson(path.join(this.chatsDir, id + '.json'), { ...data, chatId: id });
  }

  chatImagesDir(chatId) {
    const d = path.join(this.imagesDir, Storage.safeId(chatId));
    fs.mkdirSync(d, { recursive: true });
    return d;
  }

  // Сохраняет картинку на диск и возвращает имя файла
  saveImage(chatId, sceneN, buffer, mime) {
    const ext = /png/.test(mime) ? 'png' : /webp/.test(mime) ? 'webp' : 'jpg';
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const rnd = Math.random().toString(36).slice(2, 6);
    const name = `scene-${String(sceneN).padStart(3, '0')}_${stamp}_${rnd}.${ext}`;
    fs.writeFileSync(path.join(this.chatImagesDir(chatId), name), buffer);
    return name;
  }

  imagePath(chatId, file) {
    return path.join(this.imagesDir, Storage.safeId(chatId), path.basename(file));
  }

  readImage(chatId, file) {
    const p = this.imagePath(chatId, file);
    const buf = fs.readFileSync(p);
    const mime = /\.png$/i.test(p) ? 'image/png' : /\.webp$/i.test(p) ? 'image/webp' : 'image/jpeg';
    return { bytes: buf, mime };
  }

  // Открепление: файл не удаляется, а переносится в папку unpinned
  unpinImage(chatId, file) {
    const from = this.imagePath(chatId, file);
    if (!fs.existsSync(from)) return;
    const to = path.join(this.unpinnedDir, Storage.safeId(chatId) + '__' + path.basename(file));
    try { fs.renameSync(from, to); } catch { /* не страшно */ }
  }
}

module.exports = { Storage, DEFAULT_SETTINGS, RECOMMENDED_NEGATIVE };
