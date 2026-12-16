const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createHmac } = require("node:crypto");
const { Readable } = require("node:stream");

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
