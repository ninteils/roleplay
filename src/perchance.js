// Управление скрытой страницей perchance.org/ai-text-to-image-generator
// Генератор живёт во вложенном фрейме *.perchance.org; код выполняется прямо в нём.

const PERCHANCE_URL = 'https://perchance.org/ai-text-to-image-generator';
// Всегда добавляется к негативному промту, даже если пользователь оставил его пустым:
// программа публичная, ролевые игры бывают взрослыми — дети на картинках исключаются всегда.
const SAFETY_NEGATIVE = 'child, childlike, underage';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Код-помощник, который внедряется во фрейм генератора
const FRAME_LIB = String.raw`(() => {
  if (window.__rp && window.__rp.v === 3) return true;
  const byLabel = (re, not) => {
    for (const ctn of document.querySelectorAll('.input-ctn')) {
      const t = ctn.textContent || '';
      if (re.test(t) && !(not && not.test(t))) {
        const el = ctn.querySelector('textarea, select, input');
        if (el) return el;
      }
    }
    return null;
  };
  const byName = (name) => {
    try {
      for (const k of Object.keys(window)) {
        if (k.startsWith('___userSettings')) {
          const ui = window[k] && window[k].userInputs;
          const el = ui && ui[name] && ui[name]._element;
          if (el) return el;
        }
      }
    } catch (e) {}
    return null;
  };
  const els = () => ({
    description: byName('description') || byLabel(/Description/i, /Anti/i),
    artStyle: byName('artStyle') || byLabel(/Art Style/i),
    shape: byName('shape') || byLabel(/Shape/i),
    numImages: byName('numImages') || byLabel(/How many/i),
    button: document.getElementById('generateButtonEl'),
  });
  const opts = (sel) => sel ? [...sel.options].map(o => ({ value: o.value, text: o.textContent.trim() })) : [];
  const setSelect = (sel, want) => {
    if (!sel || want == null || want === '') return false;
    const w = String(want).trim().toLowerCase();
    const o = [...sel.options].find(o => o.value.trim().toLowerCase() === w)
           || [...sel.options].find(o => o.textContent.trim().toLowerCase() === w);
    if (!o) return false;
    if (sel.value !== o.value) {
      sel.value = o.value;
      sel.dispatchEvent(new Event('input', { bubbles: true }));
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    }
    return true;
  };
  const isImgFrame = (f) => !!f.textToImagePluginOutput || /image-generation\.perchance\.org/.test(f.src || '');
  const fresh = () => [...document.querySelectorAll('iframe')].filter(f => !f.__rpOld && isImgFrame(f));
  const toDataUrl = async (u) => {
    if (!u) return null;
    if (u.startsWith('data:')) return u;
    const b = await (await fetch(u)).blob();
    return await new Promise((res, rej) => {
      const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(b);
    });
  };
  // картинки могут создаваться с loading=lazy — делаем их «нетерпеливыми»
  try {
    new MutationObserver((muts) => {
      for (const m of muts) for (const n of m.addedNodes) {
        if (n.nodeType !== 1) continue;
        const list = n.tagName === 'IFRAME' ? [n] : n.querySelectorAll ? n.querySelectorAll('iframe') : [];
        for (const f of list) if (f.getAttribute('loading') === 'lazy') f.setAttribute('loading', 'eager');
      }
    }).observe(document.documentElement, { childList: true, subtree: true });
  } catch (e) {}
  window.__rp = {
    v: 3,
    status() {
      const e = els();
      return { ready: !!(e.description && e.button), has: Object.fromEntries(Object.entries(e).map(([k, v]) => [k, !!v])) };
    },
    options() {
      const e = els();
      return {
        artStyle: opts(e.artStyle), shape: opts(e.shape), numImages: opts(e.numImages),
        current: { artStyle: e.artStyle && e.artStyle.value, shape: e.shape && e.shape.value, numImages: e.numImages && e.numImages.value },
      };
    },
    start(prompt, s) {
      const e = els();
      if (!e.description || !e.button) return { ok: false, error: 'NO_FIELDS' };
      setSelect(e.artStyle, s.artStyle);
      setSelect(e.shape, s.shape);
      setSelect(e.numImages, s.numImages);
      // негативный промт: стили генератора берут его из input.negative (поле на странице скрыто)
      try { if (window.input && typeof window.input === 'object') window.input.negative = String(s.negative || ''); } catch (err) {}
      e.description.value = prompt;
      e.description.dispatchEvent(new Event('input', { bubbles: true }));
      e.description.dispatchEvent(new Event('change', { bubbles: true }));
      document.querySelectorAll('iframe').forEach(f => { f.__rpOld = true; });
      e.button.click();
      return { ok: true, n: parseInt((e.numImages && e.numImages.value) || s.numImages || '4', 10) || 4 };
    },
    progress() {
      const fr = fresh();
      return {
        total: fr.length,
        finished: fr.filter(f => f.textToImagePluginOutput).length,
        done: fr.filter(f => f.textToImagePluginOutput && f.textToImagePluginOutput.dataUrl).length,
      };
    },
    async collect() {
      const out = [];
      let negative = null;
      for (const f of fresh()) {
        const o = f.textToImagePluginOutput;
        if (!o || !o.dataUrl) continue;
        if (negative === null && o.inputs) negative = o.inputs.negativePrompt || '';
        try { out.push(await toDataUrl(o.dataUrl)); } catch (e) {}
      }
      return { urls: out, negative };
    },
  };
  return true;
})()`;

