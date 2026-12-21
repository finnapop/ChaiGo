const assert = require("node:assert/strict");
const { readFileSync, readdirSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const tone = require("../tonegame-data.js");
const pinyin = require("../pinyingame-data.js");

test("the two web games share M4A files and each tone choice matches the syllable count", () => {
  for (const level of [2, 3]) {
    const questions = tone.QUESTIONS_BY_LEVEL[level];
    assert.equal(questions.length, level === 2 ? 8 : 4);
    assert.equal(pinyin.QUESTIONS_BY_LEVEL[level].length, questions.length);
    const files = readdirSync(join(__dirname, "..", "ToneGame", "audio", `lv${level}`)).filter((file) => file.endsWith(".m4a"));
    assert.deepEqual(questions.map((q) => q.audioId.split("/")[1]).sort(), files.sort());
    for (const question of questions) {
      const word = pinyin.QUESTIONS_BY_LEVEL[level].find((q) => q.char === question.word);
      assert.equal(question.audioUrl, word.audio);
      const expected = word.pinyin.match(/[1-4]/g).map(Number);
      const suffix = level === 2 ? expected.join("") : "";
      assert.equal(word.audio, `./ToneGame/audio/lv${level}/${word.char}${suffix}.m4a`);
      const audio = readFileSync(join(__dirname, "..", word.audio));
      assert.equal(audio.toString("ascii", 4, 8), "ftyp");
      assert.ok(audio.includes("mp4a"));
      const choices = tone.answerOptionsFor(question);
      assert.deepEqual(choices.map(({ value }) => value), [1, 2, 3, 4]);
      assert.equal(new Set(choices.map(({ tones }) => tones.join(""))).size, 4);
      for (const choice of choices) {
        assert.equal(choice.tones.length, expected.length);
        if (level === 2) assert.equal(choice.contour, choice.tones.join("–"));
        if (level === 3) assert.equal(choice.label, choice.tones.join("–"));
      }
      assert.deepEqual(choices.find(({ value }) => value === question.answer).tones, expected);
    }
  }
});

test("LV2 accepts the numbered and marked spellings of each new word", () => {
  const expected = [
    ["學生", "xue2sheng1", "xuéshēng", 2460],
    ["老師", "lao3shi1", "lǎoshī", 2600],
    ["咖啡", "ka1fei1", "kāfēi", 2460],
    ["再見", "zai4jian4", "zàijiàn", 2060],
  ];
  for (const [char, numbered, marked, duration] of expected) {
    const word = pinyin.QUESTIONS_BY_LEVEL[2].find((q) => q.char === char);
    assert.equal(word.pinyin, numbered);
    assert.equal(pinyin.formattedPinyin(word), marked);
    assert.ok(pinyin.checkPinyin(word, numbered).isCorrect);
    assert.ok(pinyin.checkPinyin(word, marked).isCorrect);
    const wrongTone = numbered.replace(/[1-4]/, (digit) => digit === "1" ? "2" : "1");
    assert.deepEqual(pinyin.checkPinyin(word, wrongTone), { isCorrect: false, hasCorrectBase: true });
    assert.equal(tone.LV2_QUESTIONS.find((q) => q.word === char).durationMs, duration);
  }
});

test("LINE rounds started before the LV2 rename use the current audio URL", async () => {
  const { audioMessage } = await import("../api/_line-game.js");
  const origin = `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL || "chai-go.vercel.app"}`;
  for (const q of tone.LV2_QUESTIONS.slice(0, 4)) {
    const audio = new URL(`/ToneGame/audio/lv2/${q.word}.m4a`, origin).href;
    const reply = audioMessage({ audio, duration: q.durationMs });
    assert.equal(reply.originalContentUrl, new URL(q.audioUrl, origin).href);
  }
});

test("LV3 cloud records grade the stable ID and preserve the selected phrase pattern", async () => {
  const { runLearningOperation } = await import("../api/auth/_learning.js");
  const session_id = "760b083a-8dcb-40a0-8a15-0c1a3ff824cd";
  const question = tone.LV3_QUESTIONS.find((q) => q.word === "明天會下雨");
  const sql = (parts) => {
    if (parts.join("?").trim().startsWith("SELECT revision")) {
      const round = {
        session_id, level: 3, total_questions: 3, status: "started", answers: [],
        question_ids: [question.id, "lv3-大家好", "lv3-台灣很熱"],
      };
      return [{ revision: 0, round, activities: [] }];
    }
    return [{ session_id }];
  };
  const submit = (selected_answer) => runLearningOperation(sql, "user", {
    game: "tone", operation: "answer", session_id, question_id: question.id, question_order: 1,
    selected_answer, selected_pattern: "ignored", is_correct: true,
  });
  for (const { value, label } of tone.shuffle(tone.answerOptionsFor(question))) {
    const { answer } = await submit(value);
    assert.equal(answer.is_correct, label === "2–1–4–4–3");
    assert.equal(answer.selected_pattern, label);
    assert.equal(answer.audio_id, "lv3/明天會下雨.m4a");
  }
  await assert.rejects(submit(5), { status: 400 });
});

function checkAudio(messages, level) {
  const audio = messages.filter(({ type }) => type === "audio");
  assert.equal(audio.length, 1);
  const { originalContentUrl, duration } = audio[0];
  const url = new URL(originalContentUrl);
  assert.equal(url.protocol, "https:");
  assert.match(originalContentUrl, level === 1 ? /^[\x21-\x7E]+\.mp3$/ : /^[\x21-\x7E]+\.m4a$/);
  const question = tone.QUESTIONS_BY_LEVEL[level].find((q) => q.audioUrl === "." + decodeURIComponent(url.pathname));
  assert.ok(question, originalContentUrl);
  assert.ok(Number.isInteger(duration) && duration > 0);
  assert.equal(duration, question.durationMs);
  return question;
}

function lineRound(play) {
  const userId = "test-user";
  const event = { source: { userId }, replyToken: "test-token" };
  const games = new Map();
  const scores = [];
  async function send(input) {
    let messages;
    const handled = await play(event, input, {
      games,
      reply: (_, outgoing) => { messages = outgoing; },
      stageReward: ({ level, score }) => scores.push([level, score]),
    });
    assert.equal(handled, true);
    assert.ok(messages.length <= 5);
    // Webhook requests can be served by different instances.
    if (games.has(userId)) games.set(userId, JSON.parse(JSON.stringify(games.get(userId))));
    return messages;
  }
  return { send, scores, current: () => games.get(userId) };
}

for (const level of [2, 3]) {
  test(`LINE tone LV${level} grades the number beside the correct pattern after resuming`, async () => {
    const { handleToneGame } = await import("../api/tonegame.js");
    const { send, scores, current } = lineRound(handleToneGame);
    let messages = await send(`LV${level}`);
    const seen = new Set();
    for (let i = 0; i < 3; i++) {
      const question = checkAudio(messages, level);
      seen.add(question.word);
      const choices = messages.at(-1).text.trim().split("\n").slice(-4).map((line) => line.split(" ")[1]);
      const options = tone.answerOptionsFor(question);
      assert.deepEqual([...choices].sort(), options.map((o) => o.tones.join("–")).sort());
      const correct = options.find((o) => o.value === question.answer).tones.join("–");
      const index = choices.indexOf(correct);
      messages = await send(String((i === 1 ? (index + 1) % 4 : index) + 1));
      if (i === 1) assert.ok(messages[0].text.includes(correct));
    }
    assert.equal(seen.size, 3);
    assert.deepEqual(scores, [[level, 2]]);
    assert.equal(current(), undefined);
    assert.match(messages[0].text, new RegExp(`LV${level} チャレンジ完了`));
  });
}

for (const level of [1, 2, 3]) {
  test(`LINE pinyin LV${level} includes audio with every question and preserves both attempts`, async () => {
    const { handlePinyinGame } = await import("../api/pinyingame.js");
    const { send, scores, current } = lineRound(handlePinyinGame);
    let messages = await send(`level${level}`);
    for (let i = 0; i < 3; i++) {
      const word = current().questions[i];
      const expected = pinyin.QUESTIONS_BY_LEVEL[level].find((q) => q.char === word.char);
      assert.equal(checkAudio(messages, level).audioUrl, expected.audio);
      assert.ok(messages.at(-3).text.includes(`【${word.char}】`));
      assert.equal(messages.at(-2).type, "audio");
      assert.doesNotMatch(messages.at(-1).text, /ヒント|間違えた後/);
      assert.equal(current().attempts, 0);
      if (i !== 0) {
        const retry = await send("wrong");
        assert.doesNotMatch(retry[0].text, /「音声」|ヒント/);
        assert.equal(current().questionIndex, i);
        assert.equal(current().attempts, 1);
      }
      const answers = [word.pinyin, "wrong", pinyin.formattedPinyin(word)];
      messages = await send(answers[i]);
    }
    assert.deepEqual(scores, [[level, 2]]);
    assert.equal(current(), undefined);
    assert.equal(messages.some((m) => m.type === "audio"), false);
  });
}

test("LINE pinyin replay is optional and never consumes an attempt", async () => {
  const { handlePinyinGame } = await import("../api/pinyingame.js");
  const { send, current } = lineRound(handlePinyinGame);
  const first = await send("LV2");
  const audio = first.find((m) => m.type === "audio");
  assert.deepEqual(await send("音聲"), [audio]);
  assert.equal(current().attempts, 0);
  await send("wrong");
  assert.deepEqual(await send("音声"), [audio]);
  assert.equal(current().attempts, 1);
  assert.equal(current().questionIndex, 0);
});

test("LINE tone LV1 lists the options in tone order, so 1 means the first tone", async () => {
  const { handleToneGame } = await import("../api/tonegame.js");
  const { send } = lineRound(handleToneGame);
  for (let i = 0; i < 5; i++) {
    const messages = await send("LV1");
    assert.deepEqual(messages.at(-1).text.trim().split("\n").slice(-4).map((line) => line.split(" ")[1]),
      ["第一声", "第二声", "第三声", "第四声"]);
  }
});
