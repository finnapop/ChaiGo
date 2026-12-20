const test = require("node:test");
const assert = require("node:assert/strict");
const { DAY, dayStart, WEEK, weekStart, finishTime, weeklyTheme, score, profile } = require("../race-engine.js");
const { applyProgress } = require("../mission-progress.js");
const { crons } = require("../vercel.json");

test("the daily cron and Tokyo midnight agree across New Year and the Monday cutoff", () => {
  assert.ok(crons.some(({ path, schedule }) => path === "/api/auth/weekly-race" && schedule === "0 15 * * *"));
  const cutoff = Date.parse("2027-01-03T15:00:00Z");
  for (let offset = -6; offset <= 6; offset++) {
    const midnight = cutoff + offset * DAY;
    assert.equal(dayStart(midnight - 1), midnight - DAY);
    assert.equal(dayStart(midnight), midnight);
  }
  assert.equal(weekStart(cutoff - 1), cutoff - WEEK);
  assert.equal(weekStart(cutoff), cutoff);
  assert.equal(weekStart(cutoff + WEEK - 1), cutoff);
});

test("weekly heats contain 3–5 runners, adding CPUs only if fewer than 3 enter", async () => {
  const { runHeats } = await import("../api/auth/_weekly.js");
  for (let n = 0; n <= 60; n++) {
    const players = Array.from({ length: n }, (_, id) => ({ id, partnerId: "huahua", points: id, theme: "streak" }));
    const heats = runHeats(players);
    assert.equal(heats.length, Math.ceil(n / 5));
    for (const heat of heats) {
      assert.ok(heat.length >= 3 && heat.length <= 5);
      for (const runner of heat) {
        assert.equal(runner.time, finishTime(runner.points));
        assert.equal(runner.theme, "streak");
        assert.equal(runner.rank, 1 + heat.filter((other) => other.points > runner.points).length);
      }
    }
    const runners = heats.flat();
    assert.deepEqual(runners.filter((r) => !r.cpu).map((r) => r.id), players.map((p) => p.id));
    assert.equal(runners.filter((r) => r.cpu).length, n && n < 3 ? 3 - n : 0);
  }
});

test("a delayed weekly draw uses Sunday's badge even after multiple Monday changes", () => {
  const monday = Date.parse("2026-12-21T00:00:00+09:00");
  const records = [
    { id: "old", day: "2026-12-13", type: "tone", points: 100 },
    { id: "new", day: "2026-12-21", type: "grammar", points: 5 },
    { id: "a", type: "reward", points: -25, rewardId: "panda", equipped: true },
    { id: "b", type: "reward", points: -60, rewardId: "tea" },
  ];
  for (const id of ["tea", null, "panda", "tea"]) {
    applyProgress(records, [], { type: "equip", id }, () => {}, false, {}, monday);
  }
  const closed = profile(records, "2026-12-20");
  assert.equal(closed.badgeId, "panda");
  assert.equal(closed.ratios.grammar, null);
  const current = profile(records, "2026-12-21");
  assert.equal(current.badgeId, "tea");
  assert.equal(current.ratios.grammar, 0.05);
  for (const id of ["panda", "tea", null]) {
    applyProgress(records, [], { type: "equip", id }, () => {}, false, {}, monday + DAY);
  }
  assert.equal(profile(records, "2026-12-20").badgeId, "panda");
  assert.equal(profile(records, "2026-12-21").badgeId, "tea");
  assert.equal(profile(records, "2026-12-22").badgeId, null);
});

test("the weekly board accepts only known partners, and the public route is GET-only", async () => {
  const { runLearningOperation } = await import("../api/auth/_learning.js");
  for (const partnerId of ["panda", null, ["baobao"], ""]) {
    await assert.rejects(runLearningOperation(null, "user", { operation: "weekly", partnerId }), { status: 400 });
  }
  const { default: handler } = await import("../api/auth/[action].js");
  const res = {
    setHeader() {}, status(value) { this.code = value; return this; }, json() {},
  };
  await handler({ method: "POST", url: "/api/auth/weekly-race" }, res);
  assert.equal(res.code, 405);
});

