import { neon } from "@neondatabase/serverless";
import tone from "../../tonegame-data.js";
import pinyin from "../../pinyingame-data.js";
import grammar from "../../grammar-data.js";
import missions from "../../mission-progress.js";
import { callbackUrl } from "./_line.js";
import { isRaceAction, raceRoom, RaceError } from "./_race.js";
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
  if (operation === "history") return;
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

function newRound(body, playCount, now) {
  const { game, session_id, level, question_ids, total_questions } = body;
  const roundSize = game === "tone" ? tone.LEVELS.find(({ id }) => id === level)?.questionsPerRound : 3;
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

async function readHistory(sql, userId) {
  return sql`
    SELECT data FROM chaigo_learning_sessions WHERE line_user_id = ${userId}
    ORDER BY data->>'started_at' DESC, session_id
  `;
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
        requireInput(round.answers.length === round.total_questions);
        const correct = round.answers.filter(({ is_correct }) => is_correct).length;
        Object.assign(round, {
          status: "completed", completed_at: new Date(now).toISOString(), score: correct, correct_count: correct,
          wrong_count: round.total_questions - correct, accuracy: Math.round(correct * 100 / round.total_questions),
          play_count: account.play_count + 1,
        });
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

export async function runLearningOperation(sql, userId, body) {
  validateOperation(body);
  if (body.operation === "weekly") return weeklyBoard(sql, userId, body.partnerId);
  if (body.operation === "race") return raceRoom(sql, userId, body.action);
  if (body.operation === "history") {
    return { sessions: (await readHistory(sql, userId)).map(({ data }) => data) };
  }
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
