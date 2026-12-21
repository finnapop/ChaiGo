import tone from "../tonegame-data.js";
import { audioMessage, drawQuestions, finishRound, startRound } from "./_line-game.js";
import { replyToLine } from "./_line-webhook.js";

const games = new Map();
const digits = ["1️⃣", "2️⃣", "3️⃣", "4️⃣"];
const levelMenu = "🎧 声調チャレンジ\n\nレベルを選んでね 💗\n\n" +
  "🟢 LV1　単音節の声調\n🔵 LV2　二音節の声調\n🟣 LV3　ステップアップ\n🔴 LV4　上級チャレンジ（準備中）\n\n" +
  "👉 「LV1」「LV2」「LV3」のどれかを入力してスタート！";

function optionLabel(option) {
  return option.tones?.join("–") ?? option.label.replace("聲", "声");
}

function newRound(level) {
  const questions = drawQuestions(tone, level).map((question) => {
    // Keep the data order so LV1 numbers match tones (1 = 第一聲 ... 4 = 第四聲).
    // Persist it so the display positions stay the same across webhook calls.
    const choices = tone.answerOptionsFor(question);
    return {
      id: question.id,
      audioId: question.audioId,
      audio: question.audio,
      duration: question.duration,
      choices: choices.map(optionLabel),
      answer: choices.findIndex(({ value }) => value === question.answer) + 1,
    };
  });
  return { level, questions, questionIndex: 0, score: 0 };
}

function choicesFor(question) {
  // Rounds started before LV2 and LV3 were enabled always used the four tones in order.
  return question.choices ?? tone.TONE_OPTIONS.map(optionLabel);
}

function questionMessages(game) {
  const question = game.questions[game.questionIndex];
  const instructions = game.level === 1 ? "音声を聞いて、どの声調か当ててね！" : "音声を聞いて、声調の順番を選んでね！";
  const intro = game.questionIndex === 0
    ? `🎧 LV${game.level} 声調チャレンジ開始！💗\n\n1ラウンド ${game.questions.length}問\n${instructions}\n\n`
    : "🎧 ";
  return [
    { type: "text", text: `${intro}第 ${game.questionIndex + 1} / ${game.questions.length} 問` },
    audioMessage(question),
    { type: "text", text: "選択肢の番号で答えてね：\n\n" +
      choicesFor(question).map((label, i) => `${digits[i]} ${label}`).join("\n") },
  ];
}

export async function handleToneGame(event, message, context = { games, reply: replyToLine }) {
  const { games, reply } = context;
  const { userId } = event.source;
  const input = message.trim().toLowerCase();

  if (input === "声調チャレンジ開始" || input === "start") {
    await reply(event.replyToken, [{ type: "text", text: levelMenu }]);
    return true;
  }

  const level = Number(input.match(/^(?:lv|level)([1-4])$/)?.[1]);
  if (level === 4) {
    await reply(event.replyToken, [{ type: "text", text: "🔴 LV4 は準備中です。LV1〜LV3 に挑戦してみてね！💗" }]);
    return true;
  }
  if (level) {
    const game = newRound(level);
    return startRound(event, game, questionMessages(game), context);
  }

  const game = games.get(userId);
  if (!game) return false;
  if (!/^[1-4]$/.test(input)) {
    await reply(event.replyToken, [{ type: "text", text: "1、2、3、4 のどれかで答えてね！😊" }]);
    return true;
  }

  const question = game.questions[game.questionIndex];
  const correct = Number(input) === question.answer;
  context.recordAnswer?.(game, {
    question_id: question.id, audio_id: question.audioId,
    selected_answer: Number(input), correct_answer: question.answer, is_correct: correct,
    selected_pattern: game.level > 1 ? choicesFor(question)[Number(input) - 1] : undefined,
  });
  if (correct) game.score++;
  const feedback = correct ? "🎉 正解！"
    : `❌ 不正解！\n正解は：${digits[question.answer - 1]} ${choicesFor(question)[question.answer - 1]}`;
  game.questionIndex++;
  if (game.questionIndex === game.questions.length) return finishRound(event, game, feedback, context);

  await reply(event.replyToken, [
    { type: "text", text: `${feedback}\n\n現在のスコア：${game.score} / ${game.questionIndex}` },
    ...questionMessages(game),
  ]);
  return true;
}
