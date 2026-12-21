import { neon } from "@neondatabase/serverless";
import tone from "../../tonegame-data.js";
import pinyin from "../../pinyingame-data.js";
import grammar from "../../grammar-data.js";
import missions from "../../mission-progress.js";
import { callbackUrl } from "./_line.js";
import { isRaceAction, raceRoom, RaceError } from "./_race.js";
import { mergeGuestProgress } from "./_guest.js";
import { weeklyBoard } from "./_weekly.js";
import { SESSION_COOKIE, allowMethod, openCookie, readCookie, sessionKey } from "./_session.js";

const { applyProgress, gradeDailyAnswer, completedGames, formatStageReward, dayKey, BADGES, REWARDS } = missions;
const banks = { tone, pinyin, grammar };
const questionBanks = new Map(Object.entries(banks).map(([game, bank]) => [
  game,
  new Map(Object.values(bank.QUESTIONS_BY_LEVEL).flat().map((question) => [
    game === "pinyin" ? pinyin.questionId(question) : question.id, question,
  ])),
]));
const rewardIds = new Set([...REWARDS, ...BADGES].map(({ id }) => id));
const badgeIds = new Set(BADGES.map(({ id }) => id));
const uuidPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const invalid = "学習記録の送信内容を確認してください。";
let database;
let schemaReady;

class LearningError extends Error {
  constructor(status, message = invalid) {
    super(message);
    this.status = status;
  }
}

function requireInput(condition) {
  if (!condition) throw new LearningError(400);
}

export async function ensureLearningSchema(sql) {
  await sql.transaction([
    sql`SELECT pg_advisory_xact_lock(630812146)`,
    sql`
      CREATE TABLE IF NOT EXISTS chaigo_learning_accounts (
        line_user_id text PRIMARY KEY,
        revision bigint NOT NULL DEFAULT 0,
        activities jsonb NOT NULL DEFAULT '[]'::jsonb
      )
    `,
    sql`ALTER TABLE chaigo_learning_accounts ADD COLUMN IF NOT EXISTS line_game jsonb`,
    sql`ALTER TABLE chaigo_learning_accounts ADD COLUMN IF NOT EXISTS race_partner text`,
    sql`ALTER TABLE chaigo_learning_accounts ADD COLUMN IF NOT EXISTS guest_import_id uuid`,
    sql`CREATE UNIQUE INDEX IF NOT EXISTS chaigo_guest_import_owner
        ON chaigo_learning_accounts (guest_import_id) WHERE guest_import_id IS NOT NULL`,
    sql`ALTER TABLE chaigo_learning_accounts ADD COLUMN IF NOT EXISTS hosted_races bigint NOT NULL DEFAULT 0`,
    sql`
      CREATE TABLE IF NOT EXISTS chaigo_weekly_races (
        week_start date PRIMARY KEY,
        heats jsonb NOT NULL
      )
    `,
    sql`
      CREATE TABLE IF NOT EXISTS chaigo_daily_rankings (
        ranking_day date PRIMARY KEY,
        standings jsonb NOT NULL
      )
    `,
    sql`
      CREATE TABLE IF NOT EXISTS chaigo_race_rooms (
        code text PRIMARY KEY,
        members jsonb NOT NULL,
        revision integer NOT NULL DEFAULT 0,
        starts_at bigint,
        expires_at timestamptz NOT NULL DEFAULT (now() + interval '15 minutes')
      )
    `,
    sql`
      CREATE TABLE IF NOT EXISTS chaigo_learning_sessions (
        line_user_id text NOT NULL REFERENCES chaigo_learning_accounts(line_user_id),
        game_type text NOT NULL CONSTRAINT chaigo_learning_sessions_game_type_v2
          CHECK (game_type IN ('tone', 'pinyin', 'grammar')),
        session_id uuid NOT NULL,
        completed boolean NOT NULL,
        data jsonb NOT NULL,
        PRIMARY KEY (line_user_id, game_type, session_id)
      )
    `,
    // Earlier installations have PostgreSQL's default name for the two-game check.
    sql`
      DO $$
      BEGIN
        IF EXISTS (
          SELECT FROM pg_constraint WHERE conrelid = 'chaigo_learning_sessions'::regclass
            AND conname = 'chaigo_learning_sessions_game_type_check'
        ) THEN
          ALTER TABLE chaigo_learning_sessions
            DROP CONSTRAINT chaigo_learning_sessions_game_type_check,
            ADD CONSTRAINT chaigo_learning_sessions_game_type_v2 CHECK (game_type IN ('tone', 'pinyin', 'grammar'));
        END IF;
      END $$
    `,
  ]);
}

