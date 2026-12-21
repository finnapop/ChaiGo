const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createHmac } = require("node:crypto");
const { Readable } = require("node:stream");
const { dayKey, completedGames } = require("../mission-progress.js");

test("LINE webhook validation checks the original bytes, including spaces and Japanese text", async () => {
  const { readLineWebhook } = await import("../api/_line-webhook.js");
  const secret = "test-channel-secret";
  const raw = Buffer.from('{ "events": [{ "type": "message", "message": {"text":"声調チャレンジ開始"} }] }');
  const signature = createHmac("sha256", secret).update(raw).digest("base64");
  function request(body, header) {
    const stream = Readable.from([body.subarray(0, 62), body.subarray(62)]);
    stream.headers = { "x-line-signature": header };
    Object.defineProperty(stream, "body", { get() { assert.fail("Webhook accessed parsed JSON"); } });
    return stream;
  }
  assert.deepEqual(await readLineWebhook(request(raw, signature), secret), JSON.parse(raw));
  assert.equal((await readLineWebhook(request(raw, undefined), secret)).status, 401);
  const reformatted = Buffer.from(JSON.stringify(JSON.parse(raw)));
  assert.equal((await readLineWebhook(request(reformatted, signature), secret)).status, 401);
  assert.deepEqual(await readLineWebhook(request(raw, undefined), undefined), JSON.parse(raw));
});

test("a verified LINE message can use its stable message ID, but must have an account, time and replay key", async () => {
  const { lineGameEvent } = await import("../api/_line-learning.js");
  const event = {
    source: { userId: "U0123456789abcdef0123456789abcdef" },
    timestamp: "1765601000123", message: { id: "567890123456789012" },
  };
  const normalized = lineGameEvent(event);
  assert.equal(normalized.timestamp, 1765601000123);
  assert.equal(normalized.webhookEventId, "message:567890123456789012");
  const id = "01H11111111111111111111111";
  assert.equal(lineGameEvent({ ...event, webhookEventId: id }).webhookEventId, id);
  assert.equal(lineGameEvent({ ...event, source: {} }), undefined);
  assert.equal(lineGameEvent({ ...event, message: {} }), undefined);
  assert.equal(lineGameEvent({ ...event, timestamp: "today" }), undefined);
});

test("the two LINE games finish a three-question round and pass only their graded result for points", async () => {
  const { handleToneGame } = await import("../api/tonegame.js");
  const { handlePinyinGame } = await import("../api/pinyingame.js");
  const userId = "U0123456789abcdef0123456789abcdef";
  const event = { source: { userId }, replyToken: "test-reply" };
  for (const [play, solve] of [
    [handleToneGame, (question) => String(question.answer)],
    [handlePinyinGame, (question) => question.pinyin],
  ]) {
    const games = new Map();
    const replies = [];
    const results = [];
    const context = {
      games,
      reply: (_, messages) => replies.push(...messages),
      stageReward: (game) => {
        results.push({ level: game.level, score: game.score, total: game.questions.length });
        return "WEBポイント：+5 pt";
      },
    };
    await play(event, "LV1", context);
    const { questions } = games.get(userId);
    assert.equal(questions.length, 3);
    await play(event, solve(questions[0]), context);
    await play(event, solve(questions[1]), context);
    assert.deepEqual(results, []);
    await play(event, solve(questions[2]), context);
    assert.deepEqual(results, [{ level: 1, score: 3, total: 3 }]);
    assert.equal(games.has(userId), false);
    assert.match(replies.at(-1).text, /WEBポイント：\+5 pt/);
  }
});

test("without verified cloud storage the LINE game warns before play and never claims to save", async () => {
  const { handleToneGame } = await import("../api/tonegame.js");
  const event = { source: { userId: "practice" } };
  const games = new Map();
  const replies = [];
  const play = (input) => handleToneGame(event, input, { games, reply: (_, messages) => replies.push(...messages) });
  await play("LV1");
  assert.match(replies[0].text, /練習モード/);
  for (const question of games.get("practice").questions) await play(String(question.answer));
  assert.match(replies.at(-1).text, /保存されていません/);
  assert.doesNotMatch(replies.at(-1).text, /\+5 pt/);
});

