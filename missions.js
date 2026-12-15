(() => {
"use strict";

const {
  BADGES, readGameHistory, gameSources, progressChannel,
  TIME_ZONE, TASKS, REWARDS, STAGE_POINTS, STREAK_BONUSES, shiftDay, checkinStreaks, updateProgress,
} = window.ChaiGoMissionProgress;

const element = (id) => document.getElementById(id);
const checkIn = element("check-in");
const dailyQuestion = element("daily-question");
const pinyinForm = element("daily-pinyin");
const pinyinInput = element("daily-input");
const tones = element("daily-tones");
const audio = element("daily-audio");
const audioError = element("daily-audio-error");
const rewardsList = element("mission-rewards");
const exchangeDialog = element("exchange-dialog");
const ticketNote = element("exchange-note").textContent;
const badgeStatus = element("badge-status");
const historyList = element("mission-history");
const historyMore = element("history-more");
const status = element("mission-status");
const errorMessage = element("mission-error");
const number = new Intl.NumberFormat("ja-JP");
const todayFormat = new Intl.DateTimeFormat("ja-JP", { timeZone: TIME_ZONE, dateStyle: "full" });
const historyFormat = new Intl.DateTimeFormat("ja-JP", { timeZone: TIME_ZONE, dateStyle: "medium", timeStyle: "short" });
const weekdayFormat = new Intl.DateTimeFormat("ja-JP", { timeZone: TIME_ZONE, weekday: "short" });
const pageSize = 8;
let historyLimit = pageSize;
let activities = [];
let progress;
let pendingAction = false;
let queuedUpdate = Promise.resolve();
let rolloverTimer;
let exchange;

function node(tag, className, text) {
  const item = document.createElement(tag);
  if (className) item.className = className;
  if (text !== undefined) item.textContent = text;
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

pointRow(element("point-rules"), "学習ゲーム1ステージ（全3問正解）", STAGE_POINTS);
for (const [days, points] of STREAK_BONUSES) {
  pointRow(element("point-rules"), `${days}日間連続チェックイン`, points);
}

function confirmExchange(reward, isBadge = false) {
  exchange = { type: "redeem", id: reward.id, count: progress.tickets.get(reward.id) ?? 0 };
  element("exchange-status").textContent = "";
  badgeStatus.textContent = "";
  element("exchange-detail").textContent = reward.title;
  element("exchange-note").textContent = isBadge
    ? "マイバッジに追加されます。交換後はいつでも無料で付け替えられます。"
    : ticketNote;
  element("exchange-confirm").textContent = `${reward.cost} ptで交換`;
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
  return option.tones ? option.tones.join("–") : `第${option.value}声 ${option.arrow}`;
}

function retryHint({ kind, question, response }) {
  if (kind === "tone") return "音声をもう一度聞いて、別の声調を選んでみよう。";
  if (/^[1-4]$/.test(response)) return `「${response}」は声調を表す数字です。前にピンインのつづりを入れよう（例：ni3）。`;
  if (window.ChaiGoPinyinGameData.checkPinyin(question, response).hasCorrectBase) {
    return "つづりは合っています。声調をもう一度確認しよう。";
  }
  return "音声を聞いて、ピンインをもう一度入力してみよう。";
}

function renderDailyQuestion(daily) {
  const { day, kind, question, response, correct } = daily;
  const isPinyin = kind === "pinyin";
  const options = isPinyin ? [] : window.ChaiGoToneGameData.ANSWER_OPTIONS_BY_LEVEL[question.level];
  if (dailyQuestion.dataset.day !== day) {
    dailyQuestion.dataset.day = day;
    audioError.hidden = true;
    audio.src = isPinyin ? question.audio : question.audioUrl;
    element("daily-prompt").textContent = isPinyin
      ? "声調つきのピンインを入力しよう。"
      : "音声を聞いて、声調を選ぼう。";
    element("daily-character").textContent = isPinyin ? question.char : "";
    pinyinInput.value = isPinyin && !correct ? response ?? "" : "";
    tones.hidden = isPinyin;
    tones.replaceChildren();
    if (!isPinyin) {
      for (const option of options) {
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
    element("daily-level").textContent = `LV${question.level} · ${isPinyin ? "ピンイン" : "声調"}`;
    element("daily-level").hidden = false;
    dailyQuestion.hidden = false;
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
    result.textContent = retryHint(daily);
    return;
  }
  if (question.word) element("daily-character").textContent = question.word;
  const answer = isPinyin
    ? window.ChaiGoPinyinGameData.formattedPinyin(question)
    : toneLabel(options.find(({ value }) => value === question.answer));
  result.textContent = `正解！ 答えは「${answer}」です。`;
  if (!progress.activities.has(`checkin:${day}`)) {
    result.textContent += "「連続チェックイン」でスタンプを押そう。";
  }
}

function renderControls() {
  renderBadges(progress, pendingAction);
  const stamp = progress?.activities.get(`checkin:${progress.today}`);
  const correct = progress?.daily.correct;
  checkIn.disabled = pendingAction || !correct || Boolean(stamp);
  checkIn.classList.toggle("is-stamped", Boolean(stamp));
  checkIn.textContent = stamp ? "✓ チェックイン済み" : "今日のスタンプを押す";
  const stampStatus = element("stamp-status");
  if (stamp) {
    stampStatus.textContent = stamp.streak && stamp.points
      ? `${stamp.streak}日連続達成！ +${stamp.points} pt` : "今日のスタンプを押しました。";
  } else if (correct) {
    stampStatus.textContent = "正解！ 今日のスタンプを押せます。";
  } else {
    stampStatus.textContent = "今日のミッションに正解すると押せます。";
  }
  for (const control of dailyQuestion.querySelectorAll("input, button[type=submit], #daily-tones button")) {
    control.disabled = !progress || pendingAction || Boolean(correct);
  }

  for (const { reward, quantity, button } of rewardControls) {
    const count = progress?.tickets.get(reward.id) ?? 0;
    quantity.textContent = count ? `交換券 ${count} 枚` : "";
    const affordable = progress?.balance >= reward.cost;
    const label = progress?.temporary ? "保存不可" : progress && !affordable ? "ポイント不足" : "交換する";
    button.disabled = !progress || pendingAction || !affordable || progress.temporary;
    button.textContent = label;
    button.setAttribute("aria-label", `${reward.title} ${label}（${reward.cost} pt）`);
  }
}

function renderStreak(today, checkins) {
  const checkinDays = new Set(checkins.map(({ day }) => day));
  const { current, longest } = checkinStreaks(checkinDays, today);
  element("current-streak").textContent = number.format(current);
  element("longest-streak").textContent = number.format(longest);

  const week = Array.from({ length: 14 }, (_, index) => {
    const day = shiftDay(today, index - 13);
    const date = new Date(`${day}T00:00:00+09:00`);
    const weekday = node("span", "", weekdayFormat.format(date));
    const checked = checkinDays.has(day);
    const stamp = node("time", checked ? "streak-day is-checked" : "streak-day", checked ? "済" : Number(day.slice(-2)));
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
  if (entry.type === "checkin") return entry.streak ? `チェックイン（${entry.streak}日連続）` : TASKS.checkin.title;
  if (entry.type === "daily") return `1日1問（${entry.kind === "pinyin" ? "ピンイン" : "声調"}）· ${entry.correct ? "正解" : "不正解"}`;
  if (entry.type === "reward") {
    const badge = BADGES.find(({ id }) => id === entry.rewardId);
    if (badge) return `${badge.title}を交換`;
    const reward = REWARDS.find(({ id }) => id === entry.rewardId);
    return reward ? `${reward.title}の交換券を発行` : "バッジ交換（旧ルール）";
  }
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
    if (entry.points) {
      const legacy = entry.points > 0 && !entry.streak && !entry.id.startsWith("stage:");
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
  if (progress.temporary) {
    element("storage-note").hidden = true;
    element("daily-loading").textContent = "保存が許可されていないため、回答とポイントはページを再読み込みすると消えます。";
  }
  const date = element("mission-date");
  date.dateTime = today;
  date.textContent = todayFormat.format(new Date(`${today}T00:00:00+09:00`));
  element("point-balance").textContent = number.format(balance);
  element("rewards-balance").textContent = number.format(balance);
  element("shop-balance").textContent = number.format(balance);
  element("point-earned").textContent = number.format(earned);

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
    "redeemed": badge ? `${badge.title}をマイバッジに追加しました。−${badge.cost} pt`
      : `${reward?.title}の交換券を1枚保存しました。−${reward?.cost} pt`,
    "already-redeemed": "この交換はすでに完了しています。",
    "insufficient": "交換に必要なポイントが足りません。",
  }[outcome] ?? "";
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
      if (progress.changed) progressChannel?.postMessage(progress.outcome ?? "updated");
      renderProgress(games);
      errorMessage.hidden = missingGames.length === 0;
      errorMessage.textContent = missingGames.length
        ? `${missingGames.map(({ type }) => TASKS[type].title).join("・")}の学習記録を読み込めませんでした。`
        : "";
      if (action?.type === "equip") {
        status.textContent = "";
        window.ChaiGoBadgeGallery.equipFeedback(progress);
      } else if (action?.type === "redeem") {
        status.textContent = "";
        const message = BADGES.some((badge) => badge.id === action.id) ? badgeStatus : element("exchange-status");
        message.textContent = actionMessage(action, progress.outcome);
      } else if (action) status.textContent = actionMessage(action, progress.outcome);
      else if (!status.dataset.ready) status.textContent = "";
      status.dataset.ready = "true";
    } catch {
      progress = undefined;
      status.textContent = "";
      element("daily-loading").textContent = "問題を読み込めませんでした。ページを再読み込みしてください。";
      errorMessage.textContent = "ミッションの学習データを読み込み・保存できませんでした。ページを再読み込みしてください。";
      errorMessage.hidden = false;
    } finally {
      if (action) pendingAction = false;
      renderControls();
      if (action?.type === "daily" && progress?.outcome === "answered" && !pinyinForm.hidden) {
        pinyinInput.focus({ preventScroll: true });
        pinyinInput.select();
      }
    }
  });
}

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
checkIn.addEventListener("click", () => refreshProgress({ type: "checkin", day: progress.today }));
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

refreshProgress();
})();
