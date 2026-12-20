(() => {
  "use strict";

  const messages = window.ChaiGoMessages ?? {};
  const japanese = { lang: "ja", label: "日", name: "日本語", column: 2 };
  const languages = [
    { lang: "zh-Hant", label: "中", name: "繁體中文", column: 0 },
    japanese,
    { lang: "en", label: "EN", name: "English", column: 1 },
  ];
  const storageKey = "chaigo.language";
  const root = document.documentElement;
  const embedded = root.dataset.embed === "hero";
  const bindings = new WeakMap();
  const sources = new WeakMap();
  const formats = new Map();
  const attributes = ["aria-label", "title", "alt", "placeholder", "content", "data-return-hint"];
  let language;
  let column;

  function preference() {
    try {
      if (embedded && parent !== window && parent.ChaiGoI18n) return parent.document.documentElement.lang;
      return localStorage.getItem(storageKey);
    } catch {
      return language;
    }
  }

  function t(key, ...values) {
    if (typeof key === "function") return key();
    const message = messages[key]?.[column] ?? String(key);
    return values.length ? message.replace(/\{(\d+)\}/g, (_, i) => values[i]) : message;
  }

  function errorMessage(message) {
    const prefix = "ブラウザー内の Mock 記録を保存できませんでした。";
    if (message.startsWith(prefix)) return t(prefix) + t(message.slice(prefix.length));
    return t(message);
  }

  // Both the API and the offline service return the stage reward as Japanese text.
  function reward(message) {
    if (!message) return "";
    const limit = message.match(/^(.*)1日の上限（(\d+) pt）に達しました。引き続きプレイできます。$/);
    if (limit) return limit[1] + t("1日の上限（{0} pt）に達しました。引き続きプレイできます。", limit[2]);
    const credit = message.match(/^(.+)（本日 (\d+) \/ (\d+) pt）$/);
    if (credit) return t("{0}（本日 {1} / {2} pt）", credit[1], credit[2], credit[3]);
    return t(message);
  }

  function date(value, options) {
    const key = JSON.stringify(options);
    if (!formats.has(key)) formats.set(key, new Intl.DateTimeFormat(language, options));
    return formats.get(key).format(value);
  }

  // Bind to individual text nodes. Replacing a question releases its old bindings,
  // while a language change keeps inputs, audio, focus and card order intact.
  function bind(node, key, ...values) {
    sources.set(node, key);
    const render = () => { node.data = t(key, ...values); };
    bindings.set(node, render);
    render();
  }

  function text(element, key, ...values) {
    const node = document.createTextNode("");
    bind(node, key, ...values);
    element.replaceChildren(node);
  }

  function attr(element, name, key, ...values) {
    if (key == null) {
      element.removeAttribute(name);
      return;
    }
    element.setAttribute(name, t(key, ...values));
    // An Attr node also disappears when its owner removes the attribute.
    bindings.set(element.getAttributeNode(name), () => element.setAttribute(name, t(key, ...values)));
  }

  function source(element) {
    return sources.get(element.firstChild) ?? element.textContent;
  }

  function visit(tree, callback) {
    const walker = document.createTreeWalker(tree, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    for (let node = tree; node; node = walker.nextNode()) {
      if (node.nodeType === Node.TEXT_NODE) callback(node);
      if (node.nodeType !== Node.ELEMENT_NODE) continue;
      for (const name of attributes) {
        const attribute = node.getAttributeNode(name);
        if (attribute) callback(attribute);
      }
    }
  }

  // Only register known copy from the initial markup and trusted UI templates.
  // User names, game answers and other runtime data are never scanned for translations.
  function localize(tree) {
    visit(tree, (node) => {
      if (bindings.has(node) || node.parentElement?.matches("script, style, noscript")) return;
      const raw = node.textContent;
      if (!raw.trim()) return;
      const key = node.parentElement?.dataset.i18n ?? raw.trim().replace(/\s+/g, " ");
      if (!Object.hasOwn(messages, key)) return;
      if (node.nodeType === Node.ATTRIBUTE_NODE) attr(node.ownerElement, node.name, key);
      else {
        const prefix = raw.match(/^\s*/)[0];
        const suffix = raw.match(/\s*$/)[0];
        bind(node, () => prefix + t(key) + suffix);
        sources.set(node, key);
      }
    });
  }

  function switchLanguage(value) {
    const next = languages.find(({ lang }) => lang === value) ?? japanese;
    if (language === next.lang) return;
    language = next.lang;
    column = next.column;
    root.lang = language;
    formats.clear();
    visit(root, (node) => bindings.get(node)?.());
    for (const button of picker.children) {
      button.setAttribute("aria-pressed", String(button.lang === language));
    }
    window.dispatchEvent(new Event("chaigo:language-change"));
    const frame = document.querySelector(".hero-islands");
    if (frame) frame.contentWindow?.postMessage({ type: "chaigo:language", language }, location.origin === "null" ? "*" : location.origin);
  }

  const picker = document.createElement("div");
  picker.className = "language-switch";
  picker.translate = false;
  picker.setAttribute("role", "group");
  for (const { lang, label, name } of languages) {
    const button = document.createElement("button");
    button.type = "button";
    button.lang = lang;
    button.title = name;
    button.setAttribute("aria-label", name);
    button.textContent = label;
    button.addEventListener("click", () => {
      try { localStorage.setItem(storageKey, lang); } catch { /* Keep this page usable without storage. */ }
      switchLanguage(lang);
    });
    picker.append(button);
  }
  if (embedded) {
    window.addEventListener("message", (event) => {
      if (event.source === parent && event.origin === location.origin && event.data?.type === "chaigo:language") {
        switchLanguage(event.data.language);
      }
    });
  }

  window.ChaiGoI18n = Object.freeze({ t, text, bind, attr, date, errorMessage, reward, source, localize });
  switchLanguage(preference());
  attr(picker, "aria-label", "言語を選択");
  localize(root);
  if (!embedded) document.getElementById("lineAccount").before(picker);
  window.addEventListener("storage", (event) => {
    if (event.key === storageKey || event.key === null) switchLanguage(preference());
  });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) switchLanguage(preference());
  });
})();