test("LINE records all rounds, shares the WEB stage allowance and ignores webhook redelivery", async () => {
  const { applyLineGameEvent } = await import("../api/_line-learning.js");
  const { runLearningOperation } = await import("../api/auth/_learning.js");
  const userId = "U0123456789abcdef0123456789abcdef";
  const timestamp = Date.now();
  const account = { revision: 0, activities: [{
    id: "stage:tone:web", sessionKey: "tone:web", type: "tone", level: 1,
    day: dayKey(timestamp), timestamp, points: 5, score: 3, total: 3,
  }] };
  const sessions = [];
  const sql = (parts, ...args) => {
    const query = parts.join("?").trim();
    if (query.startsWith("SELECT revision, activities, line_game")) return [structuredClone(account)];
    if (query.startsWith("SELECT data FROM chaigo_learning_sessions")) return sessions.map((data) => ({ data }));
    if (query.startsWith("SELECT line_game->>")) return [{ latest: account.line_game.lastCompleted }];
    assert.match(query, /WITH updated AS .*INSERT INTO chaigo_learning_sessions/s);
    const [state, ledger, user, revision, mode, id, data] = args;
    assert.equal(user, userId);
    assert.equal(revision, account.revision);
    account.revision++;
    account.line_game = JSON.parse(state);
    account.activities = JSON.parse(ledger);
    if (id) {
      const session = JSON.parse(data);
      assert.equal(session.game_type, mode);
      assert.equal(session.session_id, id);
      sessions.push(session);
    }
    return [{ line_user_id: user }];
  };
  let i = 0;
  let event;
  function send(message) {
    event = { source: { userId, type: "user" }, timestamp, webhookEventId: String(++i).padStart(26, "0") };
    return applyLineGameEvent(sql, event, message);
  }
  await send("start");
  await send("LV1");
  for (const q of account.line_game.rounds.tone.questions) {
    const result = await send(String(q.answer));
    if (sessions.length) assert.match(result.messages[0].text, /本日獲得済み/);
  }
  assert.equal(account.activities.length, 1);
  assert.equal(sessions[0].score, 3);
  assert.equal(sessions[0].answers.length, 3);
  assert.ok(sessions[0].answers.every((a) => a.audio_id && a.selected_answer === a.correct_answer));
  await send("ピンインチャレンジ開始");
  await send("LV2");
  const questions = account.line_game.rounds.pinyin.questions;
  await send("音声");
  await send("wrong");
  await send(questions[0].pinyin);
  await send(questions[1].pinyin);
  assert.equal(sessions.length, 1);
  const final = await send(questions[2].pinyin);
  assert.match(final.messages[0].text, /WEBポイント：\+5 pt/);
  assert.match(final.messages[0].text, /使えるポイント：10 pt/);
  await applyLineGameEvent(sql, event, questions[2].pinyin);
  assert.equal(sessions.length, 2);
  const [answer] = sessions[1].answers;
  assert.equal(answer.hint_used, true);
  assert.deepEqual(answer.answer_attempts.map((a) => a.is_correct), [false, true]);
  assert.equal(account.activities.length, 2);
  assert.equal(account.activities[1].sessionKey, "pinyin:" + sessions[1].session_id);
  assert.equal(account.activities[1].source, "line");
  assert.equal(account.activities[1].points, 5);
  await send("LV2");
  for (let j = 0; j < 6; j++) await send("incorrect");
  const history = await runLearningOperation(sql, userId, { operation: "history" });
  assert.equal(history.sessions.length, 3);
  assert.ok(history.sessions.every((s) => s.source === "line" && s.status === "completed"));
  assert.equal(sessions[2].score, 0);
  assert.equal(completedGames("pinyin", [sessions[2]])[0].source, "line");
  assert.equal(account.activities.length, 2);
  const status = await runLearningOperation(sql, userId, { operation: "lineStatus" });
  assert.equal(status.latest, sessions[2].session_id);
});
