const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const vm = require("node:vm");

// Run the browser scripts with their in-memory store and a controllable clock.
function setup() {
  const context = vm.createContext({ window: {}, DOMException, now: Date.parse("2026-12-16T14:59:59Z"), draw: 0.1 });
  vm.runInContext("Date.now = () => now; Math.random = () => draw;", context);
  for (const file of ["tonegame-data.js", "pinyingame-data.js", "grammar-data.js", "mission-progress.js"]) {
    vm.runInContext(readFileSync(join(__dirname, "..", file), "utf8"), context);
  }
  return { context, update: context.window.ChaiGoMissionProgress.updateProgress };
}

function round(type, level, id, timestamp, score = 3) {
  return { type, level, sessionKey: `${type}:${id}`, timestamp, score, total: 3 };
}

test("six standard badges are followed by the original badge and four distinct partners", () => {
  const { BADGES, applyProgress } = require("../mission-progress.js");
  assert.equal(BADGES.length, 11);
  const partners = BADGES.filter((badge) => badge.partnerId);
  assert.deepEqual(partners.map((badge) => badge.name), ["寶寶", "花花", "小音", "草莓", "雷醬"]);
  assert.deepEqual(partners, BADGES.slice(6));
  assert.equal(partners[0].id, "chaigo");
  assert.equal(partners[0].image, "./img/partner-baobao.webp");
  assert.equal(new Set(partners.map((badge) => badge.image)).size, 5);
  assert.ok(partners.every((badge) => badge.cost === 200));
  const records = [{ id: "checkin", type: "checkin", points: 400 }];
  const redeem = () => applyProgress(records, [], { type: "redeem", id: "chaigo" },
    (entry) => records.push(entry), false, {});
  assert.equal(redeem().balance, 200);
  const repeat = redeem();
  assert.equal(repeat.outcome, "already-redeemed");
  assert.equal(repeat.balance, 200);
});

test("each previous character exchange stays owned and can be equipped without paying again", () => {
  const { applyProgress } = require("../mission-progress.js");
  const records = [
    { id: "checkin", type: "checkin", points: 1000 },
    ...["huahua", "xiaoyin", "caomei", "leijiang"].map((rewardId) => ({
      id: `reward:${rewardId}`, type: "reward", rewardId, points: -200, equipped: rewardId === "xiaoyin",
    })),
  ];
  const run = (action) => applyProgress(records, [], action, () => {}, false, {});
  const initial = run();
  assert.deepEqual([...initial.badges.keys()], ["huahua", "xiaoyin", "caomei", "leijiang"]);
  assert.equal(initial.equipped, "xiaoyin");
  assert.equal(initial.activities.size, records.length);
  assert.equal(initial.tickets.size, 0);
  assert.equal(run({ type: "equip", id: "chaigo" }).outcome, "not-owned");
  for (const id of initial.badges.keys()) {
    assert.equal(run({ type: "redeem", id }).outcome, "already-redeemed");
    assert.equal(run({ type: "equip", id }).equipped, id);
    assert.equal(records.filter((entry) => entry.equipped).length, 1);
  }
  run({ type: "equip", id: null });
  assert.equal(run().equipped, undefined);
  assert.equal(run().balance, 200);
});

test("one LV1 question per JST day, pinyin retries without points and a tone question tomorrow", async () => {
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
  const tone = await update([], { type: "daily", day: next.today, response: next.daily.question.answer });
  assert.equal(tone.daily.correct, true);
});