function useTestSecret(t) {
  const secret = process.env.SESSION_SECRET;
  process.env.SESSION_SECRET = "ad".repeat(32);
  t.after(() => {
    if (secret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = secret;
  });
}

// Simulate the primary key so two simultaneous requests share the winning snapshot.
function withDailyRankings(query) {
  const daily = new Map();
  return (parts, ...args) => {
    const sql = parts.join("?").trim();
    if (sql.startsWith("SELECT standings FROM chaigo_daily_rankings")) {
      return daily.has(args[0]) ? [{ standings: daily.get(args[0]) }] : [];
    }
    if (sql.includes("INSERT INTO chaigo_daily_rankings")) {
      const [, date, json] = args;
      if (daily.has(date)) return [];
      assert.doesNotMatch(json, /line-user|badgeId|bonus|activities|ratios/);
      daily.set(date, JSON.parse(json));
      return [{ standings: daily.get(date) }];
    }
    return query(parts, ...args);
  };
}

test("current rankings include only closed days and stay frozen until the next Tokyo midnight", async (t) => {
  useTestSecret(t);
  const { weeklyBoard } = await import("../api/auth/_weekly.js");
  const monday = Date.parse("2026-12-14T00:00:00+09:00");
  const me = "line-user-0";
  const queries = [];
  const players = [
    { line_user_id: me, gained: 5, subjects: { tone: 5 }, activities: [] },
    { line_user_id: "line-user-1", gained: 10, subjects: { tone: 10 }, activities: [] },
  ];
  const sql = withDailyRankings((parts, ...args) => {
    const query = parts.join("?").trim();
    if (query.startsWith("SELECT heats")) return [{ heats: [] }];
    assert.match(query, /^SELECT line_user_id/);
    queries.push(args[2]);
    return players;
  });
  const read = async (now, user = me) => (await weeklyBoard(sql, user, undefined, now)).current;
  assert.equal((await read(monday)).total, 0);
  assert.equal((await read(monday + DAY - 1)).total, 0);
  const tuesday = await read(monday + DAY + 3600000);
  assert.equal(tuesday.rows.find(r => r.mine).place, 2);
  players[0].subjects.tone = players[0].gained = 15;
  assert.deepEqual(await read(monday + 2 * DAY - 1), tuesday);
  const guest = await read(monday + 2 * DAY - 1, null);
  assert.ok(guest.rows.every(r => !r.mine));
  assert.deepEqual(guest.rows.map(r => r.gained), [10, 5]);
  const wednesday = await read(monday + 2 * DAY);
  assert.equal(wednesday.rows.find(r => r.mine).place, 1);
  assert.equal(wednesday.rows[0].gained, 15);
  assert.deepEqual(queries, ["2026-12-14", "2026-12-15"]);
});

test("weekly prizes follow the overall standings, including tied places beyond the visible rows", async (t) => {
  useTestSecret(t);
  const { weeklyBoard } = await import("../api/auth/_weekly.js");
  const cutoff = Date.parse("2026-12-14T00:00:00+09:00");
  for (const [scores, prizes] of [
    [[40, 90, 10, 60, 20, 80], [0, 25, 0, 5, 0, 15]],
    [[95, 95, 80, 65], [25, 25, 5, 0]],
    [[95, 90, 90, 65], [25, 15, 15, 0]],
    [[95, 90, ...Array(12).fill(75)], [25, 15, ...Array(12).fill(5)]],
    [[], []],
  ]) {
    const accounts = scores.map((tone, index) => ({
      line_user_id: "user-" + index, subjects: { tone }, gained: 5, activities: [],
    }));
    const deposits = new Map();
    function sql(parts, ...args) {
      const query = parts.join("?").trim();
      if (query.startsWith("SELECT heats")) return [];
      if (query.startsWith("SELECT line_user_id")) return args[0] === "2026-12-07" ? accounts : [];
      assert.match(query, /UPDATE chaigo_learning_accounts/);
      for (const { user_id, entry } of JSON.parse(args[2])) {
        assert.equal(entry.id, "race-prize:2026-12-07");
        assert.equal(entry.type, "race-prize");
        assert.equal(entry.day, "2026-12-14");
        assert.equal(entry.timestamp, cutoff);
        assert.equal(entry.place, 1 + scores.filter((n) => n > scores[Number(user_id.slice(5))]).length);
        assert.ok(!deposits.has(user_id));
        deposits.set(user_id, entry.points);
      }
      return [{ heats: JSON.parse(args[1]) }];
    }
    const { last } = await weeklyBoard(sql, "user-0", undefined, cutoff);
    assert.deepEqual(accounts.map(({ line_user_id }) => deposits.get(line_user_id) ?? 0), prizes);
    assert.equal(deposits.size, prizes.filter(Boolean).length);
    assert.ok(last.rows.every((row) => row.prize === [25, 15, 5][row.place - 1]));
  }
});

test("the first settlement freezes each race and exposes only anonymous rankings and the viewer's replay", async (t) => {
  useTestSecret(t);
  const { weeklyBoard } = await import("../api/auth/_weekly.js");
  const cutoff = Date.parse("2026-12-14T00:00:00+09:00");
  const viewer = "line-user-11";
  const saved = new Map();
  const ledger = [];
  // Stand in for the grouped activity records and a unique week_start constraint.
  const previous = [{ line_user_id: viewer, gained: 5, race_partner: "leijiang", subjects: { tone: 40 }, activities: [
    { type: "reward", rewardId: "panda", equipped: true, points: -25 },
  ] }];
  const active = Array.from({ length: 12 }, (_, i) => ({
    line_user_id: "line-user-" + i, gained: 15, race_partner: "huahua",
    subjects: { pinyin: 100 - Math.max(1, i) * 5 }, activities: [],
  }));
  function sql(parts, ...args) {
    const query = parts.join("?").trim();
    if (query.startsWith("SELECT heats")) return saved.has(args[0]) ? [{ heats: saved.get(args[0]) }] : [];
    if (query.startsWith("WITH settled")) {
      if (saved.has(args[0])) return [];
      saved.set(args[0], JSON.parse(args[1]));
      const awards = JSON.parse(args[2]);
      assert.equal(awards.length, 1);
      assert.equal(awards[0].user_id, viewer);
      ledger.push(awards[0].entry);
      return [{ heats: saved.get(args[0]) }];
    }
    assert.match(query, /^SELECT line_user_id, race_partner/);
    if (args[0] === "2026-12-07") {
      assert.equal(args[1], "2026-11-29");
      assert.equal(args[2], "2026-12-13");
      return previous;
    }
    assert.equal(args[0], "2026-12-14");
    assert.equal(args[1], "2026-11-30");
    assert.equal(args[2], "2026-12-14");
    return active;
  }
  const database = withDailyRankings(sql);
  const read = (user) => weeklyBoard(database, user, undefined, cutoff + DAY);
  const [personal, retry, guest] = await Promise.all([read(viewer), read(viewer), read()]);
  assert.equal(saved.size, 1);
  assert.equal(ledger.length, 1);
  assert.equal(personal.last.rows[0].prize, 25);
  assert.ok(personal.current.rows.every((row) => row.prize === undefined));
  const progress = applyProgress(ledger, [], null, () => {}, false, {}, cutoff);
  assert.equal(progress.earned, 25);
  assert.equal(progress.balance, 25);
  assert.equal(progress.stageTotals.size, 0);
  assert.deepEqual(profile(ledger, progress.today), profile([], progress.today));
  const redeemed = applyProgress(ledger, [], { type: "redeem", id: "panda" }, () => {}, false, {}, cutoff);
  assert.equal(redeemed.balance, 0);
  assert.equal(redeemed.earned, 25);
  assert.ok(redeemed.badges.has("panda"));
  assert.deepEqual(personal, retry);
  assert.equal(personal.last.total, 1);
  assert.equal(personal.last.replay.length, 3);
  assert.equal(personal.last.replay.filter((r) => r.cpu).length, 2);
  assert.equal(personal.last.replay.find((r) => r.mine).partnerId, "leijiang");
  assert.equal(personal.last.theme, weeklyTheme(cutoff - 1));
  assert.equal(personal.current.theme, weeklyTheme(cutoff));
  assert.notEqual(personal.current.theme, personal.last.theme);
  const expected = score(profile([{ type: "tone", points: 40, day: "2026-12-12" },
    ...previous[0].activities], "2026-12-13"), personal.last.theme);
  assert.equal(personal.last.rows[0].points, expected.points);
  assert.equal(personal.last.rows[0].gained, 5);
  assert.equal(personal.last.replay.find((r) => r.mine).bonus, expected.bonus);
  assert.ok(personal.last.replay.every((r) => r.theme === personal.last.theme));
  assert.equal(personal.current.total, 12);
  assert.deepEqual(personal.current.rows.map((r) => r.place), [1, 1, 3, 4, 5, 6, 7, 8, 9, 10, 12]);
  assert.ok(personal.current.rows.at(-1).mine);
  assert.notEqual(personal.current.rows.at(-1).bib, personal.last.rows[0].bib);
  assert.equal(guest.current.rows.length, 10);
  assert.ok(guest.current.rows.every((r) => !r.mine));
  assert.equal(guest.last.replay, undefined);
  assert.doesNotMatch(JSON.stringify([personal, guest, [...saved]]), /line-user/);
  assert.doesNotMatch(JSON.stringify([personal, guest]), /[a-f0-9]{64}/);
  assert.doesNotMatch(JSON.stringify(guest), /badgeId|activities|ratios|bonus/);
  previous[0].subjects.tone = 999;
  assert.deepEqual((await read(viewer)).last, personal.last);
  // Existing snapshots from before the change are labelled as cumulative scores.
  const original = saved.get("2026-12-07")[0].find((r) => !r.cpu);
  delete original.theme;
  original.points = 350;
  const legacy = (await read(viewer)).last;
  assert.equal(legacy.theme, null);
  assert.equal(legacy.rows[0].points, 350);
});
