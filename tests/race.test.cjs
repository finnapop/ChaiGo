const test = require("node:test");
const assert = require("node:assert/strict");
const { speed, finishTime, practice, standings, position } = require("../race-engine.js");
const { BADGES, applyProgress } = require("../mission-progress.js");

const partners = BADGES.map((badge) => badge.partnerId).filter(Boolean);

test("practice includes the selected partner and two to four distinct opponents", () => {
  for (const partner of partners) {
    for (const count of [3, 4, 5]) {
      const race = practice(partners, partner, 35, count);
      assert.equal(race.length, count);
      assert.equal(new Set(race.map(({ partnerId }) => partnerId)).size, count);
      assert.deepEqual(race[0], { partnerId: partner, points: 35, mine: true });
      assert.ok(race.slice(1).every((runner) => runner.cpu && !runner.mine && runner.points >= 0));
    }
  }
  for (const count of [2, 6]) assert.throws(() => practice(partners, partners[0], 0, count), RangeError);
});

test("game credits and streak bonuses make the runner faster even after redemption", () => {
  const now = Date.now();
  const games = ["tone", "pinyin"].map((type) => ({
    type, sessionKey: type, level: 1, timestamp: now, score: 3, total: 3,
  }));
  const records = [{ id: "checkin", type: "checkin", points: 30 }];
  const progress = applyProgress(records, games, { type: "redeem", id: "panda" }, () => {}, false, {}, now);
  assert.equal(progress.balance, 15);
  assert.equal(progress.earned, 40);
  assert.equal(speed(0), 1);
  assert.ok(finishTime(progress.earned) < finishTime(30));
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
  function sql(parts, ...params) {
    const query = parts.join("?").trim();
    if (query.startsWith("SELECT activities")) {
      return [{ activities: [{ id: "bonus", type: "checkin", points: 30 }, { id: "reward:panda", type: "reward", points: -25 }] }];
    }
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
    operation: "race", action: { type, code, partnerId: "baobao", points: 9999 },
  });
  const { code, runners } = await play("first", "create");
  assert.deepEqual(runners, [{ partnerId: "baobao", points: 30, mine: true }]);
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
  const started = await play("second", "start", code);
  assert.ok(started.startIn > 0);
  await assert.rejects(play("late", "join", code), /始まって/);
  assert.deepEqual((await play("second", "status", code)).runners, roster);
});