export async function getDatabase() {
  database ??= neon(process.env.DATABASE_URL);
  schemaReady ??= ensureLearningSchema(database).catch((error) => {
    schemaReady = undefined;
    throw error;
  });
  await schemaReady;
  return database;
}

function validText(value, limit) {
  return typeof value === "string" && value.length <= limit && value.trim().length > 0 && !value.includes("\0");
}

function validateOperation(body) {
  requireInput(body && typeof body === "object" && !Array.isArray(body));
  const { operation, game, action } = body;
  if (operation === "weekly") {
    return requireInput(body.partnerId === undefined || BADGES.some((badge) => badge.partnerId === body.partnerId));
  }
  if (operation === "race") return requireInput(isRaceAction(action));
  if (operation === "history" || operation === "lineStatus" || operation === "guestImportStatus") return;
  if (operation === "importGuest") {
    return requireInput(typeof body.sourceId === "string" && uuidPattern.test(body.sourceId)
      && Array.isArray(body.sessions) && Array.isArray(body.daily) && Array.isArray(body.rewards)
      && (body.sessions.length || body.daily.length));
  }
  if (operation === "progress") {
    if (action === undefined) return;
    requireInput(action && typeof action === "object");
    if (action.type === "equip") {
      requireInput(action.id === null || badgeIds.has(action.id));
    } else if (action.type === "redeem") {
      requireInput(rewardIds.has(action.id)
        && (badgeIds.has(action.id) || (Number.isSafeInteger(action.count) && action.count >= 0)));
    } else {
      requireInput(["daily", "checkin"].includes(action.type) && /^\d{4}-\d{2}-\d{2}$/.test(action.day));
      if (action.type === "daily") requireInput(Number.isInteger(action.response) || validText(action.response, 80));
    }
    return;
  }
  requireInput(["start", "answer", "complete"].includes(operation) && questionBanks.has(game)
    && typeof body.session_id === "string" && uuidPattern.test(body.session_id));
}

// The original LV2 round contained these four words in random order. Only
// archived rounds can use that format. New games still use the live bank size.
const originalToneLv2 = new Set(["lv2-開心", "lv2-天氣", "lv2-草莓", "lv2-可愛"]);

function newRound(body, playCount, now, { fromGuestHistory = false } = {}) {
  const { game, session_id, level, question_ids, total_questions } = body;
  const originalRound = fromGuestHistory && game === "tone" && level === 2 && total_questions === originalToneLv2.size
    && Array.isArray(question_ids) && question_ids.every((id) => originalToneLv2.has(id));
  const roundSize = originalRound ? originalToneLv2.size
    : game === "tone" ? tone.LEVELS.find(({ id }) => id === level)?.questionsPerRound : 3;
  requireInput(Number.isInteger(level) && level >= 1 && level <= 3
    && total_questions === roundSize && Array.isArray(question_ids)
    && question_ids.length === roundSize && new Set(question_ids).size === roundSize
    && question_ids.every((id) => questionBanks.get(game).get(id)?.level === level));
  return {
    session_id, game_type: game, level, question_ids, total_questions,
    started_at: new Date(now).toISOString(), completed_at: null, status: "started",
    play_count: playCount + 1, correct_count: 0, wrong_count: 0, score: 0, accuracy: 0, answers: [],
  };
}

