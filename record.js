const toneGameData = window.ChaiGoToneGameData;
const toneLearningService = window.ChaiGoMockLearningService;
const pinyinLearningService = window.ChaiGoMockPinyinLearningService;

const LEVEL_TITLES = Object.fromEntries((toneGameData?.LEVELS || []).map(({ id, title }) => [id, title]));
const PINYIN_LEVEL_TITLES = { 1: "LV1｜単漢字", 2: "LV2｜二字語", 3: "LV3｜短文" };
const dateFormat = new Intl.DateTimeFormat("ja-JP", {
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
});

const elements = Object.fromEntries(
  [
    "records-message", "records-summary", "level-count-list", "history-list", "history-count",
    "refresh-records",
  ].map((id) => [id, document.getElementById(id)]),
);

function toneLabel(tone, level = 1) {
  const options = toneGameData.ANSWER_OPTIONS_BY_LEVEL[level] || toneGameData.TONE_OPTIONS;
  const option = options.find((entry) => entry.value === Number(tone));
  return option ? `${option.label}（${option.contour}）` : "—";
}

function prettyDate(value) {
  if (!value) return "未完了";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "日時不明";
  return dateFormat.format(date);
}

function summaryCard(label, value) {
  const card = document.createElement("div");
  card.className = "records-summary__card";
  const title = document.createElement("span");
  title.textContent = label;
  const number = document.createElement("strong");
  number.textContent = value;
  card.append(title, number);
  return card;
}

function renderSession(session) {
  const card = document.createElement("article");
  card.className = "history-card";
  const isPinyin = session.game_type === "pinyin";

  const top = document.createElement("div");
  top.className = "history-card__top";
  const title = document.createElement("strong");
  title.className = "history-card__title";
  const titles = isPinyin ? PINYIN_LEVEL_TITLES : LEVEL_TITLES;
  const levelTitle = `${isPinyin ? "ピンイン" : "声調"} ${titles[session.level] || `LV${session.level}`}`;
  title.textContent = `${levelTitle} · ${session.status === "completed" ? `${session.score} / ${session.total_questions} 点` : "進行中"}`;
  const date = document.createElement("span");
  date.className = "history-card__date";
  date.textContent = `${prettyDate(session.started_at)}${session.completed_at ? ` → ${prettyDate(session.completed_at)}` : ""}`;
  top.append(title, date);

  const stats = document.createElement("div");
  stats.className = "history-card__stats";
  [
    `ラウンド ID ${session.session_id}`,
    `正答率 ${session.status === "completed" ? `${session.accuracy}%` : "未確定"}`,
    `正解 ${session.correct_count} / ${session.total_questions}`,
    `累計 ${session.play_count} 回目`,
    `回答記録 ${(session.answers || []).length} 件`,
  ].forEach((text) => {
    const item = document.createElement("span");
    item.textContent = text;
    stats.append(item);
  });

  const answers = document.createElement("ol");
  answers.className = "history-card__answers";
  for (const answer of session.answers || []) {
    const item = document.createElement("li");
    item.classList.add(answer.is_correct ? "is-correct" : "is-wrong");
    const prompt = document.createElement("span");
    prompt.textContent = isPinyin
      ? `第 ${answer.question_order} 問 · 【${answer.character}】`
      : `第 ${answer.question_order} 問 · ${answer.question_id} · ${answer.audio_id}`;
    const response = document.createElement("span");
    const pinyinAttempts = (answer.answer_attempts || [])
      .map((attempt) => `${attempt.input} ${attempt.is_correct ? "✓" : "×"}`)
      .join(" → ");
    response.textContent = isPinyin
      ? `${answer.is_correct ? "○" : "×"} 入力 ${pinyinAttempts || answer.selected_pinyin || "—"} · 正解 ${answer.correct_pinyin || "—"} · ${answer.attempts} 回目${answer.hint_used ? "・音声ヒント使用" : ""} · ${answer.response_time_ms} ms · ${prettyDate(answer.answered_at)}`
      : `${answer.is_correct ? "○" : "×"} 選択 ${toneLabel(answer.selected_answer, answer.level)} · 正解 ${toneLabel(answer.correct_answer, answer.level)} · ${answer.response_time_ms} ms · ${prettyDate(answer.answered_at)}`;
    item.append(prompt, response);
    answers.append(item);
  }
  card.append(top, stats, answers);
  return card;
}

