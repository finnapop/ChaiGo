const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { runInNewContext } = require("node:vm");
const { dayKey, learningStats } = require("../mission-progress.js");
const banks = {
  tone: require("../tonegame-data.js"),
  pinyin: require("../pinyingame-data.js"),
  grammar: require("../grammar-data.js"),
};
const now = Date.now() - 1000;
const day = 86400000;

function round(game_type, timestamp = now, level = 1, size = 3) {
  const questions = banks[game_type].QUESTIONS_BY_LEVEL[level].slice(0, size);
  const question_ids = questions.map((q) => q.id ?? banks.pinyin.questionId(q));
  const date = new Date(timestamp).toISOString();
  return {
    game_type, session_id: randomUUID(), level, total_questions: size, question_ids,
    started_at: date, completed_at: date, status: "completed",
    answers: questions.map((q, i) => ({
      question_id: question_ids[i], question_order: i + 1, answered_at: date,
      ...(game_type === "tone" ? { selected_answer: q.answer }
        : { answer_attempts: [{ input: q.pinyin ?? q.orders[0] }] }),
    })),
  };
}

test("only a backup may use the four original LV2 tone questions, including partial rounds", async (t) => {
  const timestamp = Date.parse("2026-11-15T10:00:00+09:00");
  t.mock.method(Date, "now", () => Date.parse("2026-12-21T12:00:00+09:00"));
  const full = round("tone", timestamp, 2, 4);
  full.answers[0].selected_answer = 4;
  const partial = { ...round("tone", timestamp, 2, 4), status: "started", completed_at: null };
  partial.answers.length = 1;
  const { state, run } = await setup();
  for (const invalid of [
    round("tone", timestamp, 1, 4),
    round("pinyin", timestamp, 2, 4),
    { ...partial, question_ids: [...partial.question_ids.slice(0, 3), "lv2-老師"] },
    { ...partial, question_ids: [...partial.question_ids.slice(0, 3), partial.question_ids[0]] },
    { ...full, answers: full.answers.slice(0, 3) },
  ]) await assert.rejects(run(request({ sessions: [invalid] })), { status: 400 });

  const { runLearningOperation } = await import("../api/auth/_learning.js");
  const sql = () => [{ revision: 0, activities: [], play_count: 0 }];
  await assert.rejects(runLearningOperation(sql, "current", {
    ...full, fromBackup: true, game: "tone", operation: "start",
  }), { status: 400 });
  await run(request({ sessions: [partial, full] }));
  assert.equal(state.history[0].status, "started");
  assert.equal(state.history[0].answers.length, 1);
  assert.equal(state.history[1].score, 3);
  assert.equal(state.history[1].accuracy, 75);
  assert.equal(state.history[1].answers.length, 4);
});

test("legacy first completions and current stage awards fund the same purchases in preview and import", async (t) => {
  const cutoff = Date.parse("2026-12-15T00:00:00+09:00");
  t.mock.method(Date, "now", () => cutoff + 7 * day);
  const old = round("tone", cutoff - 3 * day, 2, 4);
  old.answers[1].selected_answer = 1;
  const sessions = [
    old, round("tone", cutoff - 3 * day + 1), round("pinyin", cutoff - 3 * day),
    round("tone", cutoff - 1),
    round("tone", cutoff), round("tone", cutoff + 1),
  ];
  for (let i = 1; i <= 4; i++) {
    for (const game of ["tone", "pinyin", "grammar"]) sessions.push(round(game, cutoff + i * day));
  }
  const rewards = [
    { rewardId: "panda", timestamp: cutoff + 5 * day },
    { rewardId: "tea", timestamp: cutoff + 6 * day, equipped: true },
  ];
  const { run, state, progress } = await setup();
  const body = request({ sessions, rewards });
  assert.deepEqual(await run({ ...body, operation: "previewGuest" }), { balance: 25, badges: 2 });
  assert.equal(state.revision, 0);
  await run(body);
  await run(body);
  const saved = progress();
  assert.equal(saved.earned, 110);
  assert.equal(saved.balance, 25);
  assert.equal(saved.equipped, "tea");
  assert.equal(saved.stageTotals.get(dayKey(cutoff - 3 * day)), 30);
  assert.equal(saved.stageTotals.get(dayKey(cutoff)), 5);
  assert.equal(state.history.length, sessions.length);
  const existing = await setup([saved.activities.get("tone:" + dayKey(cutoff - 3 * day))]);
  await existing.run(request({ sessions: [old, round("tone", cutoff - 3 * day, 3)] }));
  assert.equal(existing.progress().earned, 15);
});

function stamp(daysAgo, kind = "tone") {
  const timestamp = now - daysAgo * day;
  const q = banks[kind].QUESTIONS_BY_LEVEL[1][0];
  return {
    kind, day: dayKey(timestamp), timestamp, checkinAt: timestamp,
    questionId: q.id ?? banks.pinyin.questionId(q), response: q.answer ?? q.pinyin ?? q.orders[0],
  };
}