function gradeAnswer(body, session, now) {
  const { game, question_id, question_order, response_time_ms } = body;
  const question = questionBanks.get(game).get(question_id);
  const answer = {
    session_id: session.session_id, game_type: game, level: session.level, question_id, question_order,
    answered_at: new Date(now).toISOString(),
    response_time_ms: Number.isSafeInteger(response_time_ms) && response_time_ms >= 0 ? response_time_ms : 0,
  };
  if (game === "tone") {
    const selected = tone.answerOptionsFor(question).find(({ value }) => value === body.selected_answer);
    requireInput(selected);
    return {
      ...answer, audio_id: question.audioId, correct_answer: question.answer,
      selected_pattern: question.options ? selected.label : undefined,
      selected_answer: body.selected_answer, is_correct: body.selected_answer === question.answer,
    };
  }

  const { answer_attempts } = body;
  requireInput(Array.isArray(answer_attempts) && answer_attempts.length >= 1 && answer_attempts.length <= 2
    && answer_attempts.every((attempt) => validText(attempt?.input, 300)));
  const attempts = answer_attempts.map(({ input }) => game === "grammar"
    ? grammar.gradeOrder(question, input)
    : { input, is_correct: pinyin.checkPinyin(question, input).isCorrect });
  requireInput(attempts.every(Boolean));
  const last = attempts.at(-1);
  requireInput((attempts.length === 2 && !attempts[0].is_correct) || (attempts.length === 1 && last.is_correct));
  if (game === "grammar") {
    return {
      ...answer, prompt: question.prompt, correct_answer: question.words.join("") + question.punctuation,
      is_correct: last.is_correct, attempts: attempts.length, answer_attempts: attempts,
    };
  }
  return {
    ...answer, character: question.char, correct_pinyin: pinyin.formattedPinyin(question),
    selected_pinyin: last.input, is_correct: last.is_correct, attempts: attempts.length,
    answer_attempts: attempts, hint_used: Boolean(body.hint_used),
  };
}

function finishRound(round, now) {
  requireInput(round.answers.length === round.total_questions);
  const correct = round.answers.filter(({ is_correct }) => is_correct).length;
  Object.assign(round, {
    status: "completed", completed_at: new Date(now).toISOString(), score: correct, correct_count: correct,
    wrong_count: round.total_questions - correct, accuracy: Math.round(correct * 100 / round.total_questions),
  });
}

export function calculateProgress(activities, games, action, includeDaily, now) {
  return applyProgress(activities, games, action, () => {}, includeDaily, banks, now);
}

function serializeProgress(progress) {
  return {
    ...progress,
    activities: [...progress.activities],
    stageTotals: [...progress.stageTotals],
    tickets: [...progress.tickets],
    badges: [...progress.badges],
  };
}

export function lineSession({ type, session_id, level, score, total, timestamp, startedAt = timestamp, answers = [] }) {
  return {
    session_id, game_type: type, source: "line", level, status: "completed",
    started_at: new Date(startedAt).toISOString(), completed_at: new Date(timestamp).toISOString(),
    total_questions: total, score, correct_count: score, wrong_count: total - score,
    accuracy: Math.round(score * 100 / total),
    question_ids: answers.map(({ question_id }) => question_id), answers,
  };
}

async function readHistory(sql, userId) {
  // Before LINE saved rounds, only paid stages had a record. Show those
  // summaries without re-awarding points or inventing individual answers.
  const rows = await sql`
    SELECT data FROM chaigo_learning_sessions WHERE line_user_id = ${userId}
    UNION ALL
    SELECT credit FROM chaigo_learning_accounts, jsonb_array_elements(activities) AS credit
    WHERE line_user_id = ${userId} AND credit->>'source' = 'line'
      AND credit->>'sessionKey' LIKE (credit->>'type') || ':line:%'
  `;
  return rows.map(({ data }) => {
    if (data.game_type) return data;
    return lineSession({ ...data, session_id: data.sessionKey.slice(data.type.length + 1) });
  }).sort((a, b) => b.started_at.localeCompare(a.started_at));
}

