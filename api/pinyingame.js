import pinyin from "../pinyingame-data.js";
import { audioMessage, drawQuestions, finishRound, startRound } from "./_line-game.js";
import { replyToLine } from "./_line-webhook.js";

const games = new Map();
const levelMenu = "🔤 ピンインチャレンジ\n\nレベルを選んでね 💗\n\n" +
  "🟢 LV1　単漢字ピンイン\n🔵 LV2　二字語ピンイン\n🟣 LV3　短文ピンイン\n🔴 LV4　上級チャレンジ（準備中）\n\n" +
  "👉 「LV1」「LV2」「LV3」のどれかを入力してスタート！";
const examples = {
  1: "ma1 または mā",
  2: "gao1xing4 または gāoxìng",
  3: "wo3ai4ni3 または wǒ ài nǐ",
};

function questionMessages(game) {
  const question = game.questions[game.questionIndex];
  const first = game.questionIndex === 0;
  const intro = first ? `🔤 LV${game.level} ピンインチャレンジ開始！💗\n\n` : "🔤 ";
  const example = first ? `\n\n例：${examples[game.level]}` : "";
  return [
    { type: "text", text: `${intro}第 ${game.questionIndex + 1} / ${game.questions.length} 問\n\n【${question.char}】` },
    audioMessage(question),
    { type: "text", text: `音声を聞いて、声調つきのピンインを入力してね！${example}` },
  ];
}

export async function handlePinyinGame(event, message, context = { games, reply: replyToLine }) {
  const { games, reply } = context;
  const { userId } = event.source;
  const input = message.trim().toLowerCase();

  if (input === "ピンインチャレンジ開始" || input === "開始拼音") {
    await reply(event.replyToken, [{ type: "text", text: levelMenu }]);
    return true;
  }

  const level = Number(input.match(/^(?:lv|level)([1-4])$/)?.[1]);
  if (level === 4) {
    await reply(event.replyToken, [{ type: "text", text: "🔴 LV4 は準備中です。LV1〜LV3 に挑戦してみてね！💗" }]);
    return true;
  }
  if (level) {
    const game = {
      level, questions: drawQuestions(pinyin, level), questionIndex: 0, score: 0, attempts: 0,
    };
    return startRound(event, game, questionMessages(game), context);
  }

  const game = games.get(userId);
  if (!game) return false;
  const question = game.questions[game.questionIndex];
  if (["音声", "音聲", "おんせい", "聽音", "听音", "audio"].includes(input)) {
    question.hint_used = true;
    await reply(event.replyToken, [audioMessage(question)]);
    return true;
  }

  if (!input || message.length > 300 || message.includes("\0")) {
    await reply(event.replyToken, [{ type: "text", text: "声調つきのピンインを入力してね！" }]);
    return true;
  }
  const { isCorrect, hasCorrectBase } = pinyin.checkPinyin(question, message);
  if (context.recordAnswer) (question.answer_attempts ??= []).push({ input: message, is_correct: isCorrect });
  game.attempts++;
  if (!isCorrect && game.attempts === 1) {
    const feedback = hasCorrectBase ? "❌ ピンインは合っているけど、声調が違うよ！" : "❌ おしい！";
    await reply(event.replyToken, [{
      type: "text", text: `${feedback}\n\n【${question.char}】\n\n音声をもう一度聞いて、答えてみてね！`,
    }]);
    return true;
  }

  if (isCorrect) game.score++;
  const correct = pinyin.formattedPinyin(question);
  context.recordAnswer?.(game, {
    question_id: pinyin.questionId(question), character: question.char,
    selected_pinyin: message, correct_pinyin: correct, is_correct: isCorrect,
    attempts: game.attempts, answer_attempts: question.answer_attempts, hint_used: Boolean(question.hint_used),
  });
  const feedback = isCorrect
    ? `🎉 正解！\n\n【${question.char}】 → ${correct}\n⭐ 現在のスコア：${game.score} / ${game.questionIndex + 1}`
    : `❌ 残念！\n\n正解：${correct}`;
  game.questionIndex++;
  if (game.questionIndex === game.questions.length) return finishRound(event, game, feedback, context);

  game.attempts = 0;
  await reply(event.replyToken, [{ type: "text", text: feedback }, ...questionMessages(game)]);
  return true;
}
