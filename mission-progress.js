// Classic scripts also load when missions.html is opened directly via file://.
(() => {
"use strict";

const TIME_ZONE = "Asia/Tokyo";
const STAGE_POINTS = 5;
const DAILY_GAME_LIMIT = 15;
const STREAK_BONUSES = new Map([[7, 10], [14, 30]]);

const TASKS = {
  checkin: { title: "チェックイン" },
  tone: { title: "声調ゲーム" },
  pinyin: { title: "ピンインゲーム" },
};

const REWARDS = [
  { id: "chat-5", title: "AI VTuberとの追加会話時間（5分間）", cost: 50 },
  { id: "lesson-15", title: "VTuber講師による無料マンツーマンレッスン（15分間）", cost: 500 },
];

function partnerBadge(partnerId, name, color) {
  return {
    // Existing チャイ語娘 purchases and equipped selections belong to 寶寶.
    id: partnerId === "baobao" ? "chaigo" : partnerId,
    partnerId,
    name,
    title: `${name}バッジ`,
    image: `./img/partner-${partnerId}.webp`,
    color,
    cost: 200,
  };
}

const BADGES = [
  { id: "panda", title: "パンダバッジ", icon: "🐼", color: "#49f2c2", cost: 25 },
  { id: "tea", title: "タピオカバッジ", icon: "🧋", color: "#ff8fe9", cost: 60 },
  { id: "lantern", title: "ランタンバッジ", icon: "🏮", color: "#bfdaff", cost: 100 },
  { id: "dumpling", title: "小籠包バッジ", icon: "🥟", color: "#ffd200", cost: 80 },
  { id: "scooter", title: "台湾スクーターバッジ", icon: "🛵", color: "#b7f4aa", cost: 150 },
  { id: "master", title: "チャイ語マスターバッジ", icon: "👑", color: "#c5b2ff", cost: 300 },
  partnerBadge("baobao", "寶寶", "#ffd200"),
  partnerBadge("huahua", "花花", "#a1efb3"),
  partnerBadge("xiaoyin", "小音", "#84f5ef"),
  partnerBadge("caomei", "草莓", "#ffcc9c"),
  partnerBadge("leijiang", "雷醬", "#c8baff"),
];

const badgeById = new Map(BADGES.map((badge) => [badge.id, badge]));

const gameSources = [
  { type: "tone", get service() { return window.ChaiGoMockLearningService; }, storageKey: "chaigo-tonegame-mock-learning-v1" },
  { type: "pinyin", get service() { return window.ChaiGoMockPinyinLearningService; }, storageKey: "chaigo-pinyingame-mock-learning-v1" },
];
let progressChannel;
try {
  if (typeof window !== "undefined" && typeof BroadcastChannel === "function") {
    progressChannel = new BroadcastChannel("chaigo-missions");
  }
} catch {
  // Browsers can restrict cross-tab communication for local files.
}

function completedGames(type, sessions) {
  return sessions
    .filter((session) => session.status === "completed" && session.completed_at && Number.isFinite(Date.parse(session.completed_at)))
    .map((session) => ({
      type,
      sessionKey: `${type}:${session.session_id}`,
      timestamp: Date.parse(session.completed_at),
      level: session.level,
      score: session.score,
      total: session.total_questions,
    }));
}

async function readGameHistory() {
  const results = await Promise.allSettled(gameSources.map(async ({ type, service }) => {
    return completedGames(type, await service.getSessionHistory());
  }));

  const games = results.flatMap((result) => result.status === "fulfilled" ? result.value : []);
  const missingGames = gameSources.filter((_, index) => results[index].status === "rejected");
  return { games: games.sort((left, right) => left.timestamp - right.timestamp), missingGames };
}

function isPerfectStage(score, total) {
  return total === 3 && score === 3;
}

// The same level in the two games counts as two distinct stages. Only game
// credits consume the daily allowance, even when points have since been spent.
function creditStages(records, games, now, add) {
  const totals = new Map();
  const paidStages = new Set();
  const paidSessions = new Set();
  const stageKey = (day, game) => `${day}:${game.type}:${game.level}`;
  function track(entry) {
    paidSessions.add(entry.sessionKey);
    paidStages.add(stageKey(entry.day, entry));
    totals.set(entry.day, (totals.get(entry.day) ?? 0) + entry.points);
  }

  // Keep previously issued credits, including those with older IDs.
  for (const entry of records) {
    if ((entry.type === "tone" || entry.type === "pinyin") && entry.points > 0) track(entry);
  }
  for (const game of games) {
    if (!isPerfectStage(game.score, game.total) || !game.sessionKey || paidSessions.has(game.sessionKey)) continue;
    if (!Number.isFinite(game.timestamp) || game.timestamp > now) continue;
    const day = dayKey(game.timestamp);
    if (paidStages.has(stageKey(day, game))) continue;
    if ((totals.get(day) ?? 0) + STAGE_POINTS > DAILY_GAME_LIMIT) continue;
    const credit = { ...game, id: `stage:${game.sessionKey}`, day, points: STAGE_POINTS };
    add(credit);
    track(credit);
  }
  return totals;
}

// Read the saved credit, since another tab can reconcile this round first.
function formatStageReward(type, session, progress) {
  if (!isPerfectStage(session.score, session.total_questions)) return "";
  const credit = progress.activities.get(`stage:${type}:${session.session_id}`);
  const total = progress.stageTotals.get(dayKey(Date.parse(session.completed_at))) ?? 0;
  const amount = credit ? `+${credit.points} pt` : "";
  if (total >= DAILY_GAME_LIMIT) {
    return `${amount ? amount + " · " : ""}1日の上限（${DAILY_GAME_LIMIT} pt）に達しました。引き続きプレイできます。`;
  }
  if (!credit) return "このステージのポイントは本日獲得済みです。";
  return `${amount}（本日 ${total} / ${DAILY_GAME_LIMIT} pt）`;
}

async function stageRewardMessage(type, session) {
  if (!isPerfectStage(session.score, session.total_questions)) return "";
  const unavailable = "ポイントはミッションでご確認ください。";
  try {
    const { games } = await readGameHistory();
    const sessionKey = `${type}:${session.session_id}`;
    const game = games.find((item) => item.sessionKey === sessionKey);
    if (!game) return unavailable;
    const progress = await updateProgress(games, undefined, { includeDaily: false });
    if (progress.temporary) return unavailable;
    if (progress.changed) progressChannel?.postMessage("updated");
    return formatStageReward(type, session, progress);
  } catch {
    // The game record was saved independently. Missions can retry the credit.
    return unavailable;
  }
}

const dayFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit",
});

