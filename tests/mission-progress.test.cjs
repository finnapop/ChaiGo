const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const vm = require("node:vm");

// Run the browser scripts with their in-memory store and a controllable clock.
function setup() {
  const context = vm.createContext({ window: {}, DOMException, now: Date.parse("2026-12-16T14:59:59Z"), draw: 0.1 });
  vm.runInContext("Date.now = () => now; Math.random = () => draw;", context);
  for (const file of ["tonegame-data.js", "pinyingame-data.js", "mission-progress.js"]) {
    vm.runInContext(readFileSync(join(__dirname, "..", file), "utf8"), context);
  }
  return { context, update: context.window.ChaiGoMissionProgress.updateProgress };
}

function round(type, level, id, timestamp, score = 3) {
  return { type, level, sessionKey: `${type}:${id}`, timestamp, score, total: 3 };
}

test("one LV1 question per JST day, retries without points, both question banks", async () => {
  const { context, update } = setup();
  const { daily, today } = await update([]);
  assert.equal(daily.kind, "pinyin");
  assert.equal(daily.question.level, 1);
  context.draw = 0.9;
  const wrong = await update([], { type: "daily", day: today, response: "wrong" });
  assert.equal(wrong.daily.correct, false);
  assert.equal((await update([], { type: "checkin", day: today })).outcome, "locked");
  const retry = await update([], { type: "daily", day: today, response: daily.question.pinyin });
  assert.equal(retry.daily.correct, true);
  assert.equal(retry.balance, 0);
  assert.equal((await update([])).daily.question, daily.question);
  context.now += 1000;
  const next = await update([]);
  assert.equal(next.today, "2026-12-17");
  assert.equal(next.daily.kind, "tone");
  assert.equal(next.daily.question.level, 1);
});

test("only the first 3/3 per game and level pays, with a shared daily maximum", async () => {
  const { context, update } = setup();
  const games = [
    round("tone", 1, "partial", context.now, 2),
    round("tone", 1, "first", context.now),
    round("tone", 1, "repeat", context.now),
    round("pinyin", 1, "first", context.now),
  ];
  const first = await update(games);
  assert.equal(first.balance, 10);
  assert.ok(first.activities.has("stage:tone:first"));
  assert.ok(first.activities.has("stage:pinyin:first"));
  games.push(round("tone", 2, "third", context.now), round("pinyin", 3, "extra", context.now));
  const capped = await update(games);
  assert.equal(capped.balance, 15);
  assert.equal(capped.activities.has("stage:pinyin:extra"), false);
  assert.equal((await update(games)).balance, 15);
  context.now += 1000;
  games.push(round("tone", 1, "tomorrow", context.now));
  const next = await update(games);
  assert.equal(next.balance, 20);
  assert.equal(next.stageTotals.get(next.today), 5);
});

test("streak bonuses stay independent of the daily game limit", async () => {
  const { context, update } = setup();
  for (let day = 1; day <= 14; day++) {
    const { today, daily } = await update([]);
    await update([], { type: "daily", day: today, response: daily.question.pinyin });
    const games = [1, 2, 3].map(level => round("pinyin", level, `${day}-${level}`, context.now));
    const result = await update(games, { type: "checkin", day: today });
    assert.equal(result.stageTotals.get(today), 15);
    assert.equal(result.balance, day * 15 + (day >= 7 ? 10 : 0) + (day === 14 ? 30 : 0));
    context.now += 86400000;
  }
});