function request(fields) {
  return { operation: "importGuest", sourceId: randomUUID(), daily: [], sessions: [], rewards: [], ...fields };
}

// Exercise the same operation boundary as the HTTP endpoint, including retries.
async function setup(activities = [], history = []) {
  const { runLearningOperation, calculateProgress } = await import("../api/auth/_learning.js");
  const state = { activities, history, guest_import_id: null, revision: 0 };
  function sql(parts, ...args) {
    const query = parts.join("?").trim();
    if (query.startsWith("SELECT guest_import_id IS NOT NULL")) return [{ imported: !!state.guest_import_id }];
    if (query.startsWith("INSERT INTO chaigo_learning_accounts")) return [];
    if (query.startsWith("SELECT revision, activities, guest_import_id")) {
      const existing = state.history.map((s) => [s.game_type, s.session_id, s.status === "completed"]);
      return [{ ...structuredClone(state), existing }];
    }
    if (query.startsWith("WITH updated AS")) {
      const [sourceId, records, user, revision, sessions] = args;
      assert.equal(user, "current");
      if (state.concurrent) {
        state.activities.push(state.concurrent);
        state.concurrent = null;
        state.revision++;
      }
      if (state.revision !== revision || state.guest_import_id) return [];
      state.guest_import_id = sourceId;
      state.activities = JSON.parse(records);
      state.history.push(...JSON.parse(sessions));
      state.revision++;
      return [{ line_user_id: user }];
    }
    assert.fail(query);
  }
  return {
    state, run: (body) => runLearningOperation(sql, "current", body),
    progress: () => calculateProgress(state.activities, [], undefined, false, now),
  };
}

test("guest import regrades all games, preserves partial history and applies the shared daily cap", async () => {
  const known = round("tone");
  const { run, state, progress } = await setup([], [known]);
  const tone = round("tone");
  const wrong = round("tone", now - day);
  wrong.score = 3;
  wrong.answers[0].selected_answer = wrong.answers[0].selected_answer % 4 + 1;
  wrong.answers[0].is_correct = true;
  const partial = { ...round("grammar", now - day), status: "started", completed_at: null, answers: [] };
  await run(request({ sessions: [known, tone, tone, round("pinyin"), round("grammar"), round("tone", now, 2), wrong, partial] }));
  assert.equal(state.history.length, 7);
  assert.equal(state.history.find((s) => s.session_id === wrong.session_id).score, 2);
  assert.equal(state.history.find((s) => s.session_id === partial.session_id).status, "started");
  assert.equal(progress().balance, 15);
  assert.deepEqual(learningStats(progress()).subjects, { tone: 5, pinyin: 5, grammar: 5 });
});

test("overlapping stamps join into a streak without granting an already paid milestone twice", async () => {
  const cloud = Array.from({ length: 7 }, (_, i) => {
    const { day, timestamp } = stamp(6 - i);
    return { id: "checkin:" + day, type: "checkin", day, timestamp, points: i === 6 ? 10 : 0, streak: i + 1 };
  });
  const { run, progress } = await setup(cloud);
  const daily = Array.from({ length: 8 }, (_, i) => stamp(13 - i, ["grammar", "tone", "pinyin"][i % 3]));
  await run(request({ daily }));
  const result = progress();
  assert.equal(result.balance, 40);
  const today = result.activities.get("checkin:" + dayKey(now));
  assert.equal(today.streak, 14);
  assert.equal(today.beforeImport.points, 10);
  assert.equal(learningStats(result).missions.completed, 14);
});

test("a correct daily answer unlocks a stamp without checking in on behalf of the user", async () => {
  const { run, progress } = await setup();
  await run(request({ daily: [{ ...stamp(0, "grammar"), checkinAt: undefined }] }));
  const result = progress();
  assert.equal(result.daily.correct, true);
  assert.ok(result.daily.cards.length);
  assert.equal(learningStats(result).streak.current, 0);
});

test("verified badge purchases retain the balance and respect existing equipment and ownership", async () => {
  const sessions = [round("tone"), round("grammar"), round("pinyin"), round("tone", now - day), round("pinyin", now - day)];
  const rewards = [{ rewardId: "panda", timestamp: now, equipped: true }];
  const fresh = await setup();
  await fresh.run(request({ sessions, rewards }));
  assert.equal(fresh.progress().balance, 0);
  assert.equal(fresh.progress().equipped, "panda");
  const existing = await setup([
    { id: "prize", type: "race-prize", points: 100 },
    { id: "reward:tea", type: "reward", points: -60, rewardId: "tea", equipped: true },
    { id: "reward:panda", type: "reward", points: -25, rewardId: "panda" },
  ]);
  await existing.run(request({ sessions, rewards }));
  assert.equal(existing.progress().balance, 40);
  assert.equal(existing.progress().badges.size, 2);
  assert.equal(existing.progress().equipped, "tea");
});

