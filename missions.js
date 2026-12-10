import { TIME_ZONE, TASKS, REWARDS, dayKey, shiftDay, checkinStreaks, updateProgress } from "./mission-progress.js";

const element = (id) => document.getElementById(id);
const tasks = [...document.querySelectorAll("[data-task]")];
const checkIn = element("check-in");
const rewardsList = element("mission-rewards");
const historyList = element("mission-history");
const historyMore = element("history-more");
const status = element("mission-status");
const errorMessage = element("mission-error");
const number = new Intl.NumberFormat("ja-JP");
const todayFormat = new Intl.DateTimeFormat("ja-JP", { timeZone: TIME_ZONE, dateStyle: "full" });
const historyFormat = new Intl.DateTimeFormat("ja-JP", { timeZone: TIME_ZONE, dateStyle: "medium", timeStyle: "short" });
const weekdayFormat = new Intl.DateTimeFormat("ja-JP", { timeZone: TIME_ZONE, weekday: "short" });
const gameSources = [
  { type: "tone", service: window.ChaiGoMockLearningService, storageKey: "chaigo-tonegame-mock-learning-v1" },
  { type: "pinyin", service: window.ChaiGoMockPinyinLearningService, storageKey: "chaigo-pinyingame-mock-learning-v1" },
];
const progressChannel = typeof BroadcastChannel === "function" ? new BroadcastChannel("chaigo-missions") : null;
const pageSize = 8;
let historyLimit = pageSize;
let activities = [];
let progress;
let pendingAction = false;
let queuedUpdate = Promise.resolve();
let rolloverTimer;

function node(tag, className, text) {
  const item = document.createElement(tag);
  if (className) item.className = className;
  if (text !== undefined) item.textContent = text;
  return item;
}

const rewardControls = REWARDS.map((reward) => {
  const card = node("li", "reward-card");
  const icon = node("span", `mission-icon mission-icon--${reward.color}`, reward.icon);
  icon.setAttribute("aria-hidden", "true");
  const button = node("button", "btn mission-action", "交換する");
  button.type = "button";
  button.disabled = true;
  button.addEventListener("click", () => refreshProgress({ type: "redeem", id: reward.id }));
  card.append(icon, node("h3", "", reward.title), node("span", "mission-chip", `${reward.cost} pt`), button);
  rewardsList.append(card);
  return { reward, card, button };
});

for (const task of tasks) {
  task.querySelector("[data-task-points]").textContent = `+${TASKS[task.dataset.task].points} pt`;
}

async function readGameHistory() {
  const results = await Promise.allSettled(gameSources.map(async ({ type, service }) => {
    const sessions = await service.getSessionHistory();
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
  }));

  const games = results.flatMap((result) => result.status === "fulfilled" ? result.value : []);
  const missingGames = gameSources.filter((_, index) => results[index].status === "rejected");
  return { games: games.sort((left, right) => left.timestamp - right.timestamp), missingGames };
}

function renderControls() {
  const checkedIn = progress?.activities.has(`checkin:${progress.today}`);
  checkIn.disabled = !progress || pendingAction || checkedIn;
  checkIn.textContent = checkedIn ? "✓ チェックイン済み" : "チェックイン";

  for (const { reward, card, button } of rewardControls) {
    const redeemed = progress?.activities.has(`reward:${reward.id}`);
    const affordable = progress?.balance >= reward.cost;
    const label = redeemed ? "✓ 交換済み" : progress && !affordable ? "ポイント不足" : "交換する";
    card.classList.toggle("is-redeemed", Boolean(redeemed));
    button.disabled = !progress || pendingAction || redeemed || !affordable;
    button.textContent = label;
    button.setAttribute("aria-label", `${reward.title} ${label}（${reward.cost} pt）`);
  }
}

function renderStreak(today, checkins) {
  const checkinDays = new Set(checkins.map(({ day }) => day));
  const { current, longest } = checkinStreaks(checkinDays, today);
  element("current-streak").textContent = number.format(current);
  element("longest-streak").textContent = number.format(longest);

  const week = Array.from({ length: 7 }, (_, index) => {
    const day = shiftDay(today, index - 6);
    const date = new Date(`${day}T00:00:00+09:00`);
    const weekday = node("span", "", weekdayFormat.format(date));
    const checked = checkinDays.has(day);
    const stamp = node("time", checked ? "streak-day is-checked" : "streak-day", checked ? "✓" : Number(day.slice(-2)));
    stamp.dateTime = day;
    stamp.setAttribute("aria-label", `${todayFormat.format(date)} ${checked ? "チェックイン済み" : "未チェックイン"}`);
    if (day === today) stamp.setAttribute("aria-current", "date");
    const item = node("li");
    item.append(weekday, stamp);
    return item;
  });
  element("streak-week").replaceChildren(...week);
}

function historyTitle(entry) {
  if (entry.type === "checkin") return TASKS.checkin.title;
  if (entry.type === "reward") return `${REWARDS.find(({ id }) => id === entry.rewardId).title}を交換`;
  return `${TASKS[entry.type].title} LV${entry.level} · ${entry.score} / ${entry.total} 点`;
}