function dayKey(date) {
  const { year, month, day } = Object.fromEntries(dayFormatter.formatToParts(date).map(({ type, value }) => [type, value]));
  return `${year}-${month}-${day}`;
}

function shiftDay(day, offset) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

function checkinStreaks(days, today) {
  const ordered = [...days].filter((day) => day <= today).sort();
  let longest = 0;
  let run = 0;
  let previous;
  for (const day of ordered) {
    run = previous === shiftDay(day, -1) ? run + 1 : 1;
    longest = Math.max(longest, run);
    previous = day;
  }
  return { longest, current: previous === today || previous === shiftDay(today, -1) ? run : 0 };
}

function drawDailyQuestion(yesterday, banks) {
  const kind = Math.random() < 0.5 ? "pinyin" : "tone";
  const bank = banks[kind];
  const previousAudio = yesterday?.question.audio ?? yesterday?.question.audioUrl;
  const pool = bank.QUESTIONS_BY_LEVEL[1]
    .filter((question) => kind !== yesterday?.kind || (question.audio ?? question.audioUrl) !== previousAudio);
  return { kind, question: pool[Math.floor(Math.random() * pool.length)] };
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    if (!window.indexedDB) throw new DOMException("IndexedDB unavailable", "NotSupportedError");
    const request = indexedDB.open("chaigo-missions", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("activities", { keyPath: "id" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function readEquippedBadge() {
  const cloud = await window.ChaiGoLearningSync?.current();
  if (cloud) {
    const { progress } = await cloud.progress(undefined, { includeDaily: false, includeHistory: false });
    return badgeById.get(progress.equipped);
  }
  const database = await openDatabase();
  try {
    const store = database.transaction("activities").objectStore("activities");
    const request = store.getAll(IDBKeyRange.bound("reward:", "reward:\uffff"));
    const rewards = await new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return badgeById.get(rewards.find((entry) => entry.equipped)?.rewardId);
  } finally {
    database.close();
  }
}

function applyProgress(records, games, action, save, includeDaily, banks = {
  tone: window.ChaiGoToneGameData, pinyin: window.ChaiGoPinyinGameData,
}, now = Date.now()) {
  const today = dayKey(now);
  const activities = new Map(records.map((entry) => [entry.id, entry]));
  const add = (entry) => {
    activities.set(entry.id, entry);
    save(entry);
  };

  const stageTotals = creditStages(records, games, now, add);

  // Reuse today's draw on every attempt. The first correct answer locks it across tabs.
  const dailyId = `daily:${today}`;
  let daily = activities.get(dailyId);
  if (includeDaily && (!daily || (daily.response === undefined && daily.question.level !== 1))) {
    const draw = drawDailyQuestion(activities.get(`daily:${shiftDay(today, -1)}`), banks);
    daily = { id: dailyId, type: "daily", day: today, ...draw, points: 0 };
    add(daily);
  }

  let outcome;
  if (action?.type === "daily") {
    if (action.day !== today) {
      outcome = "new-day";
    } else if (!daily.correct) {
      const { response } = action;
      const isPinyin = daily.kind === "pinyin";
      const valid = isPinyin
        ? typeof response === "string" && response.trim().length > 0
        : banks.tone.ANSWER_OPTIONS_BY_LEVEL[daily.question.level].some(({ value }) => value === response);
      if (!valid) throw new Error("Invalid daily answer");
      const correct = isPinyin
        ? banks.pinyin.checkPinyin(daily.question, response).isCorrect
        : daily.question.answer === response;
      Object.assign(daily, { response, correct, timestamp: now });
      save(daily);
      outcome = "answered";
    }
  }

  if (action?.type === "checkin") {
    const id = `checkin:${today}`;
    if (action.day !== today) {
      outcome = "new-day";
    } else if (activities.has(id)) {
      outcome = "already-checked-in";
    } else if (daily.correct !== true) {
      outcome = "locked";
    } else {
      let streak = 1;
      while (activities.has(`checkin:${shiftDay(today, -streak)}`)) streak++;
      const points = STREAK_BONUSES.get(streak) ?? 0;
      add({ id, type: "checkin", day: today, timestamp: now, streak, points });
      outcome = "checked-in";
    }
  }

  let earned = 0;
  let balance = 0;
  const tickets = new Map();
  const badges = new Map();
  for (const entry of activities.values()) {
    if (entry.points > 0) earned += entry.points;
    balance += entry.points;
    if (entry.type !== "reward") continue;
    if (badgeById.has(entry.rewardId)) badges.set(entry.rewardId, entry);
    else tickets.set(entry.rewardId, (tickets.get(entry.rewardId) ?? 0) + 1);
  }

  if (action?.type === "redeem") {
    const badge = badgeById.get(action.id);
    const reward = badge ?? REWARDS.find(({ id }) => id === action.id);
    if (!reward) throw new Error("Unknown reward");
    const count = tickets.get(reward.id) ?? 0;
    if (badge ? badges.has(badge.id) : count !== action.count) {
      outcome = "already-redeemed";
    } else if (balance < reward.cost) {
      outcome = "insufficient";
    } else {
      const id = badge ? `reward:${badge.id}` : `reward:${reward.id}:${count + 1}`;
      const receipt = { id, type: "reward", rewardId: reward.id, timestamp: now, points: -reward.cost };
      add(receipt);
      if (badge) badges.set(badge.id, receipt);
      else tickets.set(reward.id, count + 1);
      balance -= reward.cost;
      outcome = "redeemed";
    }
  }

  // Store the selection on the receipt. Switching badges cannot change the balance.
  let equipped = [...badges.values()].find((entry) => entry.equipped)?.rewardId;
  if (action?.type === "equip") {
    if (action.id !== null && !badges.has(action.id)) {
      outcome = "not-owned";
    } else if (action.id !== (equipped ?? null)) {
      for (const [id, receipt] of badges) {
        if (Boolean(receipt.equipped) === (id === action.id)) continue;
        receipt.equipped = id === action.id;
        save(receipt);
      }
      equipped = action.id ?? undefined;
      outcome = "equipped";
    }
  }
  const changed = activities.size > records.length || outcome === "answered" || outcome === "equipped";
  return { activities, daily, today, stageTotals, earned, balance, tickets, badges, equipped, outcome, changed };
}

// Some browsers deny IndexedDB for local files. Keep the question playable in that tab.
let temporaryActivities;

async function updateProgress(games, action, { includeDaily = true } = {}) {
  const apply = (records, save) => applyProgress(records, games, action, save, includeDaily);
  if (!temporaryActivities) {
    try {
      const database = await openDatabase();
      return await updateDatabase(database, apply);
    } catch (error) {
      if (action || !["SecurityError", "NotAllowedError", "InvalidStateError", "NotSupportedError"].includes(error.name)) throw error;
      temporaryActivities = new Map();
    }
  }
  const records = [...temporaryActivities.values()];
  const progress = apply(records, (entry) => temporaryActivities.set(entry.id, entry));
  return { ...progress, temporary: true, changed: false };
}

function updateDatabase(database, apply) {
  return new Promise((resolve, reject) => {
    // Serialize balance checks and inserts across tabs in the same transaction.
    const transaction = database.transaction("activities", "readwrite");
    const store = transaction.objectStore("activities");
    const request = store.getAll();
    let result;
    let failure;

    transaction.oncomplete = () => resolve(result);
    transaction.onabort = () => reject(failure ?? transaction.error);

    request.onsuccess = () => {
      try {
        result = apply(request.result, (entry) => store.put(entry));
      } catch (error) {
        failure = error;
        transaction.abort();
      }
    };
  }).finally(() => database.close());
}

async function loadProgress(cloud, action, options) {
  if (cloud) return cloud.progress(action, options);
  const { games, missingGames } = await readGameHistory();
  return { games, missingGames, progress: await updateProgress(games, action, options) };
}

if (typeof module === "object" && module.exports) {
  module.exports = { applyProgress, completedGames, formatStageReward, dayKey, BADGES, REWARDS };
} else window.ChaiGoMissionProgress = Object.freeze({
  BADGES, readEquippedBadge, readGameHistory, gameSources, progressChannel,
  TIME_ZONE, TASKS, REWARDS, STAGE_POINTS, DAILY_GAME_LIMIT, STREAK_BONUSES,
  stageRewardMessage, dayKey, shiftDay, checkinStreaks, updateProgress, loadProgress,
});
})();