test("daily LV1 grammar keeps the shuffled cards, permits retries and unlocks a single stamp", async () => {
  const { context, update } = setup();
  context.draw = 0.5;
  const { daily, today } = await update([]);
  assert.equal(daily.kind, "grammar");
  assert.equal(daily.question.level, 1);
  const answer = (response) => update([], { type: "daily", day: today, response });
  const stamp = () => update([], { type: "checkin", day: today });
  const wrong = daily.cards.join(" ");
  const right = daily.question.words.join(" ");
  assert.notEqual(right, wrong);
  await assert.rejects(answer(1), /Invalid daily answer/);
  await assert.rejects(answer(daily.cards.slice(1).join(" ")), /Invalid daily answer/);
  assert.equal((await answer(wrong)).daily.correct, false);
  assert.equal((await stamp()).outcome, "locked");
  context.draw = 0.1;
  const reload = await update([]);
  assert.equal(reload.daily.cards.join(" "), wrong);
  assert.equal(reload.daily.response, wrong);
  assert.equal((await answer(right)).daily.correct, true);
  assert.equal((await answer(wrong)).daily.response, right);
  const stamped = await stamp();
  assert.ok(stamped.activities.has(`checkin:${today}`));
  assert.equal(stamped.balance, 0);
  assert.equal((await stamp()).outcome, "already-checked-in");
  context.draw = 0.5;
  context.now += 1000;
  const { daily: tomorrow } = await update([]);
  assert.equal(tomorrow.kind, "grammar");
  assert.notEqual(tomorrow.question.id, daily.question.id);
  assert.equal(tomorrow.response, undefined);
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

test("the radar counts awarded subject points before redemption, independent of bonuses", () => {
  const { learningStats, applyProgress } = require("../mission-progress.js");
  const now = Date.parse("2026-12-16T14:59:59Z");
  const data = [
    { id: "stage:tone:line", type: "tone", day: "2026-10-01", points: 5 },
    { id: "checkin:2026-12-15", type: "checkin", day: "2026-12-15", points: 30 },
    { id: "reward:panda", type: "reward", points: -25 },
  ];
  const progress = applyProgress(data, [
    round("tone", 1, "one", now), round("tone", 1, "two", now),
    round("pinyin", 1, "one", now), round("pinyin", 2, "two", now, 1),
  ], null, () => {}, false, {}, now);
  assert.equal(progress.balance, 20);
  assert.equal(progress.earned, 45);
  const stats = learningStats(progress);
  assert.deepEqual(stats.subjects, { tone: 10, pinyin: 5, grammar: null });
  assert.equal(stats.streak.current, 1);
  assert.equal(stats.missions.percent, 7);
});

test("mission completion uses unique check-ins over the last 14 Tokyo days, including today", () => {
  const { learningStats } = require("../mission-progress.js");
  const activities = new Map();
  const stats = (today) => learningStats({ activities, today });
  assert.deepEqual(stats("2026-12-31").missions, { completed: 0, days: 14, percent: 0 });
  for (const day of ["2026-12-18", "2026-12-19", "2026-12-30", "2026-12-31"]) {
    activities.set(day, { type: "checkin", day, points: 0 });
  }
  activities.set("duplicate", activities.get("2026-12-31"));
  activities.set("daily", { type: "daily", day: "2027-01-01", correct: true, points: 0 });
  // Dec 19 to Jan 1 inclusive. Solving today's question alone does not count.
  assert.deepEqual(stats("2027-01-01").missions, { completed: 3, days: 14, percent: 21 });
  assert.equal(stats("2027-01-01").streak.current, 2);
  assert.equal(stats("2027-01-02").streak.current, 0);
  activities.set("2027-01-01", { type: "checkin", day: "2027-01-01", points: 0 });
  assert.equal(stats("2027-01-01").missions.percent, 29);
  assert.equal(stats("2027-01-01").streak.current, 3);
  assert.equal(stats("2026-12-31").missions.completed, 4);
});

test("radar keeps raw totals beyond the chart range and supports a full streak", () => {
  const { learningStats } = require("../mission-progress.js");
  const activities = new Map();
  for (let day = 1; day <= 20; day++) {
    activities.set(day, { type: "checkin", day: "2026-12-" + String(day).padStart(2, "0") });
  }
  activities.set("grammar", { type: "grammar", points: 5 });
  activities.set("pinyin", { type: "pinyin", points: 140 });
  const stats = learningStats({ activities, today: "2026-12-20" });
  assert.deepEqual(stats.streak, { current: 20, longest: 20 });
  assert.deepEqual(stats.missions, { completed: 14, days: 14, percent: 100 });
  assert.deepEqual(stats.subjects, { tone: 0, pinyin: 140, grammar: 5 });
});
