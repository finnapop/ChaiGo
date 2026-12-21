import { randomUUID } from "node:crypto";
import missions from "../mission-progress.js";
import { calculateProgress, createAccount, getDatabase, lineSession } from "./auth/_learning.js";
import { handleToneGame } from "./tonegame.js";
import { handlePinyinGame } from "./pinyingame.js";

const { completedGames, formatStageReward } = missions;
const gameHandlers = { tone: handleToneGame, pinyin: handlePinyinGame };

export function selectedLineMode(message) {
  if (message === "声調チャレンジ開始" || message.toLowerCase() === "start") return "tone";
  if (message === "ピンインチャレンジ開始") return "pinyin";
  if (message === "チャット START！") return "chat";
}

// Called only after verifying the webhook signature. A signed text message
// also has a stable message ID, so an unfamiliar event ID need not lose a round.
export function lineGameEvent(event) {
  if (!/^U[0-9a-f]{32}$/i.test(event.source?.userId ?? "")) return;
  const timestamp = typeof event.timestamp === "string" && /^\d+$/.test(event.timestamp)
    ? Number(event.timestamp) : event.timestamp;
  if (!Number.isSafeInteger(timestamp) || timestamp <= 0) return;
  let id = event.webhookEventId;
  if (typeof id !== "string" || !/^[0-9A-Z]{26}$/i.test(id)) {
    const messageId = event.message?.id;
    if (typeof messageId !== "string" || !/^\d{1,40}$/.test(messageId)) return;
    id = `message:${messageId}`;
  }
  return { ...event, timestamp, webhookEventId: id };
}

export async function syncLineGameEvent(event, message) {
  if (event.mode === "standby") return { handled: true };
  const verified = lineGameEvent(event);
  if (!verified) return;
  return applyLineGameEvent(await getDatabase(), verified, message);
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
    let session;
    let handled = false;
    if (gameHandlers[mode]) {
      // The map supplies the current round to the existing game handler for this event.
      const games = new Map(rounds[mode] ? [[userId, rounds[mode]]] : []);
      const now = Date.now();
      const timestamp = Math.min(event.timestamp, now);
      handled = await gameHandlers[mode](event, selected === "tone" ? "声調チャレンジ開始" : message, {
        games, timestamp,
        reply: (_token, outgoing) => { messages = outgoing; },
        recordAnswer(game, answer) {
          if (!game.answers) return;
          const lastAt = game.answers.at(-1)?.answered_at;
          game.answers.push({
            ...answer, session_id: game.session_id, game_type: mode, level: game.level,
            question_order: game.questionIndex + 1, answered_at: new Date(timestamp).toISOString(),
            response_time_ms: timestamp - (lastAt ? Date.parse(lastAt) : game.startedAt),
          });
        },
        stageReward: (game) => {
          // A round in progress during deployment may only have a score.
          session = lineSession({
            type: mode, session_id: game.session_id ?? randomUUID(), level: game.level,
            score: game.score, total: game.questions.length, timestamp,
            startedAt: game.startedAt, answers: game.answers,
          });
          const progress = calculateProgress(activities, completedGames(mode, [session]), undefined, false, now);
          activities = [...progress.activities.values()];
          const reward = formatStageReward(mode, session, progress) || "0 pt（全問正解で獲得できます）";
          const balance = event.source.type === "user" ? `\n使えるポイント：${progress.balance} pt` : "";
          return `WEBポイント：${reward}${balance}\n学習履歴に保存しました。`;
        },
      });
      if (!handled) return { handled, mode };
      if (games.has(userId)) rounds[mode] = games.get(userId);
      else delete rounds[mode];
    }

    const eventIds = previous?.timestamp === event.timestamp ? [...previous.eventIds, id] : [id];
    const state = {
      mode, rounds, timestamp: event.timestamp, eventIds,
      lastCompleted: session?.session_id ?? previous?.lastCompleted,
    };
    // The round, event ID and points must commit together. Web writes share this revision.
    const changed = await sql`
      WITH updated AS (
        UPDATE chaigo_learning_accounts
        SET revision = revision + 1, line_game = ${JSON.stringify(state)}::jsonb,
          activities = ${JSON.stringify(activities)}::jsonb
        WHERE line_user_id = ${userId} AND revision = ${account.revision}
        RETURNING line_user_id
      ), saved AS (
        INSERT INTO chaigo_learning_sessions (line_user_id, game_type, session_id, completed, data)
        SELECT line_user_id, ${mode}, ${session?.session_id ?? null}::uuid, true,
          ${JSON.stringify(session ?? null)}::jsonb || jsonb_build_object('play_count', (
            SELECT count(*) + 1 FROM chaigo_learning_sessions
            WHERE line_user_id = ${userId} AND game_type = ${mode} AND completed
          ))
        FROM updated WHERE ${Boolean(session)}
      )
      SELECT line_user_id FROM updated
    `;
    if (changed.length) return { handled, messages, mode };
  }
  throw new Error("LINE game update conflicted");
}