function dataUrlToImage(u) {
  const m = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(u || '');
  if (!m) return null;
  const mime = m[1] || 'image/jpeg';
  const bytes = m[2] ? Buffer.from(m[3], 'base64') : Buffer.from(decodeURIComponent(m[3]), 'binary');
  return { mime, bytes };
}

class Perchance {
  /**
   * @param {Electron.WebContentsView} view
   * @param {{needUser?:Function, doneUser?:Function, log?:Function}} hooks
   */
  constructor(view, hooks = {}) {
    this.t = hooks.t || ((k) => k);
    this.view = view;
    this.wc = view.webContents;
    this.hooks = hooks;
    this.busy = false;
  }

  load() {
    this.wc.loadURL(PERCHANCE_URL);
  }

  frame() {
    try {
      return this.wc.mainFrame.framesInSubtree.find((f) => {
        try {
          const u = new URL(f.url);
          return u.hostname.endsWith('.perchance.org') && u.hostname !== 'perchance.org'
            && u.pathname.includes('ai-text-to-image-generator');
        } catch { return false; }
      }) || null;
    } catch { return null; }
  }

  async exec(code) {
    const f = this.frame();
    if (!f) throw new Error('NO_FRAME');
    return f.executeJavaScript(code, true);
  }

  async ensureReady(timeoutMs = 60000) {
    const t0 = Date.now();
    let last = null;
    while (Date.now() - t0 < timeoutMs) {
      try {
        await this.exec(FRAME_LIB);
        const s = await this.exec('window.__rp.status()');
        last = s;
        if (s.ready) return true;
      } catch (e) { last = String(e && e.message || e); }
      await sleep(700);
    }
    this.hooks.log && this.hooks.log('Perchance not ready: ' + JSON.stringify(last));
    throw new Error(this.t('per.err.notLoaded'));
  }

  async options() {
    await this.ensureReady();
    return this.exec('window.__rp.options()');
  }

  /**
   * @returns {Promise<Array<{mime:string, bytes:Buffer}>>}
   */
  async generate(prompt, settings, onProgress) {
    if (this.busy) throw new Error(this.t('per.err.busy'));
    this.busy = true;
    let askedUser = false;
    try {
      await this.ensureReady();
      const s = { artStyle: settings.artStyle, shape: settings.shape, numImages: settings.numImages, negative: [String(settings.negativePrompt || '').trim(), SAFETY_NEGATIVE].filter(Boolean).join(', ') };
      const r = await this.exec(`window.__rp.start(${JSON.stringify(prompt)}, ${JSON.stringify(s)})`);
      if (!r || !r.ok) throw new Error(r && r.error === 'NO_FIELDS' ? this.t('per.err.noFields') : (r && r.error) || this.t('per.err.notStarted'));
      const want = r.n;
      onProgress && onProgress(0, want);

      const t0 = Date.now();
      let lastDone = -1;
      let lastChange = Date.now();
      for (;;) {
        await sleep(800);
        let p = null;
        try { p = await this.exec('window.__rp ? window.__rp.progress() : null'); } catch { p = null; }
        if (!p) continue;
        if (p.done !== lastDone) { lastDone = p.done; lastChange = Date.now(); onProgress && onProgress(p.done, want); }
        if (p.total >= want && p.finished >= want) break;
        const elapsed = Date.now() - t0;
        if (!askedUser && p.done === 0 && elapsed > 45000) {
          askedUser = true;
          this.hooks.needUser && this.hooks.needUser();
        }
        if (p.done > 0 && Date.now() - lastChange > 45000) break;   // часть картинок не пришла
        if (elapsed > 300000) break;                                  // 5 минут — сдаёмся
      }
      const res = (await this.exec('window.__rp.collect()')) || {};
      const urls = res.urls || [];
      this.hooks.log && this.hooks.log('perchance used negative', String(res.negative == null ? '(no data)' : res.negative).slice(0, 300));
      const images = urls.map(dataUrlToImage).filter(Boolean);
      if (!images.length) throw new Error(this.t('per.err.none'));
      return images;
    } finally {
      this.busy = false;
      if (askedUser) this.hooks.doneUser && this.hooks.doneUser();
    }
  }
}

module.exports = { Perchance, PERCHANCE_URL };
