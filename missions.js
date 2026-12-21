(() => {
"use strict";
const ui = window.ChaiGoI18n;

const {
  BADGES, loadProgress, gameSources, progressChannel,
  TIME_ZONE, TASKS, REWARDS, STAGE_POINTS, DAILY_GAME_LIMIT, STREAK_BONUSES, WEEKLY_PRIZES, shiftDay, checkinStreaks,
} = window.ChaiGoMissionProgress;

const element = (id) => document.getElementById(id);
const checkIn = element("check-in");
const dailyQuestion = element("daily-question");
const dailyLabels = { pinyin: "ピンイン", tone: "声調", grammar: "文法" };
const grammarPanel = element("daily-grammar");
const grammarBoard = window.ChaiGoGrammarBoard;
const pinyinForm = element("daily-pinyin");
const pinyinInput = element("daily-input");
const tones = element("daily-tones");
const audio = element("daily-audio");
const audioError = element("daily-audio-error");
const rewardsList = element("mission-rewards");
const exchangeDialog = element("exchange-dialog");
const ticketNote = ui.source(element("exchange-note"));
const browserStorageNote = ui.source(element("storage-note"));
const badgeStatus = element("badge-status");
const historyList = element("mission-history");
const historyMore = element("history-more");
const status = element("mission-status");
const errorMessage = element("mission-error");
const number = new Intl.NumberFormat("ja-JP");
const todayFormat = (value) => ui.date(value, { timeZone: TIME_ZONE, dateStyle: "full" });
const historyFormat = (value) => ui.date(value, { timeZone: TIME_ZONE, dateStyle: "medium", timeStyle: "short" });
const weekdayFormat = (value) => ui.date(value, { timeZone: TIME_ZONE, weekday: "short" });
const pageSize = 8;
let historyLimit = pageSize;
let activities = [];
let progress;
let progressCloud;
let sessionVersion = 0;
let pendingAction = false;
let queuedUpdate = Promise.resolve();
let rolloverTimer;
let exchange;

function node(tag, className, text) {
  const item = document.createElement(tag);
  if (className) item.className = className;
  if (text !== undefined) ui.text(item, text);
  return item;
}

function pointRow(group, title, points) {
  const row = node("tr");
  const category = node("th");
  category.scope = "row";
  category.append(node("span", "mission-chip", group === rewardsList ? "報酬交換" : "ポイント付与"));
  const detail = node("td", "", title);
  const amount = node("td", "point-amount");
  amount.append(node("span", "", `${points} pt`));
  row.append(category, detail, amount);
  group.append(row);
  return { detail, amount };
}

pointRow(element("point-rules"), "学習ゲームの1ステージで全3問正解（ゲーム・レベルごとに1日1回）", STAGE_POINTS);
for (const [days, points] of STREAK_BONUSES) {
  pointRow(element("point-rules"), () => ui.t("{0}日間連続チェックイン", days), points);
}
WEEKLY_PRIZES.forEach((points, index) => {
  pointRow(element("point-rules"), () => ui.t("週間レース 総合{0}位", index + 1), points);
});
ui.text(element("game-limit-note"), "全ゲーム合計で1日{0} ptまで。上限に達してもプレイできます。毎日0時（日本時間）にリセットされます。", DAILY_GAME_LIMIT);

function confirmExchange(reward, isBadge = false) {
  exchange = { type: "redeem", id: reward.id, count: progress.tickets.get(reward.id) ?? 0 };
  element("exchange-status").textContent = "";
  badgeStatus.textContent = "";
  ui.text(element("exchange-detail"), reward.title);
  ui.text(element("exchange-note"), isBadge
    ? "マイバッジに追加されます。交換後はいつでも無料で付け替えられます。"
    : progressCloud
      ? "LINEアカウントに交換券を1枚保存します。チャットの時間延長やレッスンの予約は自動では行われません。"
      : ticketNote);
  ui.text(element("exchange-confirm"), "{0} ptで交換", reward.cost);
  exchangeDialog.returnValue = "";
  exchangeDialog.showModal();
}

const renderBadges = window.ChaiGoBadgeGallery.createGallery(
  (id) => refreshProgress({ type: "equip", id }),
  (badge) => confirmExchange(badge, true),
);

const rewardControls = REWARDS.map((reward) => {
  const { detail, amount } = pointRow(rewardsList, reward.title, reward.cost);
  const quantity = node("small", "ticket-count");
  detail.append(quantity);
  const button = node("button", "btn mission-action", "交換する");
  button.type = "button";
  button.disabled = true;
  button.addEventListener("click", () => confirmExchange(reward));
  amount.append(button);
  return { reward, quantity, button };
});

exchangeDialog.addEventListener("close", () => {
  if (exchangeDialog.returnValue === "redeem") refreshProgress(exchange);
  exchange = undefined;
});

function toneLabel(option) {
  return option.tones ? option.tones.join("–") : () => ui.t("第{0}声 {1}", option.value, option.arrow);
}

function retryHint({ kind, question, response }) {
  if (kind === "grammar") return () => ui.t("おしい！ 並べ替えてもう一度挑戦しよう。") + "\n" + ui.t(question.hint);
  if (kind === "tone") return "音声をもう一度聞いて、別の声調を選んでみよう。";
  if (/^[1-4]$/.test(response)) return () => ui.t("「{0}」は声調を表す数字です。前にピンインのつづりを入れよう（例：ni3）。", response);
  if (window.ChaiGoPinyinGameData.checkPinyin(question, response).hasCorrectBase) {
    return "つづりは合っています。声調をもう一度確認しよう。";
  }
  return "音声を聞いて、ピンインをもう一度入力してみよう。";
}

function renderDailyQuestion(daily) {
  const { day, kind, question, response, correct } = daily;
  const isPinyin = kind === "pinyin";
  const isGrammar = kind === "grammar";
  const newDay = dailyQuestion.dataset.day !== day;
  if (newDay) {
    dailyQuestion.dataset.day = day;
    audioError.hidden = true;
    grammarPanel.hidden = !isGrammar;
    element("daily-listening").hidden = isGrammar;
    if (isGrammar) {
      audio.pause();
      audio.removeAttribute("src");
      ui.text(element("daily-sentence"), question.prompt);
    } else {
      audio.src = isPinyin ? question.audio : question.audioUrl;
      ui.text(element("daily-prompt"), isPinyin
        ? "声調つきのピンインを入力しよう。"
        : "音声を聞いて、声調を選ぼう。");
      element("daily-character").textContent = isPinyin ? question.char : "";
      pinyinInput.value = isPinyin && !correct ? response ?? "" : "";
    }
    tones.hidden = kind !== "tone";
    tones.replaceChildren();
    if (kind === "tone") {
      for (const option of window.ChaiGoToneGameData.ANSWER_OPTIONS_BY_LEVEL[question.level]) {
        const variant = ["one", "two", "three", "four"][option.value - 1];
        const button = node("button", `answer-button answer-button--${variant}`);
        const digit = node("span", "answer-button__digit", option.value);
        digit.setAttribute("aria-hidden", "true");
        const label = node("span");
        label.append(node("strong", "", toneLabel(option)));
        if (option.hint) label.append(node("small", "", option.hint));
        button.append(digit, label);
        button.type = "button";
        button.value = option.value;
        button.addEventListener("click", () => refreshProgress({ type: "daily", day, response: option.value }));
        tones.append(button);
      }
    }
    ui.text(element("daily-level"), () => `LV${question.level} · ${ui.t(dailyLabels[kind])}`);
    element("daily-level").hidden = false;
    dailyQuestion.hidden = false;
  }

  // Background refreshes should leave an unfinished arrangement in place.
  if (isGrammar && (newDay || grammarBoard.lastInput !== response)) {
    grammarBoard.load(daily.cards, question.punctuation, response, correct);
  }
  element("daily-prompt").hidden = Boolean(correct);
  pinyinForm.hidden = !isPinyin || Boolean(correct);
  const result = element("daily-result");
  result.hidden = response === undefined;
  if (result.hidden) return;
  for (const button of tones.children) {
    button.classList.toggle("is-correct", correct && Number(button.value) === response);
    button.classList.toggle("is-wrong", !correct && Number(button.value) === response);
  }
  result.classList.toggle("is-correct", correct);
  result.classList.toggle("is-wrong", !correct);
  if (!correct) {
    ui.text(result, retryHint(daily));
    return;
  }
  if (question.word) element("daily-character").textContent = question.word;
  ui.text(result, progress.activities.has(`checkin:${day}`)
    ? "今日のミッションクリア！また明日ね♡"
    : "正解！「連続チェックイン」でスタンプを押そう♡");
}

function renderControls() {
  renderBadges(progress, pendingAction);
  const stamp = progress?.activities.get(`checkin:${progress.today}`);
  const correct = progress?.daily.correct;
  checkIn.disabled = pendingAction || !correct || Boolean(stamp);
  checkIn.classList.toggle("is-stamped", Boolean(stamp));
  ui.text(checkIn, stamp ? "チェックイン済み♡" : "今日のスタンプを押す");
  const stampStatus = element("stamp-status");
  if (stamp) {
    ui.text(stampStatus, stamp.streak && stamp.points ? "{0}日連続達成！ +{1} pt" : "", stamp.streak, stamp.points);
  } else if (correct) {
    ui.text(stampStatus, "正解！今日のスタンプを押せます♡");
  } else {
    ui.text(stampStatus, "今日のミッションに正解すると押せます。");
  }
  stampStatus.hidden = !stampStatus.textContent;
  grammarPanel.inert = !progress || pendingAction;
  for (const control of dailyQuestion.querySelectorAll("input, button[type=submit], #daily-tones button")) {
    control.disabled = !progress || pendingAction || Boolean(correct);
  }

  for (const { reward, quantity, button } of rewardControls) {
    const count = progress?.tickets.get(reward.id) ?? 0;
    ui.text(quantity, count ? "交換券 {0} 枚" : "", count);
    const affordable = progress?.balance >= reward.cost;
    const label = progress?.temporary ? "保存不可" : progress && !affordable ? "ポイント不足" : "交換する";
    button.disabled = !progress || pendingAction || !affordable || progress.temporary;
    ui.text(button, label);
    ui.attr(button, "aria-label", () => `${ui.t(reward.title)} ${ui.t(label)} (${reward.cost} pt)`);
  }
}

function renderStreak(today, checkins) {
  const checkinDays = new Set(checkins.map(({ day }) => day));
  const { current, longest } = checkinStreaks(checkinDays, today);
  const currentCount = element("current-streak");
  const longestCount = element("longest-streak");
  currentCount.textContent = number.format(current);
  longestCount.textContent = number.format(longest);
  ui.bind(currentCount.nextSibling, () => " " + ui.t(current === 1 ? "oneDayStreak" : "日連続"));
  ui.bind(longestCount.nextSibling, () => " " + ui.t(longest === 1 ? "oneDay" : "日"));

  const week = Array.from({ length: 14 }, (_, index) => {
    const day = shiftDay(today, index - 13);
    const date = new Date(`${day}T00:00:00+09:00`);
    const weekday = node("span", "", () => weekdayFormat(date));
    const checked = checkinDays.has(day);
    const stamp = node("time", checked ? "streak-day is-checked" : "streak-day", checked ? "済" : Number(day.slice(-2)));
    stamp.dateTime = day;
    ui.attr(stamp, "aria-label", () => `${todayFormat(date)} ${ui.t(checked ? "チェックイン済み" : "未チェックイン")}`);
    if (day === today) stamp.setAttribute("aria-current", "date");
    const item = node("li");
    item.append(weekday, stamp);
    return item;
  });
  element("streak-week").replaceChildren(...week);
}

function historyTitle(entry) {
  if (entry.type === "race-prize") return ui.t("週間レース 総合{0}位", entry.place);
  if (entry.type === "checkin") return entry.streak ? ui.t("チェックイン（{0}日連続）", entry.streak) : ui.t(TASKS.checkin.title);
  if (entry.type === "daily") return ui.t("1日1問（{0}）· {1}", ui.t(dailyLabels[entry.kind]), ui.t(entry.correct ? "正解" : "不正解"));
  if (entry.type === "reward") {
    const badge = BADGES.find(({ id }) => id === entry.rewardId);
    if (badge) return ui.t("{0}を交換", ui.t(badge.title));
    const reward = REWARDS.find(({ id }) => id === entry.rewardId);
    return reward ? ui.t("{0}の交換券を発行", ui.t(reward.title)) : ui.t("バッジ交換（旧ルール）");
  }
  const source = entry.source === "line" ? " · LINE" : "";
  return `${ui.t(TASKS[entry.type].title)} LV${entry.level} · ${entry.score} / ${entry.total} ${ui.t("点")}${source}`;
}

function renderHistory() {
  historyList.replaceChildren(...activities.slice(0, historyLimit).map((entry) => {
    const item = node("li");
    const copy = node("div");
    const time = node("time", "", () => historyFormat(entry.timestamp));
    time.dateTime = new Date(entry.timestamp).toISOString();
    copy.append(node("strong", "", () => historyTitle(entry)), time);
    item.append(copy);
    if (entry.points) {
      const legacy = entry.points > 0 && entry.type !== "race-prize" && !entry.streak && !entry.id.startsWith("stage:");
      if (legacy) copy.append(node("small", "mission-muted", "旧ルールで獲得"));
      item.append(node("span", "mission-chip", `${entry.points > 0 ? "+" : ""}${entry.points} pt`));
    }
    return item;
  }));
  element("history-empty").hidden = activities.length > 0;
  historyMore.hidden = activities.length <= historyLimit;
}

function renderProgress(games) {
  const { activities: ledger, today, earned, balance } = progress;
  element("daily-loading").hidden = !progress.temporary;
  element("storage-note").hidden = Boolean(progress.temporary);
  ui.text(element("storage-note"), progressCloud
    ? "学習履歴、ポイント、バッジはLINEアカウントに保存されます。"
    : browserStorageNote);
  if (progress.temporary) {
    ui.text(element("daily-loading"), "保存が許可されていないため、回答とポイントはページを再読み込みすると消えます。");
  }
  const date = element("mission-date");
  date.dateTime = today;
  ui.text(date, () => todayFormat(new Date(`${today}T00:00:00+09:00`)));
  element("point-balance").textContent = number.format(balance);
  element("rewards-balance").textContent = number.format(balance);
  element("shop-balance").textContent = number.format(balance);
  element("point-earned").textContent = number.format(earned);
  const gamePoints = progress.stageTotals.get(today) ?? 0;
  ui.text(element("game-points-today"), gamePoints >= DAILY_GAME_LIMIT
    ? "今日のゲーム上限達成（{1} pt）" : "今日のゲーム {0} / {1} pt", gamePoints, DAILY_GAME_LIMIT);

  if (dailyQuestion.dataset.day !== today) status.textContent = "";
  renderDailyQuestion(progress.daily);
  const entries = [...ledger.values()].filter((entry) => entry.type !== "daily" || entry.response !== undefined);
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
  const badge = BADGES.find(({ id }) => id === action.id);
  const reward = REWARDS.find(({ id }) => id === action.id);
  return {
    "new-day": "日付が変わりました。新しい問題に挑戦しましょう。",
    "locked": "今日のミッションに正解するとスタンプを押せます。",
    "already-checked-in": "今日はチェックイン済みです。",
    "redeemed": badge ? () => ui.t("{0}をマイバッジに追加しました。−{1} pt", ui.t(badge.title), badge.cost)
      : () => ui.t("{0}の交換券を1枚保存しました。−{1} pt", ui.t(reward.title), reward.cost),
    "already-redeemed": "この交換はすでに完了しています。",
    "insufficient": "交換に必要なポイントが足りません。",
  }[outcome] ?? "";
}

function refreshProgress(action) {
  const version = sessionVersion;
  const actionCloud = progressCloud;
  if (action) {
    if (!progress || pendingAction) return;
    pendingAction = true;
    ui.text(status, "保存しています…");
    renderControls();
  }

  queuedUpdate = queuedUpdate.then(async () => {
    try {
      if (version !== sessionVersion) return;
      const cloud = action ? actionCloud : await window.ChaiGoLearningSync?.current();
      if (action) await window.ChaiGoLearningSync?.assertAccount(cloud?.accountId ?? null);
      const result = await loadProgress(cloud, action);
      if (version !== sessionVersion) return;
      const { games, missingGames } = result;
      progress = result.progress;
      progressCloud = cloud;
      if (progress.changed) progressChannel?.postMessage(progress.outcome ?? "updated");
      renderProgress(games);
      errorMessage.hidden = missingGames.length === 0;
      ui.text(errorMessage, missingGames.length
        ? () => ui.t("{0}の学習記録を読み込めませんでした。", missingGames.map(({ type }) => ui.t(TASKS[type].title)).join(" / "))
        : "");
      if (action?.type === "equip") {
        status.textContent = "";
        window.ChaiGoBadgeGallery.equipFeedback(progress);
      } else if (action?.type === "redeem") {
        status.textContent = "";
        const message = BADGES.some((badge) => badge.id === action.id) ? badgeStatus : element("exchange-status");
        ui.text(message, actionMessage(action, progress.outcome));
      } else if (action) ui.text(status, actionMessage(action, progress.outcome));
      else if (!status.dataset.ready) status.textContent = "";
      status.dataset.ready = "true";
    } catch {
      if (version !== sessionVersion) return;
      progress = undefined;
      status.textContent = "";
      ui.text(element("daily-loading"), "問題を読み込めませんでした。ページを再読み込みしてください。");
      ui.text(errorMessage, "ミッションの学習データを読み込み・保存できませんでした。ページを再読み込みしてください。");
      errorMessage.hidden = false;
    } finally {
      if (action) pendingAction = false;
      renderControls();
      if (action?.type === "daily" && progress?.outcome === "answered" && !pinyinForm.hidden) {
        pinyinInput.focus({ preventScroll: true });
        pinyinInput.select();
      }
      if (action?.type === "daily" && progress?.outcome === "answered" && !grammarPanel.hidden && !progress.daily.correct) {
        grammarBoard.focusAnswer();
      }
    }
  });
}

window.addEventListener("chaigo:session-change", () => {
  sessionVersion++;
  progress = undefined;
  progressCloud = undefined;
  pendingAction = false;
  activities = [];
  renderControls();
  renderHistory();
  if (exchangeDialog.open) exchangeDialog.close("");
  delete dailyQuestion.dataset.day;
  dailyQuestion.hidden = true;
  element("daily-loading").hidden = false;
  ui.text(element("daily-loading"), "今日の問題を読み込んでいます…");
  for (const id of ["point-balance", "rewards-balance", "shop-balance", "point-earned", "current-streak",
    "longest-streak", "game-points-today", "mission-status", "badge-status", "exchange-status", "storage-note"]) {
    element(id).textContent = "";
  }
  element("streak-week").replaceChildren();
  refreshProgress();
});

element("daily-play").addEventListener("click", async () => {
  audioError.hidden = true;
  audio.currentTime = 0;
  try {
    await audio.play();
  } catch (error) {
    if (error.name !== "AbortError") audioError.hidden = false;
  }
});
pinyinForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const response = pinyinInput.value.trim();
  if (response) refreshProgress({ type: "daily", day: dailyQuestion.dataset.day, response });
});
element("submit-answer").addEventListener("click", () => {
  if (grammarPanel.hidden || grammarBoard.dragging) return;
  refreshProgress({ type: "daily", day: dailyQuestion.dataset.day, response: grammarBoard.sentence() });
});
checkIn.addEventListener("click", () => refreshProgress({ type: "checkin", day: progress.today }));
historyMore.addEventListener("click", () => {
  historyLimit += pageSize;
  renderHistory();
});
progressChannel?.addEventListener("message", () => refreshProgress());
window.ChaiGoLearningSync?.watchLine(() => refreshProgress());
window.addEventListener("storage", (event) => {
  if (!event.key || gameSources.some(({ storageKey }) => event.key === storageKey)) refreshProgress();
});
window.addEventListener("pageshow", (event) => { if (event.persisted) refreshProgress(); });
document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshProgress(); });

refreshProgress();
})();