async function readProgress(sql, userId, { action, includeDaily, includeHistory }) {
  const mayWrite = includeDaily !== false || Boolean(action);
  if (mayWrite) await createAccount(sql, userId);
  for (let attempt = 0; attempt < 8; attempt++) {
    const [account] = await sql`
      SELECT revision, activities, CASE WHEN ${includeHistory !== false}::boolean THEN (
        SELECT jsonb_agg(data - 'answers' - 'question_ids')
        FROM chaigo_learning_sessions WHERE line_user_id = ${userId} AND completed
      ) END AS completed_rounds
      FROM chaigo_learning_accounts WHERE line_user_id = ${userId}
    `;
    const now = Date.now();
    const hasDaily = includeDaily !== false || ["daily", "checkin"].includes(action?.type);
    const data = account?.activities ?? [];
    // Reject malformed attempts before writing to the account.
    if (action?.type === "daily" && action.day === dayKey(now)) {
      const daily = data.find(({ id }) => id === `daily:${action.day}`);
      requireInput(daily && gradeDailyAnswer(daily, action.response, banks) !== null);
    }
    const progress = calculateProgress(data, [], action, hasDaily, now);
    if (progress.changed) {
      const rows = await sql`
        UPDATE chaigo_learning_accounts
        SET revision = revision + 1, activities = ${JSON.stringify([...progress.activities.values()])}::jsonb
        WHERE line_user_id = ${userId} AND revision = ${account.revision}
        RETURNING revision
      `;
      if (!rows.length) continue;
    }
    const games = (account?.completed_rounds ?? []).flatMap((session) => completedGames(session.game_type, [session]));
    return { progress: serializeProgress(progress), games };
  }
  throw new LearningError(409, "学習記録が更新されました。もう一度お試しください。");
}

export function createAccount(sql, userId) {
  return sql`
    INSERT INTO chaigo_learning_accounts (line_user_id) VALUES (${userId})
    ON CONFLICT DO NOTHING
  `;
}

async function updateRound(sql, userId, body) {
  const { operation, game, session_id } = body;
  if (operation === "start") await createAccount(sql, userId);
  for (let attempt = 0; attempt < 8; attempt++) {
    const [account] = await sql`
      SELECT revision, activities,
        (SELECT data FROM chaigo_learning_sessions
          WHERE line_user_id = ${userId} AND game_type = ${game} AND session_id = ${session_id}) AS round,
        (SELECT count(*)::integer FROM chaigo_learning_sessions
          WHERE line_user_id = ${userId} AND game_type = ${game} AND completed) AS play_count
      FROM chaigo_learning_accounts WHERE line_user_id = ${userId}
    `;
    let round = account?.round;
    let activities = account?.activities;
    let result;
    const now = Date.now();
    if (operation === "start") {
      if (round) return { session: round, play_count: round.play_count };
      round = newRound(body, account.play_count, now);
      result = { session: round, play_count: round.play_count };
    } else if (!round) {
      throw new LearningError(404, "このアカウントのゲーム記録が見つかりませんでした。");
    } else if (operation === "answer") {
      const order = body.question_order;
      requireInput(Number.isInteger(order) && order >= 1 && order <= round.total_questions
        && round.question_ids[order - 1] === body.question_id);
      const existing = round.answers[order - 1];
      if (existing) return { answer: existing, duplicate: true };
      requireInput(round.status === "started" && order === round.answers.length + 1);
      const answer = gradeAnswer(body, round, now);
      round.answers.push(answer);
      result = { answer, duplicate: false };
    } else {
      const completed = round.status === "completed";
      if (!completed) {
        finishRound(round, now);
        round.play_count = account.play_count + 1;
      }
      const progress = calculateProgress(activities, completed ? [] : completedGames(game, [round]), undefined, false, now);
      result = { summary: round, reward: formatStageReward(game, round, progress) };
      if (completed) return result;
      activities = [...progress.activities.values()];
    }

    // A round and its points commit together. A concurrent writer must reload both.
    const rows = await sql`
      WITH updated AS (
        UPDATE chaigo_learning_accounts
        SET revision = revision + 1, activities = ${JSON.stringify(activities)}::jsonb
        WHERE line_user_id = ${userId} AND revision = ${account.revision}
        RETURNING line_user_id
      )
      INSERT INTO chaigo_learning_sessions (line_user_id, game_type, session_id, completed, data)
      SELECT line_user_id, ${game}, ${session_id}::uuid, ${round.status === "completed"}, ${JSON.stringify(round)}::jsonb
      FROM updated
      ON CONFLICT (line_user_id, game_type, session_id) DO UPDATE
        SET completed = EXCLUDED.completed, data = EXCLUDED.data
      RETURNING session_id
    `;
    if (rows.length) return result;
  }
  throw new LearningError(409, "学習記録が更新されました。もう一度お試しください。");
}

