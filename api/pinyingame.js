import pinyin from "../pinyingame-data.js";
import { audioMessage, drawQuestions, finishRound } from "./_line-game.js";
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

function questionPrompt(game) {
  const question = game.questions[game.questionIndex];
  return `第 ${game.questionIndex + 1} / ${game.questions.length} 問\n\n【${question.char}】`;
}

async function playHint(event, game, reply) {
  const question = game.questions[game.questionIndex];
  if (game.attempts === 0) {
    await reply(event.replyToken, [{ type: "text", text: "💡 まず一度答えてみてね！\n\n間違えた後に 🔊 音声ヒントを使えます。" }]);
  } else if (game.hintUsed) {
    await reply(event.replyToken, [{ type: "text", text: "🔊 この問題の音声ヒントは、もう使ったよ！" }]);
  } else {
    game.hintUsed = true;
    await reply(event.replyToken, [
      audioMessage(question),
      { type: "text", text: `🔊 音声ヒント\n\n【${question.char}】\n\nもう一度、ピンイン＋声調を考えてみてね！` },
    ]);
  }
  return true;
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
      level, questions: drawQuestions(pinyin, level), questionIndex: 0, score: 0, attempts: 0, hintUsed: false,
    };
    games.set(userId, game);
    await reply(event.replyToken, [
      { type: "text", text: `🔤 LV${level} ピンインチャレンジ開始！💗\n\n1ラウンド ${game.questions.length}問\n` +
        `漢字を見て、ピンイン＋声調を入力してね！\n\n${questionPrompt(game)}` },
      { type: "text", text: `ピンイン＋声調を入力してください。\n\n例：${examples[level]}\n\n` +
        "🔊 1回目に間違えた後、音声ヒントを聞けます" },
    ]);
    return true;
  }

  const game = games.get(userId);
  if (!game) return false;
  if (["音声", "おんせい", "聽音", "听音", "audio"].includes(input)) {
    return playHint(event, game, reply);
  }

  const question = game.questions[game.questionIndex];
  const { isCorrect, hasCorrectBase } = pinyin.checkPinyin(question, message);
  game.attempts++;
  if (!isCorrect && game.attempts === 1) {
    const feedback = hasCorrectBase ? "❌ ピンインは合っているけど、声調が違うよ！" : "❌ もう一度チャレンジしてみてね！";
    await reply(event.replyToken, [{
      type: "text", text: `${feedback}\n\n【${question.char}】\n\n` +
        "🔊 「音声」と入力すると、1回だけヒントを聞けます！\n\nもう一度答えてみてね！",
    }]);
    return true;
  }

  if (isCorrect) game.score++;
  const correct = pinyin.formattedPinyin(question);
  const feedback = isCorrect
    ? `🎉 正解！\n\n【${question.char}】 → ${correct}\n⭐ 現在のスコア：${game.score} / ${game.questionIndex + 1}`
    : `❌ 残念！\n\n正解：${correct}`;
  game.questionIndex++;
  if (game.questionIndex === game.questions.length) return finishRound(event, game, feedback, context);

  game.attempts = 0;
  game.hintUsed = false;
  await reply(event.replyToken, [{
    type: "text", text: `${feedback}\n\n🔤 ${questionPrompt(game)}\n\n` +
      "ピンイン＋声調を入力してください。\n\n🔊 1回目に間違えた後、音声ヒントを聞けます",
  }]);
  return true;
}
