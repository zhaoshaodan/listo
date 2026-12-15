/**
 * Listo 官网三语言切换引擎（EN / ES / ZH）
 * ---------------------------------------------------------------------------
 * 机制：英文原文保留在 HTML 中（无 JS 降级可见）→ 初始化时对 [data-i18n*]
 *       元素做原始 DOM 快照 → 按 ?lang > localStorage > navigator.language > en
 *       解析目标语言 → en 用快照逐字还原，es/zh 用字典原位替换，缺 key 回落快照。
 *
 * 【字典接口约定 · 关键】
 * 翻译字典由 i18n.dict.js 提供，工程师 T04 阶段决定是否合入本文件。
 * i18n.dict.js 的内容形如：
 *     window.I18N_DICT = { en: { ... }, es: { ... }, zh: { ... } };  // 223 key，反引号模板字符串值
 * 本引擎在 DOMContentLoaded 时读取 window.I18N_DICT（见 getDict），因此无论
 * i18n.dict.js 的 <script> 排在 i18n.js 之前还是之后，只要同为 defer 或同步脚本，
 * 都能在渲染前拿到字典。运行期还可通过 window.i18n.setDict(obj) 覆盖并立即重渲染。
 * 本阶段字典为空时：en 靠快照、es/zh 回落 en（仍显示英文），属预期现象，不是 bug。
 *
 * 纯 vanilla JS，零依赖，不使用 fetch（兼容 file:// 与 GitHub Pages）。
 */