// Only answer inputs and dates cross the guest/account boundary. The server
// supplies the question data and grades the answers just as it does during play.
function readGuestRecords(body, now) {
  const sessions = new Map();
  for (const item of body.sessions) {
    const game = item?.game_type;
    requireInput(questionBanks.has(game) && typeof item.session_id === "string" && uuidPattern.test(item.session_id)
      && Array.isArray(item.answers) && ["started", "completed"].includes(item.status));
    const start = Date.parse(item.started_at);
    const end = item.status === "completed" ? Date.parse(item.completed_at) : now;
    requireInput(start > 0 && start <= end && end <= now);
    const session_id = item.session_id.toLowerCase();
    const round = newRound({ ...item, game, session_id }, 0, start, { fromGuestHistory: true });
    requireInput(item.answers.length <= round.total_questions);
    for (const answer of item.answers) {
      const index = round.answers.length;
      const at = Date.parse(answer?.answered_at);
      requireInput(answer?.question_id === round.question_ids[index] && answer.question_order === index + 1
        && at >= start && at <= end);
      round.answers.push(gradeAnswer({ ...answer, game }, round, at));
    }
    if (item.status === "completed") finishRound(round, end);
    sessions.set(game + ":" + session_id, round);
  }

  const daily = body.daily.map((item) => {
    const question = questionBanks.get(item?.kind)?.get(item?.questionId);
    requireInput(question?.level === 1 && Number.isSafeInteger(item.timestamp)
      && item.timestamp > 0 && item.timestamp <= now && dayKey(item.timestamp) === item.day
      && (Number.isInteger(item.response) || validText(item.response, 300)));
    const { day, kind, response, timestamp, checkinAt } = item;
    const task = { id: "daily:" + day, type: "daily", day, kind, question, timestamp, response, points: 0 };
    requireInput(gradeDailyAnswer(task, response, banks) === true);
    task.correct = true;
    if (kind === "grammar") task.cards = grammar.shuffledWords(question);
    if (checkinAt != null) requireInput(Number.isSafeInteger(checkinAt) && checkinAt >= timestamp
      && checkinAt <= now && dayKey(checkinAt) === day);
    return { task, checkinAt };
  });
  const rewards = body.rewards.map((item) => {
    requireInput(rewardIds.has(item?.rewardId) && Number.isSafeInteger(item.timestamp)
      && item.timestamp > 0 && item.timestamp <= now);
    return { rewardId: item.rewardId, timestamp: item.timestamp, equipped: item.equipped === true };
  });
  return { sessions: [...sessions.values()], daily, rewards };
}

