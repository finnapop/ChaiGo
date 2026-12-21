import { randomUUID } from "node:crypto";
import tone from "../tonegame-data.js";

// Serve the same static files as the web games. URL encodes Chinese filenames.
const origin = `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL || "chai-go.vercel.app"}`;
const durationByPath = new Map(Object.values(tone.QUESTIONS_BY_LEVEL).flat()
  .map(({ audioUrl, durationMs }) => [audioUrl, durationMs]));
// Persisted LINE rounds may still reference the filenames without tone digits.
const renamedAudio = new Map(tone.LV2_QUESTIONS.map(({ word, audioUrl }) => [
  new URL(`./ToneGame/audio/lv2/${word}.m4a`, origin).href, new URL(audioUrl, origin).href,
]));

export function drawQuestions(bank, level) {
  const count = tone.LEVELS.find(({ id }) => id === level).questionsPerRound;
  return tone.shuffle(bank.QUESTIONS_BY_LEVEL[level]).slice(0, count).map((question) => {
    const path = question.audioUrl ?? question.audio;
    return { ...question, audio: new URL(path, origin).href, duration: durationByPath.get(path) };
  });
}

export function audioMessage(question) {
  const originalContentUrl = renamedAudio.get(question.audio) ?? question.audio;
  return { type: "audio", originalContentUrl, duration: question.duration };
}

export async function startRound(event, game, messages, context) {
  if (context.stageReward) {
    game.session_id = randomUUID();
    game.startedAt = context.timestamp ?? Date.now();
    game.answers = [];
  } else {
    messages[0].text = "※ 練習モードです。WEBにポイントと学習履歴は保存されません。\n\n" + messages[0].text;
  }
  context.games.set(event.source.userId, game);
  await context.reply(event.replyToken, messages);
  return true;
}

export async function finishRound(event, game, feedback, context) {
  const total = game.questions.length;
  const percentage = Math.round(game.score / total * 100);
  const result = percentage === 100 ? "🏆 全問正解！すごい！"
    : percentage >= 66 ? "🎉 いい感じ！あと少しで満点！"
      : "💪 大丈夫！もう一度チャレンジしてみよう！";
  const reward = context.stageReward?.(game) ?? "今回はWEBと同期できなかったため、ポイントと学習履歴は保存されていません。";
  context.games.delete(event.source.userId);
  await context.reply(event.replyToken, [{
    type: "text",
    text: `${feedback}\n\n🎊 LV${game.level} チャレンジ完了！\n\n` +
      `成績：${game.score} / ${total}\n正答率：${percentage}%\n\n${result}` +
      (reward ? `\n\n${reward}` : "") +
      `\n\nもう一度挑戦する？\n「LV${game.level}」と入力してね！💗`,
  }]);
  return true;
}
