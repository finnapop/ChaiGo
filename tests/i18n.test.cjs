const assert = require("node:assert/strict");
const { readFileSync, readdirSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");
const { QUESTIONS_BY_LEVEL } = require("../grammar-data.js");
const { BADGES, REWARDS } = require("../mission-progress.js");

const root = join(__dirname, "..");
const read = (file) => readFileSync(join(root, file), "utf8");
const window = {};
runInNewContext(read("translations.js"), { window });
const messages = window.ChaiGoMessages;

test("translation variants preserve each message’s interpolation parameters", () => {
  const parameters = (text) => (text.match(/\{\d+\}/g) || []).sort();
  for (const [key, translations] of Object.entries(messages)) {
    assert.ok(translations.length === 2 || translations.length === 3, key);
    for (const translation of translations) {
      assert.ok(translation.trim(), key);
      assert.deepEqual(parameters(translation), parameters(key), key);
    }
  }
});

test("all site pages load the language switch before the components and have translated UI copy", () => {
  for (const file of readdirSync(root).filter((name) => name.endsWith(".html"))) {
    const html = read(file);
    const scripts = [...html.matchAll(/<script defer src="\.\/(.+?)"/g)].map((match) => match[1]);
    const setup = scripts.indexOf("i18n.js");
    assert.ok(scripts.includes("translations.js") && scripts.indexOf("translations.js") < setup, file);
    assert.ok(setup < scripts.indexOf("line-login.js"), file);
    assert.ok(html.includes('href="./i18n.css"') && html.includes('id="lineAccount"'), file);

    // The site uses plain HTML with Japanese as the default. Ignore inline programs,
    // decorative English headings and the actual Chinese vocabulary being studied.
    const markup = html.replace(/<!--[^]*?-->|<(script|style)\b[^]*?<\/\1>/g, "");
    const copy = markup.replace(/<[^>]*>/g, "\n").split("\n");
    for (const [, value] of markup.matchAll(/(?:aria-label|placeholder|alt|title|content)="([^"]+)"/g)) {
      copy.push(value);
    }
    for (const value of copy) {
      const key = value.trim().replace(/\s+/g, " ");
      if (/[ぁ-んァ-ヴ]/.test(key)) assert.ok(messages[key], file + " — " + key);
    }
    for (const [, key] of markup.matchAll(/data-i18n="([^"]+)"/g)) {
      assert.equal(messages[key]?.length, 3, key);
    }
  }
});

test("localized grammar clues keep the answer hidden and reward names have translations", () => {
  for (const { prompt, hint, orders } of Object.values(QUESTIONS_BY_LEVEL).flat()) {
    assert.ok(messages[prompt] && messages[hint], prompt);
    for (const answer of orders) {
      assert.ok(!messages[prompt][0].includes(answer.replaceAll(" ", "")), prompt);
    }
  }
  for (const { title } of [...BADGES, ...REWARDS]) assert.ok(messages[title], title);
});