async function importGuest(sql, userId, body) {
  const sourceId = body.sourceId.toLowerCase();
  const now = Date.now();
  const guest = readGuestRecords(body, now);
  await createAccount(sql, userId);
  for (let attempt = 0; attempt < 8; attempt++) {
    const [account] = await sql`
      SELECT revision, activities, guest_import_id, (
        SELECT jsonb_agg(jsonb_build_array(game_type, session_id, completed))
        FROM chaigo_learning_sessions WHERE line_user_id = ${userId}
      ) AS existing FROM chaigo_learning_accounts WHERE line_user_id = ${userId}
    `;
    if (account.guest_import_id === sourceId) return { imported: true };
    if (account.guest_import_id) throw new LearningError(409, "学習記録はすでに引き継ぎ済みです。");
    const merged = mergeGuestProgress(account, guest, now);
    requireInput(merged);
    // The account revision, source claim, points and history commit together.
    try {
      const rows = await sql`
        WITH updated AS (
          UPDATE chaigo_learning_accounts SET revision = revision + 1,
            guest_import_id = ${sourceId}::uuid, activities = ${JSON.stringify(merged.activities)}::jsonb
          WHERE line_user_id = ${userId} AND revision = ${account.revision} AND guest_import_id IS NULL
          RETURNING line_user_id
        ), inserted AS (
          INSERT INTO chaigo_learning_sessions (line_user_id, game_type, session_id, completed, data)
          SELECT line_user_id, item->>'game_type', (item->>'session_id')::uuid, item->>'status' = 'completed', item
          FROM updated CROSS JOIN jsonb_array_elements(${JSON.stringify(merged.sessions)}::jsonb) AS item
        )
        SELECT line_user_id FROM updated
      `;
      if (rows.length) return { imported: true };
    } catch (error) {
      if (error.code === "23505") throw new LearningError(409, "学習記録はすでに引き継ぎ済みです。");
      throw error;
    }
  }
  throw new LearningError(409, "学習記録が更新されました。もう一度お試しください。");
}

export async function runLearningOperation(sql, userId, body) {
  validateOperation(body);
  if (body.operation === "guestImportStatus") {
    const [account] = await sql`
      SELECT guest_import_id IS NOT NULL AS imported FROM chaigo_learning_accounts WHERE line_user_id = ${userId}
    `;
    return { imported: Boolean(account?.imported) };
  }
  if (body.operation === "importGuest") return importGuest(sql, userId, body);
  if (body.operation === "weekly") return weeklyBoard(sql, userId, body.partnerId);
  if (body.operation === "race") return raceRoom(sql, userId, body.action);
  if (body.operation === "lineStatus") {
    const [account] = await sql`
      SELECT line_game->>'lastCompleted' AS latest FROM chaigo_learning_accounts WHERE line_user_id = ${userId}
    `;
    return { latest: account?.latest ?? null };
  }
  if (body.operation === "history") return { sessions: await readHistory(sql, userId) };
  if (body.operation === "progress") return readProgress(sql, userId, body);
  return updateRound(sql, userId, body);
}

export async function publicWeeklyBoard(res) {
  try {
    return res.status(200).json(await weeklyBoard(await getDatabase()));
  } catch {
    return res.status(503).json({ message: "ランキングを読み込めませんでした。" });
  }
}

export async function learning(req, res) {
  if (!allowMethod(req, res, "POST")) return;
  try {
    const value = readCookie(req, SESSION_COOKIE);
    const userId = value && openCookie(SESSION_COOKIE, value, sessionKey())?.user?.userId;
    if (typeof userId !== "string" || !userId) {
      return res.status(401).json({ message: "ログインの有効期限が切れました。もう一度ログインしてください。" });
    }
    const site = callbackUrl();
    if (req.headers.host !== site.host || req.headers.origin !== site.origin) {
      return res.status(403).json({ message: "この操作は許可されていません。" });
    }
    if (req.headers["x-chaigo-account"] !== userId) {
      return res.status(409).json({ message: "ログイン中のアカウントが変わりました。ページを再読み込みしてください。" });
    }
    const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body;
    validateOperation(body);
    return res.status(200).json(await runLearningOperation(await getDatabase(), userId, body));
  } catch (error) {
    if (error instanceof LearningError || error instanceof RaceError) {
      return res.status(error.status).json({ message: error.message });
    }
    if (error instanceof SyntaxError) return res.status(400).json({ message: invalid });
    return res.status(503).json({ message: "学習記録に接続できませんでした。時間をおいてもう一度お試しください。" });
  }
}