function renderHistory() {
  historyList.replaceChildren(...activities.slice(0, historyLimit).map((entry) => {
    const item = node("li");
    const copy = node("div");
    const time = node("time", "", historyFormat.format(entry.timestamp));
    time.dateTime = new Date(entry.timestamp).toISOString();
    copy.append(node("strong", "", historyTitle(entry)), time);
    item.append(copy);
    if (entry.points) item.append(node("span", "mission-chip", `${entry.points > 0 ? "+" : ""}${entry.points} pt`));
    return item;
  }));
  element("history-empty").hidden = activities.length > 0;
  historyMore.hidden = activities.length <= historyLimit;
}

function renderProgress(games) {
  const { activities: ledger, today, earned, balance } = progress;
  const date = element("mission-date");
  date.dateTime = today;
  date.textContent = todayFormat.format(new Date(`${today}T00:00:00+09:00`));
  element("point-balance").textContent = number.format(balance);
  element("point-earned").textContent = number.format(earned);

  let completed = 0;
  for (const task of tasks) {
    const done = ledger.has(`${task.dataset.task}:${today}`);
    if (done) completed += 1;
    task.classList.toggle("is-done", done);
    const link = task.querySelector("a");
    if (link) {
      link.hidden = done;
      task.querySelector("[data-task-done]").hidden = !done;
    }
  }
  element("daily-count").textContent = `${completed} / ${tasks.length} 完了`;
  element("daily-progress").value = completed;

  const entries = [...ledger.values()];
  renderStreak(today, entries.filter(({ type }) => type === "checkin"));
  const credited = new Set(entries.map(({ sessionKey }) => sessionKey));
  activities = [...entries, ...games.filter(({ sessionKey }) => !credited.has(sessionKey))]
    .sort((left, right) => right.timestamp - left.timestamp);
  renderHistory();

  clearTimeout(rolloverTimer);
  const nextDay = new Date(`${shiftDay(today, 1)}T00:00:00+09:00`);
  rolloverTimer = setTimeout(() => refreshProgress(), Math.max(0, nextDay - Date.now()));
}

function actionMessage(action, outcome) {
  const reward = REWARDS.find(({ id }) => id === action.id);
  return {
    "checked-in": `チェックインしました。+${TASKS.checkin.points} pt`,
    "already-checked-in": "今日はチェックイン済みです。",
    "redeemed": `${reward?.title}を獲得しました。−${reward?.cost} pt`,
    "already-redeemed": "このバッジは交換済みです。",
    "insufficient": "交換に必要なポイントが足りません。",
  }[outcome];
}

function refreshProgress(action) {
  if (action) {
    if (!progress || pendingAction) return;
    pendingAction = true;
    status.textContent = "保存しています…";
    renderControls();
  }

  queuedUpdate = queuedUpdate.then(async () => {
    try {
      const { games, missingGames } = await readGameHistory();
      progress = await updateProgress(games, action);
      if (progress.changed) progressChannel?.postMessage("updated");
      renderProgress(games);
      errorMessage.hidden = missingGames.length === 0;
      errorMessage.textContent = missingGames.length
        ? `${missingGames.map(({ type }) => TASKS[type].title).join("・")}の学習記録を読み込めませんでした。`
        : "";
      if (action) status.textContent = actionMessage(action, progress.outcome);
      else if (!status.dataset.ready) status.textContent = "";
      status.dataset.ready = "true";
    } catch {
      progress = undefined;
      status.textContent = "";
      errorMessage.textContent = "ミッションの学習データを読み込み・保存できませんでした。ページを再読み込みしてください。";
      errorMessage.hidden = false;
    } finally {
      if (action) pendingAction = false;
      renderControls();
    }
  });
}

checkIn.addEventListener("click", () => refreshProgress({ type: "checkin" }));
historyMore.addEventListener("click", () => {
  historyLimit += pageSize;
  renderHistory();
});
progressChannel?.addEventListener("message", () => refreshProgress());
window.addEventListener("storage", (event) => {
  if (!event.key || gameSources.some(({ storageKey }) => event.key === storageKey)) refreshProgress();
});
window.addEventListener("pageshow", (event) => { if (event.persisted) refreshProgress(); });
document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshProgress(); });

const menuToggle = element("menuToggle");
const primaryNav = element("primaryNav");
function setMenu(open) {
  menuToggle.setAttribute("aria-expanded", String(open));
  menuToggle.setAttribute("aria-label", open ? "メニューを閉じる" : "メニューを開く");
  primaryNav.classList.toggle("is-open", open);
}
menuToggle.addEventListener("click", () => setMenu(menuToggle.getAttribute("aria-expanded") === "false"));
primaryNav.querySelectorAll("a").forEach((link) => link.addEventListener("click", () => setMenu(false)));
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && menuToggle.getAttribute("aria-expanded") === "true") {
    setMenu(false);
    menuToggle.focus();
  }
});

refreshProgress();
