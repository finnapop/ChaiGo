import missions from "../mission-progress.js";
import { calculateProgress, createAccount, getDatabase } from "./auth/_learning.js";
import { handleToneGame } from "./tonegame.js";
import { handlePinyinGame } from "./pinyingame.js";

const { formatStageReward } = missions;
const gameHandlers = { tone: handleToneGame, pinyin: handlePinyinGame };

export function selectedLineMode(message) {
  if (message === "声調チャレンジ開始" || message.toLowerCase() === "start") return "tone";
  if (message === "ピンインチャレンジ開始") return "pinyin";
  if (message === "チャット START！") return "chat";
}

function eligibleEvent(event) {
  return Boolean(/^U[0-9a-f]{32}$/i.test(event.source?.userId ?? "")
    && /^[0-9A-Z]{26}$/.test(event.webhookEventId ?? "")
    && Number.isSafeInteger(event.timestamp) && event.timestamp > 0);
}

export async function syncLineGameEvent(event, message) {
  if (!eligibleEvent(event)) return;
  if (event.mode === "standby") return { handled: true };
  return applyLineGameEvent(await getDatabase(), event, message);
}

export async function applyLineGameEvent(sql, event, message) {
  const userId = event.source.userId;
  const id = event.webhookEventId;
  const selected = selectedLineMode(message);
  for (let attempt = 0; attempt < 8; attempt++) {
    const [account] = await sql`
      SELECT revision, activities, line_game FROM chaigo_learning_accounts WHERE line_user_id = ${userId}
    `;
    const previous = account?.line_game;
    const mode = selected ?? previous?.mode;
    if (event.timestamp < previous?.timestamp || previous?.eventIds.includes(id)) {
      return { handled: true, mode: previous.mode };
    }
    if (!gameHandlers[mode] && !(selected === "chat" && previous)) return { handled: false, mode };
    if (!account) {
      await createAccount(sql, userId);
      continue;
    }

    const rounds = { ...previous?.rounds };
    let activities = account.activities;
    let messages;
    let handled = false;
    if (gameHandlers[mode]) {
      // The map supplies the current round to the existing game handler for this event.
      const games = new Map(rounds[mode] ? [[userId, rounds[mode]]] : []);
      const now = Date.now();
      const timestamp = Math.min(event.timestamp, now);
      handled = await gameHandlers[mode](event, selected === "tone" ? "声調チャレンジ開始" : message, {
        games,
        reply: (_token, outgoing) => { messages = outgoing; },
        stageReward: (game) => {
          const sessionId = `line:${id}`;
          const progress = calculateProgress(activities, [{
            type: mode, sessionKey: `${mode}:${sessionId}`, level: game.level, source: "line",
            score: game.score, total: game.questions.length, timestamp,
          }], undefined, false, now);
          activities = [...progress.activities.values()];
          const reward = formatStageReward(mode, {
            session_id: sessionId, score: game.score, total_questions: game.questions.length,
            completed_at: new Date(timestamp).toISOString(),
          }, progress);
          return reward ? `WEBポイント：${reward}` : "";
        },
      });
      if (!handled) return { handled, mode };
      if (games.has(userId)) rounds[mode] = games.get(userId);
      else delete rounds[mode];
    }

    const eventIds = previous?.timestamp === event.timestamp ? [...previous.eventIds, id] : [id];
    const state = { mode, rounds, timestamp: event.timestamp, eventIds };
    // The round, event ID and points must commit together. Web writes share this revision.
    const changed = await sql`
      UPDATE chaigo_learning_accounts
      SET revision = revision + 1, line_game = ${JSON.stringify(state)}::jsonb,
        activities = ${JSON.stringify(activities)}::jsonb
      WHERE line_user_id = ${userId} AND revision = ${account.revision}
      RETURNING revision
    `;
    if (changed.length) return { handled, messages, mode };
  }
  throw new Error("LINE game update conflicted");
}
