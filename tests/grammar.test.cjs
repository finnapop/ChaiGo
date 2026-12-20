const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");
const { QUESTIONS_BY_LEVEL, shuffledWords, gradeOrder } = require("../grammar-data.js");
const { completedGames, applyProgress, learningStats } = require("../mission-progress.js");

test("all grammar levels can draw three distinct questions with complete, shuffled card sets", () => {
  const ids = new Set();
  for (const [level, bank] of Object.entries(QUESTIONS_BY_LEVEL)) {
    assert.ok(bank.length >= 3);
    for (const question of bank) {
      assert.equal(question.level, Number(level));
      assert.ok(question.hint && question.prompt);
      assert.ok(!ids.has(question.id));
      ids.add(question.id);
      for (const order of question.orders) {
        assert.deepEqual(gradeOrder(question, order), { input: order, is_correct: true });
        assert.equal(gradeOrder(question, order.split(" ").reverse().join(" ")).is_correct, false);
      }
      for (let i = 0; i < 12; i++) {
        const shuffled = shuffledWords(question).join(" ");
        assert.equal(gradeOrder(question, shuffled).is_correct, false);
      }
    }
  }
});

test("time can precede or follow the subject, but cards cannot be replaced, dropped or duplicated", () => {
  const question = QUESTIONS_BY_LEVEL[3].find(({ id }) => id === "train");
  assert.ok(gradeOrder(question, "我們 明天 坐火車 去 台南").is_correct);
  assert.ok(gradeOrder(question, "明天 我們 坐火車 去 台南").is_correct);
  assert.equal(gradeOrder(question, "坐火車 明天 我們 去 台南").is_correct, false);
  for (const invalid of ["我們 明天 坐火車 去 台北", "明天 坐火車 去 台南", "我們 我們 坐火車 去 台南", null]) {
    assert.equal(gradeOrder(question, invalid), null);
  }
});

test("guest grammar records stay separate from pinyin and share the daily points limit", async () => {
  const storage = new Map();
  const window = {};
  const localStorage = { getItem: (key) => storage.get(key), setItem: (key, value) => storage.set(key, value) };
  runInNewContext(readFileSync(join(__dirname, "../mockPinyinLearningService.js"), "utf8"), { window, localStorage });
  const game = window.ChaiGoMockGrammarLearningService;
  const questions = QUESTIONS_BY_LEVEL[1].slice(0, 3);
  const session_id = "grammar-round";
  await game.startSession({ session_id, level: 1, question_ids: questions.map((q) => q.id), total_questions: 3 });
  for (const [index, question] of questions.entries()) {
    const answer = { session_id, question_order: index + 1, question_id: question.id, is_correct: true, attempts: 1 };
    assert.equal((await game.saveAnswer(answer)).duplicate, false);
    assert.equal((await game.saveAnswer(answer)).duplicate, true);
  }
  const { summary } = await game.completeSession(session_id);
  assert.equal(summary.game_type, "grammar");
  assert.equal(summary.score, 3);
  assert.equal((await game.completeSession(session_id)).summary.play_count, 1);
  assert.equal((await window.ChaiGoMockPinyinLearningService.getSessionHistory()).length, 0);
  const [round] = completedGames("grammar", await game.getSessionHistory());
  const first = applyProgress([], [round], null, () => {}, false, {});
  assert.equal(learningStats(first).subjects.grammar, 5);
  const games = ["grammar", "pinyin", "tone", "tone"].map((type, index) => ({
    ...round, type, level: index === 3 ? 2 : 1, sessionKey: type + ":" + index,
  }));
  const next = applyProgress([...first.activities.values()], games, null, () => {}, false, {});
  assert.equal(next.balance, 15);
  assert.deepEqual(learningStats(next).subjects, { tone: 5, pinyin: 5, grammar: 5 });
});

test("the daily API checks cards against the account's saved LV1 grammar question", async () => {
  const { runLearningOperation } = await import("../api/auth/_learning.js");
  const { dayKey } = require("../mission-progress.js");
  const day = dayKey(Date.now());
  const question = QUESTIONS_BY_LEVEL[1][0];
  const daily = {
    id: `daily:${day}`, type: "daily", day, kind: "grammar", question,
    cards: shuffledWords(question), points: 0,
  };
  function sql(parts) {
    const statement = parts.join("?").trim();
    if (statement.startsWith("INSERT INTO")) return [];
    if (statement.startsWith("SELECT revision")) return [{ revision: 0, activities: [structuredClone(daily)] }];
    assert.match(statement, /^UPDATE chaigo_learning_accounts/);
    return [{ revision: 1 }];
  }
  const submit = (response) => runLearningOperation(sql, "user", {
    operation: "progress", action: { type: "daily", day, response, correct: true },
  });
  await assert.rejects(submit(1), { status: 400 });
  await assert.rejects(submit(QUESTIONS_BY_LEVEL[1][1].orders[0]), { status: 400 });
  assert.equal((await submit(daily.cards.join(" "))).progress.daily.correct, false);
  assert.equal((await submit(question.orders[0])).progress.daily.correct, true);
});

test("the learning API regrades grammar attempts and only accepts valid card orders", async () => {
  const { runLearningOperation } = await import("../api/auth/_learning.js");
  const session_id = "760b083a-8dcb-40a0-8a15-0c1a3ff824cd";
  const questions = QUESTIONS_BY_LEVEL[3].slice(0, 3);
  const question = questions[0];
  function sql(parts) {
    const statement = parts.join("?").trim();
    if (statement.startsWith("SELECT revision")) {
      const round = {
        session_id, level: 3, total_questions: 3, question_ids: questions.map((q) => q.id),
        status: "started", answers: [],
      };
      return [{ revision: 0, round, activities: [] }];
    }
    assert.match(statement, /^WITH updated AS/);
    return [{ session_id }];
  }

  const submit = (...inputs) => runLearningOperation(sql, "user", {
    operation: "answer", game: "grammar", session_id, question_id: question.id, question_order: 1,
    answer_attempts: inputs.map((input) => ({ input, is_correct: true })),
    is_correct: true, correct_answer: "ignored",
  });
  const wrong = [...question.words].reverse().join(" ");
  await assert.rejects(submit("我 我 我 我 我"), { status: 400 });
  await assert.rejects(submit(wrong), { status: 400 });
  await assert.rejects(submit(question.orders[0], wrong), { status: 400 });
  const { answer } = await submit(wrong, question.orders[1]);
  assert.deepEqual(answer.answer_attempts.map((attempt) => attempt.is_correct), [false, true]);
  assert.equal(answer.is_correct, true);
  assert.equal(answer.correct_answer, question.words.join("") + question.punctuation);
  const stillWrong = [question.words.at(-1), ...question.words.slice(0, -1)].join(" ");
  assert.equal((await submit(wrong, stillWrong)).answer.is_correct, false);
});