(function (global) {
  'use strict';

  /* --------------------------------------------------------------------- */
  /* 常量                                                                   */
  /* --------------------------------------------------------------------- */
  var STORAGE_KEY = 'listo.lang';
  var LANG_MAP = { en: 'en', es: 'es', zh: 'zh-CN' };
  var TEXT_ATTR = 'data-i18n';
  var HTML_ATTR = 'data-i18n-html';
  var ATTR_ATTR = 'data-i18n-attr';
  var MARK_SELECTOR = '[data-i18n],[data-i18n-html],[data-i18n-attr]';
  var PENDING_ATTR = 'data-lang-pending';

  /* --------------------------------------------------------------------- */
  /* 模块内部状态                                                           */
  /* --------------------------------------------------------------------- */
  var snapshots = [];        // Array<{el, text, html, attrs:Array<{attr,key,value}>}>
  var currentLang = 'en';    // 内部语言码：en | es | zh
  var initialized = false;
  var overrideDict = null;   // 由 window.i18n.setDict() 注入，优先级高于 window.I18N_DICT

  /* --------------------------------------------------------------------- */
  /* 通用工具                                                               */
  /* --------------------------------------------------------------------- */

  /** hasOwnProperty 安全包装。 */
  function hasOwn(obj, key) {
    return Object.prototype.hasOwnProperty.call(obj, key);
  }

  /** 归一化任意语言输入：es*→es，zh*→zh，en*→en，其余→''（非法值被忽略）。 */
  function normalizeLang(raw) {
    var s = String(raw == null ? '' : raw).toLowerCase();
    if (s.indexOf('es') === 0) { return 'es'; }
    if (s.indexOf('zh') === 0) { return 'zh'; }
    if (s.indexOf('en') === 0) { return 'en'; }
    return '';
  }

  /** 读取并规范化 window.I18N_DICT，缺失分支一律为空对象，绝不抛错。 */
  function sanitizeDict(dict) {
    var d = dict || {};
    return {
      en: d.en || {},
      es: d.es || {},
      zh: d.zh || {}
    };
  }

  /** 当前有效字典：setDict 注入值 > window.I18N_DICT > 空字典。 */
  function getDict() {
    return sanitizeDict(overrideDict || global.I18N_DICT || null);
  }

  /** 解析 data-i18n-attr="attr:key" 的中间冒号；格式非法时返回 null。 */
  function parseAttrMarker(raw) {
    var s = String(raw == null ? '' : raw);
    var i = s.indexOf(':');
    if (i <= 0 || i === s.length - 1) { return null; }
    return { attr: s.slice(0, i), key: s.slice(i + 1) };
  }

  /**
   * 取值策略（架构 §3.1 / §5.2）：
   * 目标语言命中 → 用译文；否则回落 en 字典；再否则回落 DOM 快照。绝不产生空白。
   * @param {Object} dict 规范化后的三语字典
   * @param {string} lang 目标语言码
   * @param {string} key 字典 key
   * @param {string} fallback 原始 DOM 快照值
   * @returns {string} 最终要写入 DOM 的字符串
   */
  function resolveTranslation(dict, lang, key, fallback) {
    if (!key) { return fallback; }
    var target = dict[lang] || {};
    if (hasOwn(target, key) && typeof target[key] === 'string') { return target[key]; }
    var en = dict.en || {};
    if (hasOwn(en, key) && typeof en[key] === 'string') { return en[key]; }
    return fallback;
  }

  /* --------------------------------------------------------------------- */
  /* 语言检测与持久化                                                       */
  /* --------------------------------------------------------------------- */

  /**
   * 语言检测：URL ?lang > localStorage['listo.lang'] > navigator.language 前缀 > en。
   * localStorage 读写包 try/catch，隐私模式 / file:// 下静默降级。
   * @returns {string} en | es | zh
   */
  function detectLang() {
    var urlLang = '';
    try {
      urlLang = new global.URLSearchParams(global.location.search).get('lang') || '';
    } catch (e) {
      urlLang = '';
    }
    var fromUrl = normalizeLang(urlLang);
    if (fromUrl) { return fromUrl; }

    var stored = '';
    try {
      stored = global.localStorage.getItem(STORAGE_KEY) || '';
    } catch (e) {
      stored = '';
    }
    var fromStorage = normalizeLang(stored);
    if (fromStorage) { return fromStorage; }

    var navLang = '';
    try {
      navLang = global.navigator.language || '';
    } catch (e) {
      navLang = '';
    }
    var fromNav = normalizeLang(navLang);
    if (fromNav) { return fromNav; }

    return 'en';
  }

  /** 检测结果一律写回 localStorage，保证跨页一致（相对链接无需带 ?lang）。 */
  function persistLang(lang) {
    try {
      global.localStorage.setItem(STORAGE_KEY, lang);
    } catch (e) {
      /* 隐私模式 / 存储配额受限时静默忽略，不影响本次会话切换 */
    }
  }

  /**
   * 用户主动切换时用 history.replaceState 同步地址栏 ?lang（仅当前地址，不改任何 href）。
   * file:// 或不支持 replaceState 的环境直接跳过。
   */
  function syncUrlLang(lang) {
    try {
      if (!global.history || typeof global.history.replaceState !== 'function') { return; }
      var url = new global.URL(global.location.href);
      url.searchParams.set('lang', lang);
      global.history.replaceState(null, '', url.href);
    } catch (e) {
      /* file:// 下可能被浏览器拒绝，忽略即可 */
    }
  }

  /** 渲染完成后移除 FOUC 隐藏标记；与内联脚本的 1 秒兜底双保险。 */
  function clearPending() {
    try {
      document.documentElement.removeAttribute(PENDING_ATTR);
    } catch (e) {
      /* noop */
    }
  }

  /* --------------------------------------------------------------------- */
  /* 快照与渲染                                                             */
  /* --------------------------------------------------------------------- */

  /** 为单个标记元素建立原始 DOM 快照。 */
  function snapshotElement(el) {
    var snap = { el: el, text: null, html: null, attrs: [] };

    if (el.hasAttribute(TEXT_ATTR)) {
      snap.text = el.textContent;
    }
    if (el.hasAttribute(HTML_ATTR)) {
      snap.html = el.innerHTML;
    }
    if (el.hasAttribute(ATTR_ATTR)) {
      var parsed = parseAttrMarker(el.getAttribute(ATTR_ATTR));
      if (parsed) {
        snap.attrs.push({
          attr: parsed.attr,
          key: parsed.key,
          value: el.getAttribute(parsed.attr)
        });
      }
    }
    return snap;
  }

  /** 遍历全部标记元素建立快照（只在初始化时执行一次）。 */
  function snapshotDOM() {
    snapshots = [];
    var els = document.querySelectorAll(MARK_SELECTOR);
    for (var i = 0; i < els.length; i += 1) {
      snapshots.push(snapshotElement(els[i]));
    }
  }

  /** 用快照还原单个元素（en 模式专用，保证英文逐字、逐标签与改造前一致）。 */
  function restoreSnapshot(snap) {
    if (snap.text !== null) {
      snap.el.textContent = snap.text;
    }
    if (snap.html !== null) {
      snap.el.innerHTML = snap.html;
    }
    snap.attrs.forEach(function (a) {
      if (a.value === null) {
        snap.el.removeAttribute(a.attr);
      } else {
        snap.el.setAttribute(a.attr, a.value);
      }
    });
  }

  /** 对 es/zh 用字典原位替换；缺 key 时按 resolveTranslation 回落。 */
  function renderWithDict(lang) {
    var dict = getDict();
    snapshots.forEach(function (snap) {
      if (snap.text !== null) {
        var textKey = snap.el.getAttribute(TEXT_ATTR);
        snap.el.textContent = resolveTranslation(dict, lang, textKey, snap.text);
      }
      if (snap.html !== null) {
        var htmlKey = snap.el.getAttribute(HTML_ATTR);
        snap.el.innerHTML = resolveTranslation(dict, lang, htmlKey, snap.html);
      }
      snap.attrs.forEach(function (a) {
        var fallback = a.value === null ? '' : a.value;
        snap.el.setAttribute(a.attr, resolveTranslation(dict, lang, a.key, fallback));
      });
    });
  }

  /** 同步 <html lang> 与 document.title（title 元素本身也是标记元素，此处再显式补一句更稳）。 */
  function syncHead(lang) {
    document.documentElement.setAttribute('lang', LANG_MAP[lang] || 'en');
    var titleEl = document.querySelector('title[' + TEXT_ATTR + ']');
    if (titleEl) {
      document.title = titleEl.textContent;
    }
  }

  /** 同步切换器状态：aria-pressed / aria-current / .is-active 三者一致。 */
  function syncSwitcher(lang) {
    var buttons = document.querySelectorAll('.lang-switch .lang-btn[data-lang]');
    for (var i = 0; i < buttons.length; i += 1) {
      var btn = buttons[i];
      var active = btn.getAttribute('data-lang') === lang;
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      if (active) {
        btn.classList.add('is-active');
        btn.setAttribute('aria-current', 'true');
      } else {
        btn.classList.remove('is-active');
        btn.removeAttribute('aria-current');
      }
    }
  }

  /**
   * 应用语言：渲染 + 同步 head/切换器 + 持久化 + 清理 FOUC。
   * @param {string} lang 目标语言码
   * @param {boolean} updateUrl 是否同步地址栏 ?lang（初始化时为 false）
   */
  function applyLang(lang, updateUrl) {
    var safeLang = LANG_MAP[lang] ? lang : 'en';
    currentLang = safeLang;

    if (safeLang === 'en') {
      snapshots.forEach(restoreSnapshot);
    } else {
      renderWithDict(safeLang);
    }

    syncHead(safeLang);
    syncSwitcher(safeLang);
    persistLang(safeLang);
    if (updateUrl) { syncUrlLang(safeLang); }
    clearPending();
  }

  /** 用户点击切换器按钮。 */
  function onLangClick(lang) {
    var safeLang = LANG_MAP[lang] ? lang : '';
    if (!safeLang) { return; }
    applyLang(safeLang, true);
  }

  /** 给三枚语言按钮绑定点击事件（按钮文字 EN/ES/中文 不翻译）。 */
  function bindSwitcher() {
    var buttons = document.querySelectorAll('.lang-switch .lang-btn[data-lang]');
    for (var i = 0; i < buttons.length; i += 1) {
      (function (btn) {
        btn.addEventListener('click', function (ev) {
          if (ev && typeof ev.preventDefault === 'function') { ev.preventDefault(); }
          onLangClick(btn.getAttribute('data-lang'));
        });
      })(buttons[i]);
    }
  }

  /** 引擎初始化：先快照 → 再检测 → 持久化 → 渲染 → 绑定切换器 → 解除隐藏。 */
  function init() {
    if (initialized) { return; }
    initialized = true;
    snapshotDOM();
    currentLang = detectLang();
    applyLang(currentLang, false);
    bindSwitcher();
    clearPending();
  }

  /* --------------------------------------------------------------------- */
  /* DictValidator —— 供 T04 与 QA 使用的校验辅助（挂到 window.i18nCheck）   */
  /* --------------------------------------------------------------------- */

  /** 收集当前文档中全部标记 key（去重，含属性 key）。 */
  function collectDOMKeys() {
    var keys = [];
    function add(key) {
      if (key && keys.indexOf(key) === -1) { keys.push(key); }
    }
    var els = document.querySelectorAll(MARK_SELECTOR);
    for (var i = 0; i < els.length; i += 1) {
      add(els[i].getAttribute(TEXT_ATTR));
      add(els[i].getAttribute(HTML_ATTR));
      var raw = els[i].getAttribute(ATTR_ATTR);
      if (raw) {
        var parsed = parseAttrMarker(raw);
        if (parsed) { add(parsed.key); }
      }
    }
    return keys;
  }

  /** 从 HTML 字符串抽取标签骨架序列（标签名 + 排序后的属性名/值）。 */
  function extractTagSkeleton(html) {
    var out = [];
    var re = /<\/?([a-zA-Z][a-zA-Z0-9-]*)\b([^>]*)>/g;
    var attrRe = /([:a-zA-Z][\w:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
    var m;
    while ((m = re.exec(String(html == null ? '' : html))) !== null) {
      var closing = m[0].indexOf('</') === 0;
      var attrs = [];
      var a;
      while ((a = attrRe.exec(m[2] || '')) !== null) {
        attrs.push(a[1] + '=' + (a[2] !== undefined ? a[2] : (a[3] !== undefined ? a[3] : a[4])));
      }
      attrs.sort();
      out.push((closing ? '/' : '') + m[1].toLowerCase() + (attrs.length ? '[' + attrs.join('|') + ']' : ''));
    }
    return out;
  }

  /** 抽取受保护 token：实体、数字、URL、邮箱、指定常量字面量。 */
  function extractProtectedTokens(text) {
    var s = String(text == null ? '' : text);
    var tokens = [];
    function addAll(re) {
      var m;
      while ((m = re.exec(s)) !== null) { tokens.push(m[0]); }
    }
    addAll(/&[a-zA-Z]+;/g);                       // &rarr; &amp; &middot; &eacute; &copy; &larr;
    // 只取纯数字（含小数如 6.99 / 59.99），不吞尾随的逗号或句点，
    // 否则 "under 13," / "de 13 años" 会被误判为 token 不一致。
    addAll(/\d+(?:\.\d+)?/g);                     // 数字、价格、日期、章节号
    addAll(/https?:\/\/[^\s<>"']+/g);             // URL
    addAll(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g);    // 邮箱
    return tokens;
  }

  /** 受保护专名字面量（架构 §7.2）；用于确认译文未改写品牌/系统专名。 */
  var PROTECTED_LITERALS = [
    'Listo', 'App Store', 'StoreKit', 'Apple Account', 'iOS Settings',
    'Privacy & Security', 'Microphone', 'Speech Recognition', 'COPPA',
    'CCPA/CPRA', 'SFSpeechRecognizer', 'requiresOnDeviceRecognition = true',
    'iOS 17+'
  ];

  /**
   * 不翻译白名单（架构 §3.4 / §7.2）：这些项按设计本就不进字典，
   * checkKeyParity 不得把它们误报为"缺 key / 孤儿 key"。
   */
  var WHITELIST_KEYS = [
    'December 14, 2026', 'com.zsd.listo', 'iOS 17+', 'Version 1.0.0',
    'index.html', 'privacy.html', 'terms.html', 'support.html',
    'yctou2026@163.com', 'https://apps.apple.com/'
  ];

  var DictValidator = {
    /**
     * key 对齐校验：三套字典 key 集合完全相等；HTML 使用的 key 三语齐全；无孤儿 key。
     * @param {Object} dict 待校验字典（默认读取当前有效字典）
     * @param {string[]} extraWhitelist 额外不翻译白名单 key（如日期/包名/文件名）
     * @returns {string[]} 错误信息数组，空数组表示通过
     */
    checkKeyParity: function (dict, extraWhitelist) {
      var d = sanitizeDict(dict || getDict());
      var errors = [];
      var whitelist = WHITELIST_KEYS.concat(extraWhitelist || []);
      var groups = [['en', d.en], ['es', d.es], ['zh', d.zh]];
      var enKeys = Object.keys(d.en).sort();

      groups.forEach(function (g) {
        var keys = Object.keys(g[1]).sort();
        enKeys.forEach(function (k) {
          if (!hasOwn(g[1], k)) { errors.push('[' + g[0] + '] 缺少 key: ' + k); }
        });
        keys.forEach(function (k) {
          if (!hasOwn(d.en, k)) { errors.push('[' + g[0] + '] 多余 key: ' + k); }
        });
      });

      var domKeys = collectDOMKeys();
      domKeys.forEach(function (k) {
        if (whitelist.indexOf(k) !== -1) { return; }
        groups.forEach(function (g) {
          if (!hasOwn(g[1], k)) { errors.push('[' + g[0] + '] HTML 使用的 key 字典缺失: ' + k); }
        });
      });
      enKeys.forEach(function (k) {
        if (whitelist.indexOf(k) === -1 && domKeys.indexOf(k) === -1) {
          errors.push('孤儿 key（HTML 未使用）: ' + k);
        }
      });

      return errors;
    },

    /**
     * 标签骨架校验：剥掉文本后比对 en / 译文 的标签序列（标签名、属性名/值、class）。
     * @param {string} enHTML 英文完整 innerHTML 模板
     * @param {string} targetHTML 译文完整 innerHTML 字符串
     * @returns {string[]} 错误信息数组，空数组表示通过
     */
    checkTagSkeleton: function (enHTML, targetHTML) {
      var enTags = extractTagSkeleton(enHTML);
      var targetTags = extractTagSkeleton(targetHTML);
      var errors = [];
      var max = Math.max(enTags.length, targetTags.length);
      for (var i = 0; i < max; i += 1) {
        if (enTags[i] !== targetTags[i]) {
          errors.push('标签骨架不一致（第 ' + (i + 1) + ' 个标签）: en=' +
            (enTags[i] === undefined ? '(无)' : enTags[i]) + ' / target=' +
            (targetTags[i] === undefined ? '(无)' : targetTags[i]));
        }
      }
      return errors;
    },

    /**
     * 受保护 token 校验：实体/数字/URL/邮箱必须逐一出现且相同；专名字面量不得丢失。
     * @param {string} en 英文原文或 innerHTML 模板
     * @param {string} target 译文
     * @param {string} kind 用于错误信息定位的标识（一般传 key）
     * @returns {string[]} 错误信息数组，空数组表示通过
     */
    checkProtectedTokens: function (en, target, kind) {
      var label = kind || '(key)';
      var errors = [];
      // 口径（架构师确认）：en 值中的每个受保护 token 必须在同 key 译文中出现，
      // 只做单向存在性校验（含重复次数），不按整短语比对，也不因译文多出 token 报错。
      // 例：EN "6 scenarios" → ES "6 situaciones" / ZH "6 个场景" 均通过。
      var remaining = extractProtectedTokens(target).slice();
      extractProtectedTokens(en).forEach(function (token) {
        var idx = remaining.indexOf(token);
        if (idx === -1) {
          errors.push('[' + label + '] 译文缺失受保护 token: ' + token);
        } else {
          remaining.splice(idx, 1);
        }
      });

      // 专名字面量：仅把 &amp; 解码为 &，其余实体保持原样。
      function decodeAmp(s) { return String(s == null ? '' : s).replace(/&amp;/g, '&'); }
      var enPlain = decodeAmp(en);
      var targetPlain = decodeAmp(target);
      PROTECTED_LITERALS.forEach(function (literal) {
        if (enPlain.indexOf(literal) !== -1 && targetPlain.indexOf(literal) === -1) {
          errors.push('[' + label + '] 译文缺失受保护专名: ' + literal);
        }
      });
      return errors;
    }
  };

  /* --------------------------------------------------------------------- */
  /* 对外 API                                                               */
  /* --------------------------------------------------------------------- */
  var engine = {
    init: init,
    detectLang: detectLang,
    snapshotDOM: snapshotDOM,
    applyLang: function (lang) { applyLang(lang, true); },
    getLang: function () { return currentLang; },
    /**
     * 运行期覆盖字典（T04 合入 es/zh 译文用），覆盖后立即按当前语言重渲染。
     * @param {Object} dict { en:{}, es:{}, zh:{} }
     */
    setDict: function (dict) {
      overrideDict = dict || null;
      applyLang(currentLang, false);
    },
    /** 丢弃 setDict 注入值，回退到读取 window.I18N_DICT。 */
    reloadDict: function () {
      overrideDict = null;
      applyLang(currentLang, false);
    },
    /** 当前文档中使用的全部 key（供 T04 / QA 核对）。 */
    keysInDOM: collectDOMKeys
  };

  global.i18n = engine;
  global.i18nCheck = DictValidator;

  /* defer 脚本在 DOMContentLoaded 前执行；兼容动态加载时已 ready 的情况。 */
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})(window);
