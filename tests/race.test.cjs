const test = require("node:test");
const assert = require("node:assert/strict");
const { speed, finishTime, practice, standings, position, profile, score, weights, boosts,
  themes, nextTheme, weeklyTheme, WEEK } = require("../race-engine.js");
const { BADGES, applyProgress, dayKey } = require("../mission-progress.js");

const partners = BADGES.map((badge) => badge.partnerId).filter(Boolean);
const today = "2026-12-20";
const player = profile([
  { type: "tone", points: 100, day: today },
  { type: "reward", rewardId: "panda", equipped: true, points: -25 },
], today);

test("themes rotate across all five radar axes and can reverse the winning order", () => {
  const other = profile([{ type: "pinyin", points: 100, day: today }], today);
  const rotated = new Set();
  let theme = weeklyTheme(Date.now());
  for (let i = 0; i < 5; i++) {
    assert.equal(theme, weeklyTheme(Date.now() + i * WEEK));
    rotated.add(theme);
    assert.deepEqual(Object.keys(weights[theme]), themes);
    assert.equal(Object.values(weights[theme]).reduce((sum, n) => sum + n, 0), 100);
    assert.equal(weights[theme][theme], 40);
    theme = nextTheme(theme);
  }
  assert.equal(rotated.size, 5);
  assert.equal(theme, weeklyTheme(Date.now()));
  assert.equal(score(player, "tone").points, 48);
  assert.equal(score(player, "pinyin").points, 18);
  assert.ok(score(player, "tone").points > score(other, "tone").points);
  assert.ok(score(player, "pinyin").points < score(other, "pinyin").points);
});

test("only the equipped badge boosts its weighted axes and all badges have distinct effects", () => {
  assert.deepEqual(Object.keys(boosts).sort(), BADGES.map(({ id }) => id).sort());
  const records = [
    { type: "tone", points: 140, day: today }, { type: "pinyin", points: 40, day: today },
    { type: "grammar", points: 90, day: "2026-12-21" },
    { type: "reward", rewardId: "panda" }, { type: "reward", rewardId: "master" },
  ];
  const plain = profile(records, today);
  assert.deepEqual(plain.ratios, { tone: 1, pinyin: 0.4, grammar: null, streak: 0, missions: 0 });
  assert.equal(score(plain, "tone").points, 50);
  const bonus = (rewardId) => score(profile([...records, { type: "reward", rewardId, equipped: true }], today), "tone").bonus;
  assert.equal(bonus("master"), 2.5);
  assert.equal(bonus("huahua"), 5.5);
  assert.equal(bonus("lantern"), 0);
  assert.equal(bonus("unknown"), 0);
  const patterns = BADGES.map(({ id }) => themes.map((axis) => boosts[id][axis] ?? 0).join(","));
  assert.equal(new Set(patterns).size, BADGES.length);
});

test("zero-point stamps count toward the current streak and 14-day completion rate", () => {
  const stamps = Array.from({ length: 18 }, (_, i) => ({
    type: "checkin", points: 0, day: dayKey(Date.parse(today) - i * 86400000),
  }));
  assert.equal(profile(stamps, today).ratios.streak, 1);
  assert.equal(profile(stamps, today).ratios.missions, 1);
  assert.equal(profile(stamps.slice(2), today).ratios.streak, 0);
  assert.equal(profile(stamps.slice(2), today).ratios.missions, 0.86);
  const week = profile(stamps.slice(0, 7), today);
  assert.equal(score(week, "missions").points, 32.5);
  assert.equal(score(week, "tone").points, 12.5);
});

test("practice includes the selected partner and two to four distinct opponents", () => {
  for (const partner of partners) {
    for (const count of [3, 4, 5]) {
      const race = practice(partners, partner, player, count, "tone");
      assert.equal(race.length, count);
      assert.equal(new Set(race.map(({ partnerId }) => partnerId)).size, count);
      assert.deepEqual(race[0], { partnerId: partner, ...score(player, "tone"), mine: true });
      assert.ok(race.slice(1).every((runner) => runner.cpu && !runner.mine && runner.points >= 0 && runner.theme === "tone"));
    }
  }
  for (const count of [2, 6]) assert.throws(() => practice(partners, partners[0], player, count, "tone"), RangeError);
});

