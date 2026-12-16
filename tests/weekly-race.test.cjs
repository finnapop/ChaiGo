const test = require("node:test");
const assert = require("node:assert/strict");
const { WEEK, weekStart, finishTime } = require("../race-engine.js");
const { crons } = require("../vercel.json");

test("the weekly cron and the Tokyo Monday cutoff agree across New Year", () => {
  assert.ok(crons.some(({ path, schedule }) => path === "/api/auth/weekly-race" && schedule === "0 15 * * 0"));
  const cutoff = Date.parse("2027-01-03T15:00:00Z");
  assert.equal(weekStart(cutoff - 1), cutoff - WEEK);
  assert.equal(weekStart(cutoff), cutoff);
  assert.equal(weekStart(cutoff + WEEK - 1), cutoff);
});

test("weekly heats contain 3–5 runners, adding CPUs only if fewer than 3 enter", async () => {
  const { runHeats } = await import("../api/auth/_weekly.js");
  for (let n = 0; n <= 60; n++) {
    const players = Array.from({ length: n }, (_, id) => ({ id, partnerId: "huahua", points: id * 5 }));
    const heats = runHeats(players);
    assert.equal(heats.length, Math.ceil(n / 5));
    for (const heat of heats) {
      assert.ok(heat.length >= 3 && heat.length <= 5);
      for (const runner of heat) {
        assert.equal(runner.time, finishTime(runner.points));
        assert.equal(runner.rank, 1 + heat.filter((other) => other.points > runner.points).length);
      }
    }
    const runners = heats.flat();
    assert.deepEqual(runners.filter((r) => !r.cpu).map((r) => r.id), players.map((p) => p.id));
    assert.equal(runners.filter((r) => r.cpu).length, n && n < 3 ? 3 - n : 0);
  }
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

test("the first settlement freezes each race and exposes only anonymous rankings and the viewer's replay", async (t) => {
  const { weeklyBoard } = await import("../api/auth/_weekly.js");
  const secret = process.env.SESSION_SECRET;
  process.env.SESSION_SECRET = "ad".repeat(32);
  t.after(() => {
    if (secret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = secret;
  });
  const cutoff = Date.parse("2026-12-14T00:00:00+09:00");
  const viewer = "line-user-11";
  const saved = new Map();
  // Stand in for the grouped credit totals and a unique week_start constraint.
  const previous = [{ line_user_id: viewer, points: 40, gained: 5, race_partner: "leijiang" }];
  const active = Array.from({ length: 12 }, (_, i) => ({
    line_user_id: "line-user-" + i, points: 100 - Math.max(1, i) * 5, gained: 15, race_partner: "huahua",
  }));
  function sql(parts, ...args) {
    const query = parts.join("?").trim();
    if (query.startsWith("SELECT heats")) return saved.has(args[0]) ? [{ heats: saved.get(args[0]) }] : [];
    if (query.startsWith("INSERT INTO chaigo_weekly_races")) {
      if (saved.has(args[0])) return [];
      saved.set(args[0], JSON.parse(args[1]));
      return [{ heats: saved.get(args[0]) }];
    }
    assert.match(query, /^SELECT line_user_id, race_partner/);
    if (args[0] === "2026-12-07") {
      assert.equal(args[1], "2026-12-14");
      return previous;
    }
    assert.equal(args[0], "2026-12-14");
    assert.equal(args[1], "2026-12-21");
    return active;
  }
  const read = (user) => weeklyBoard(sql, user, undefined, cutoff);
  const [personal, retry, guest] = await Promise.all([read(viewer), read(viewer), read()]);
  assert.equal(saved.size, 1);
  assert.deepEqual(personal, retry);
  assert.equal(personal.last.total, 1);
  assert.equal(personal.last.replay.length, 3);
  assert.equal(personal.last.replay.filter((r) => r.cpu).length, 2);
  assert.equal(personal.last.replay.find((r) => r.mine).partnerId, "leijiang");
  assert.equal(personal.current.total, 12);
  assert.deepEqual(personal.current.rows.map((r) => r.place), [1, 1, 3, 4, 5, 6, 7, 8, 9, 10, 12]);
  assert.ok(personal.current.rows.at(-1).mine);
  assert.notEqual(personal.current.rows.at(-1).bib, personal.last.rows[0].bib);
  assert.equal(guest.current.rows.length, 10);
  assert.ok(guest.current.rows.every((r) => !r.mine));
  assert.equal(guest.last.replay, undefined);
  assert.doesNotMatch(JSON.stringify([personal, guest, [...saved]]), /line-user/);
  assert.doesNotMatch(JSON.stringify([personal, guest]), /[a-f0-9]{64}/);
  previous[0].points = 999;
  assert.deepEqual((await read(viewer)).last, personal.last);
});