test("an import retries a revision conflict and a repeated request never credits the account twice", async () => {
  const { state, run, progress } = await setup();
  const body = request({ sessions: [round("tone")], daily: [stamp(1)] });
  state.concurrent = { id: "prize", type: "race-prize", points: 25 };
  const status = { operation: "guestImportStatus" };
  assert.deepEqual(await run(status), { imported: false });
  assert.deepEqual(await run(body), { imported: true });
  assert.deepEqual(await run(status), { imported: true });
  assert.deepEqual(await run(body), { imported: true });
  await assert.rejects(run({ ...body, sourceId: randomUUID() }), { status: 409 });
  assert.equal(state.history.length, 1);
  assert.equal(progress().balance, 30);
  assert.equal(state.revision, 2);
});

test("file previews regrade inputs without writing or claiming guest progress", async () => {
  const { run, state, progress } = await setup([{ id: "prize", type: "race-prize", points: 15 }]);
  const body = request({
    sessions: [round("tone"), round("tone"), round("grammar"), round("pinyin")],
    daily: Array.from({ length: 7 }, (_, i) => stamp(i)),
    rewards: [{ rewardId: "panda", timestamp: now, equipped: true }],
    balance: 999,
  });
  const before = structuredClone(state);
  const result = await run({ ...body, operation: "previewGuest" });
  assert.deepEqual(result, { balance: 15, badges: 1 });
  assert.deepEqual(state, before);
  assert.deepEqual(await run({ operation: "guestImportStatus" }), { imported: false });
  await run(body);
  assert.equal(progress().balance, result.balance);
  assert.equal(progress().badges.size, result.badges);
});

test("a preview on a new LINE account runs only a read query", async () => {
  const { runLearningOperation } = await import("../api/auth/_learning.js");
  const readOnly = (parts) => {
    assert.match(parts.join("?").trim(), /^SELECT revision/);
    return [];
  };
  const data = request({ operation: "previewGuest", sessions: [round("tone")] });
  assert.deepEqual(await runLearningOperation(readOnly, "fresh", data), { balance: 5, badges: 0 });
  await assert.rejects(runLearningOperation(readOnly, "fresh", { ...data, sourceId: "" }), { status: 400 });
});

test("the local file export strips player data and can be previewed on a clean account", async () => {
  const store = new Map();
  const activities = [];
  const localStorage = { getItem: (key) => store.get(key), setItem: (key, value) => store.set(key, value) };
  const read = (result) => {
    const request = { result };
    queueMicrotask(() => request.onsuccess());
    return request;
  };
  const indexedDB = { open: () => read({
    transaction: (name, mode) => {
      assert.equal(name, "activities");
      assert.ok(!mode || mode === "readonly");
      return { objectStore: () => ({ getAll: () => read(activities) }) };
    },
    close() {},
  }) };
  const window = { indexedDB };
  runInNewContext(readFileSync(require.resolve("../mission-progress.js"), "utf8"), {
    window, indexedDB, localStorage, crypto: { randomUUID },
  });
  const { gameSources, readGuestRecords, guestSourceId } = window.ChaiGoMissionProgress;
  for (const { storageKey, type } of gameSources) {
    const session = { ...round(type), player_id: "private", score: 99 };
    store.set(storageKey, JSON.stringify({ mock_mode: true, sessions: [session] }));
  }
  for (let i = 0; i < 7; i++) {
    const kind = gameSources[i % 3].type;
    const { day, timestamp, response } = stamp(i, kind);
    activities.push(
      { day, timestamp, type: "daily", kind, response, correct: true, question: banks[kind].QUESTIONS_BY_LEVEL[1][0] },
      { day, timestamp, type: "checkin", points: 1000 },
    );
  }
  activities.push({ type: "reward", timestamp: now, rewardId: "panda", equipped: true });
  const sourceId = guestSourceId();
  assert.equal(guestSourceId(), sourceId);
  const file = JSON.stringify(await readGuestRecords());
  assert.doesNotMatch(file, /private|player_id|score|points|correct_answer/);
  const { run, state } = await setup();
  const body = request({ sourceId, ...JSON.parse(file) });
  assert.deepEqual(await run({ ...body, operation: "previewGuest" }), { balance: 0, badges: 1 });
  assert.equal(state.guest_import_id, null);
  await run(body);
  assert.equal(state.history.length, 3);
  assert.equal(JSON.stringify(await readGuestRecords()), file);
});

test("invalid answers, dates and unearned purchases cannot partially import or consume the one-time claim", async () => {
  const { run, state } = await setup([{ id: "prize", type: "race-prize", points: 100 }]);
  const sessions = [round("tone")];
  for (const body of [
    request({ sessions, daily: [{ ...stamp(0), response: 999 }] }),
    request({ sessions: [round("grammar", now + day)] }),
    request({ sessions, rewards: [{ rewardId: "panda", timestamp: now }] }),
    request({ sessions: [{ ...round("tone"), answers: [] }] }),
    request({}),
  ]) await assert.rejects(run(body), { status: 400 });
  assert.equal(state.guest_import_id, null);
  assert.deepEqual(state.history, []);
  assert.equal(state.activities.length, 1);
});