test("spending points preserves radar credit, while unequipped rewards grant no bonus", () => {
  const now = Date.now();
  const games = ["tone", "pinyin"].map((type) => ({
    type, sessionKey: type, level: 1, timestamp: now, score: 3, total: 3,
  }));
  const records = [{ id: "checkin", type: "checkin", points: 30, day: dayKey(now) }];
  const progress = applyProgress(records, games, { type: "redeem", id: "panda" }, () => {}, false, {}, now);
  assert.equal(progress.balance, 15);
  assert.equal(progress.earned, 40);
  assert.equal(speed(0), 1);
  const result = score(profile(progress.activities), "tone");
  assert.equal(result.bonus, 0);
  assert.ok(finishTime(result.points) < finishTime(score(profile(records), "tone").points));
  assert.ok(result.points < progress.earned);
  assert.ok(finishTime(10000) < finishTime(1000));
});

test("all lanes move forward, finish at their calculated time and share ranks on ties", () => {
  const runners = standings([20, 0, 20, 500, 5].map((points) => ({ points })));
  assert.deepEqual(runners.map(({ rank }) => rank), [2, 5, 2, 1, 4]);
  assert.equal(runners[0].time, runners[2].time);
  for (const runner of runners) {
    let previous = position(runner, -1000);
    assert.equal(previous, 0);
    for (let step = 1; step <= 100; step++) {
      const next = position(runner, runner.time * (step / 100));
      assert.ok(next > previous && next <= 1);
      previous = next;
    }
    assert.equal(previous, 1);
    assert.equal(position(runner, 15000), 1);
  }
});

test("room requests reject invalid codes and partners before accessing storage", async () => {
  const { runLearningOperation } = await import("../api/auth/_learning.js");
  for (const action of [
    { type: "create", partnerId: "panda" },
    { type: "join", code: "ABCD1234", partnerId: "unknown" },
    { type: "status" }, { type: "start", code: ["ABCD1234"] }, { type: "leave", code: "ABC" },
  ]) {
    await assert.rejects(runLearningOperation(null, "player", { operation: "race", action }), { status: 400 });
  }
});

test("room membership and start are authoritative and do not expose LINE identities", async () => {
  const { runLearningOperation } = await import("../api/auth/_learning.js");
  // Emulate the versioned room row so simultaneous requests share a revision.
  let room;
  let hosted = 0;
  const activities = [
    { id: "tone", type: "tone", day: dayKey(Date.now()), points: 100 },
    { id: "reward:panda", type: "reward", rewardId: "panda", points: -25, equipped: true },
  ];
  function sql(parts, ...params) {
    const query = parts.join("?").trim();
    if (query.startsWith("INSERT INTO chaigo_learning_accounts")) return [{ activities, hosted_races: ++hosted }];
    if (query.startsWith("SELECT activities")) return [{ activities }];
    if (query.startsWith("INSERT INTO chaigo_race_rooms")) {
      room = { revision: 0, members: JSON.parse(params[1]), starts_at: null };
      return [{}];
    }
    if (query.startsWith("SELECT members")) return [structuredClone(room)];
    if (query.startsWith("UPDATE chaigo_race_rooms")) {
      if (params.at(-1) !== room.revision) return [];
      room = { revision: room.revision + 1, members: JSON.parse(params[0]), starts_at: params[1] };
      return [{}];
    }
    assert.match(query, /^DELETE FROM chaigo_race_rooms/);
    return [];
  }
  const play = (user, type, code) => runLearningOperation(sql, user, {
    operation: "race", action: { type, code, partnerId: "baobao", points: 9999, theme: "grammar", badgeId: "master" },
  });
  const { code, runners } = await play("first", "create");
  assert.deepEqual(runners, [{ partnerId: "baobao", points: 48, theme: "tone", badgeId: "panda", bonus: 8, mine: true }]);
  await assert.rejects(play("other", "status", code), { status: 404 });
  await play("second", "join", code);
  await assert.rejects(play("first", "start", code), /3人/);
  await play("third", "join", code);
  await assert.rejects(play("second", "start", code), { status: 403 });
  await play("first", "leave", code);
  const attempts = await Promise.allSettled(["a", "b", "c", "d"].map((id) => play(id, "join", code)));
  assert.equal(attempts.filter(({ status }) => status === "fulfilled").length, 3);
  const roster = (await play("second", "join", code)).runners;
  assert.equal(roster.length, 5);
  assert.equal(new Set(roster.map((r) => r.partnerId)).size, 5);
  assert.ok(roster[0].mine);
  assert.ok(roster.every((r) => r.points === 48 && r.theme === "tone"));
  assert.ok(roster.slice(1).every((r) => !("badgeId" in r || "userId" in r || "ratios" in r)));
  activities[1].equipped = false;
  const started = await play("second", "start", code);
  assert.ok(started.startIn > 0);
  await assert.rejects(play("late", "join", code), /始まって/);
  assert.deepEqual((await play("second", "status", code)).runners, roster);
  const next = await play("first", "create");
  assert.equal(next.runners[0].theme, "pinyin");
  assert.equal(next.runners[0].points, 15);
});