function clearHistory() {
  for (const id of ["records-summary", "level-count-list", "history-count", "history-list"]) {
    elements[id].replaceChildren();
  }
}

let historyRequest = 0;

async function loadHistory() {
  const request = ++historyRequest;
  if (!toneGameData || !toneLearningService || !pinyinLearningService) {
    elements["records-message"].textContent = "学習記録のスクリプトを読み込めませんでした。ページを再読み込みしてください。";
    elements["records-message"].classList.add("is-error");
    return;
  }
  elements["records-message"].textContent = "学習記録を読み込んでいます…";
  elements["records-message"].classList.remove("is-error");
  try {
    const cloud = await window.ChaiGoLearningSync?.current();
    const histories = cloud ? [await cloud.history()] : await Promise.all([
      toneLearningService.getSessionHistory(), pinyinLearningService.getSessionHistory(),
    ]);
    if (request !== historyRequest) return;
    const sessions = histories.flat().sort((left, right) => right.started_at.localeCompare(left.started_at));
    const completed = sessions.filter((session) => session.status === "completed");
    const totalQuestions = completed.reduce((sum, session) => sum + session.total_questions, 0);
    const correctCount = completed.reduce((sum, session) => sum + session.correct_count, 0);
    const accuracy = totalQuestions ? Math.round((correctCount / totalQuestions) * 100) : 0;

    elements["records-summary"].replaceChildren(
      summaryCard("累計プレイ", `${completed.length} 回`),
      summaryCard("累計得点", `${completed.reduce((sum, session) => sum + session.score, 0)} 点`),
      summaryCard("正解した問題", `${correctCount} 題`),
      summaryCard("全回答の正答率", `${accuracy}%`),
    );

    elements["level-count-list"].replaceChildren(
      ...[
        ...[1, 2, 3, 4].map((level) => ({ gameType: "tone", level })),
        ...[1, 2, 3, 4].map((level) => ({ gameType: "pinyin", level })),
      ].map(({ gameType, level }) => {
        const item = document.createElement("div");
        item.className = "level-count";
        const label = document.createElement("span");
        label.textContent = gameType === "tone" ? LEVEL_TITLES[level] : `ピンイン LV${level}`;
        const count = document.createElement("strong");
        count.textContent = `${completed.filter((session) =>
          (session.game_type === "pinyin" ? "pinyin" : "tone") === gameType && session.level === level,
        ).length} 回`;
        item.append(label, count);
        return item;
      }),
    );

    elements["history-count"].textContent = `${sessions.length} 件`;
    if (!sessions.length) {
      const empty = document.createElement("div");
      empty.className = "history-empty";
      empty.textContent = "まだ学習記録がありません。声調ゲームかピンインゲームに挑戦すると、ここに保存されます。";
      elements["history-list"].replaceChildren(empty);
    } else {
      elements["history-list"].replaceChildren(...sessions.map(renderSession));
    }
    elements["records-message"].textContent = cloud
      ? "LINEアカウントに保存した学習記録です。ログイン前の記録は、保存したブラウザーでログアウトすると確認できます。"
      : "このブラウザーに保存された声調ゲームとピンインゲームの記録です。";
  } catch (error) {
    if (request !== historyRequest) return;
    clearHistory();
    elements["records-message"].textContent = `学習記録を読み込めませんでした：${error.message}`;
    elements["records-message"].classList.add("is-error");
  }
}

elements["refresh-records"].addEventListener("click", loadHistory);
window.addEventListener("chaigo:session-change", () => {
  clearHistory();
  loadHistory();
});
window.addEventListener("pageshow", (event) => { if (event.persisted) loadHistory(); });
loadHistory();
