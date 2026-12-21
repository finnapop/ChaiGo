const ui = window.ChaiGoI18n;
const toneGameData = window.ChaiGoToneGameData;
const gameSources = window.ChaiGoMissionProgress?.gameSources;

const LEVEL_TITLES = Object.fromEntries((toneGameData?.LEVELS || []).map(({ id, title }) => [id, title]));
const PINYIN_LEVEL_TITLES = { 1: "LV1｜単漢字", 2: "LV2｜二字語", 3: "LV3｜短文" };
const GRAMMAR_LEVEL_TITLES = { 1: "LV1｜基本の語順", 2: "LV2｜否定文と疑問文", 3: "LV3｜時間と場所" };
const GAME_LABELS = { tone: "声調", pinyin: "ピンイン", grammar: "文法" };
const dateOptions = {
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
};

const elements = Object.fromEntries(
  [
    "records-message", "records-summary", "level-count-list", "history-list", "history-count",
    "refresh-records",
  ].map((id) => [id, document.getElementById(id)]),
);

function toneLabel(tone, level = 1, questionId) {
  const question = toneGameData.QUESTIONS_BY_LEVEL[level]?.find((entry) => entry.id === questionId);
  const options = question?.options ?? toneGameData.ANSWER_OPTIONS_BY_LEVEL[level] ?? toneGameData.TONE_OPTIONS;
  const option = options.find((entry) => entry.value === Number(tone));
  return option ? `${ui.t(option.label)} (${ui.t(option.contour)})` : "—";
}

function prettyDate(value) {
  if (!value) return ui.t("未完了");
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return ui.t("日時不明");
  return ui.date(date, dateOptions);
}

function summaryCard(label, value) {
  const card = document.createElement("div");
  card.className = "records-summary__card";
  const title = document.createElement("span");
  ui.text(title, label);
  const number = document.createElement("strong");
  ui.text(number, value);
  card.append(title, number);
  return card;
}

function renderSession(session) {
  const card = document.createElement("article");
  card.className = "history-card";
  const type = session.game_type || "tone";

  const top = document.createElement("div");
  top.className = "history-card__top";
  const title = document.createElement("strong");
  title.className = "history-card__title";
  const label = document.createElement("span");
  if (session.source === "line") {
    const source = document.createElement("span");
    source.className = "history-card__line";
    source.textContent = "LINE";
    title.append(source);
  }
  title.append(label);
  const titles = { tone: LEVEL_TITLES, pinyin: PINYIN_LEVEL_TITLES, grammar: GRAMMAR_LEVEL_TITLES }[type];
  ui.text(label, () => {
    const levelTitle = ui.t(titles[session.level] || `LV${session.level}`);
    const score = session.status === "completed"
      ? `${session.score} / ${session.total_questions} ${ui.t("点")}` : ui.t("進行中");
    return `${ui.t(GAME_LABELS[type])} ${levelTitle} · ${score}`;
  });
  const date = document.createElement("span");
  date.className = "history-card__date";
  const summaryOnly = session.source === "line" && !session.answers?.length;
  ui.text(date, () => summaryOnly ? prettyDate(session.completed_at)
    : `${prettyDate(session.started_at)}${session.completed_at ? ` → ${prettyDate(session.completed_at)}` : ""}`);
  top.append(title, date);

  const stats = document.createElement("div");
  stats.className = "history-card__stats";
  [
    !summaryOnly && (() => ui.t("ラウンド ID {0}", session.session_id)),
    () => ui.t("正答率 {0}", session.status === "completed" ? `${session.accuracy}%` : ui.t("未確定")),
    () => ui.t("正解 {0} / {1}", session.correct_count, session.total_questions),
    session.play_count && (() => ui.t("累計 {0} 回目", session.play_count)),
    !summaryOnly && (() => ui.t("回答記録 {0} 件", (session.answers || []).length)),
  ].filter(Boolean).forEach((text) => {
    const item = document.createElement("span");
    ui.text(item, text);
    stats.append(item);
  });

  const answers = document.createElement("ol");
  answers.className = "history-card__answers";
  for (const answer of session.answers || []) {
    const item = document.createElement("li");
    item.classList.add(answer.is_correct ? "is-correct" : "is-wrong");
    const prompt = document.createElement("span");
    ui.text(prompt, "第 {0} 問 · ", answer.question_order);
    const response = document.createElement("span");
    const attempts = (answer.answer_attempts || [])
      .map((attempt) => `${attempt.input} ${attempt.is_correct ? "✓" : "×"}`)
      .join(" → ");
    let detail;
    if (type === "grammar") {
      const sentence = document.createElement("span");
      ui.text(sentence, answer.prompt);
      prompt.append(sentence);
      detail = () => ui.t("回答 {0} · 正解例 {1}", attempts, answer.correct_answer);
    } else if (type === "pinyin") {
      prompt.append(`【${answer.character}】`);
      detail = () => ui.t("入力 {0} · 正解 {1} · {2} 回目{3}", attempts || answer.selected_pinyin || "—",
        answer.correct_pinyin || "—", answer.attempts, answer.hint_used ? ui.t("・音声ヒント使用") : "");
    } else {
      prompt.append(`${answer.question_id} · ${answer.audio_id}`);
      detail = () => ui.t("選択 {0} · 正解 {1}",
        answer.selected_pattern ? ui.t(answer.selected_pattern) : toneLabel(answer.selected_answer, answer.level),
        toneLabel(answer.correct_answer, answer.level, answer.question_id));
    }
    ui.text(response, () => `${answer.is_correct ? "○" : "×"} ${detail()} · ${answer.response_time_ms} ms · ${prettyDate(answer.answered_at)}`);
    item.append(prompt, response);
    answers.append(item);
  }
  card.append(top, stats);
  if (answers.childElementCount) card.append(answers);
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
  if (!toneGameData || !gameSources?.every(({ service }) => service)) {
    ui.text(elements["records-message"], "学習記録のスクリプトを読み込めませんでした。ページを再読み込みしてください。");
    elements["records-message"].classList.add("is-error");
    return;
  }
  ui.text(elements["records-message"], "学習記録を読み込んでいます…");
  elements["records-message"].classList.remove("is-error");
  try {
    const cloud = await window.ChaiGoLearningSync?.current();
    const histories = cloud ? [await cloud.history()] : await Promise.all(
      gameSources.map(({ service }) => service.getSessionHistory()),
    );
    if (request !== historyRequest) return;
    const sessions = histories.flat().sort((left, right) => right.started_at.localeCompare(left.started_at));
    const completed = sessions.filter((session) => session.status === "completed");
    const totalQuestions = completed.reduce((sum, session) => sum + session.total_questions, 0);
    const correctCount = completed.reduce((sum, session) => sum + session.correct_count, 0);
    const accuracy = totalQuestions ? Math.round((correctCount / totalQuestions) * 100) : 0;

    const totalScore = completed.reduce((sum, session) => sum + session.score, 0);
    elements["records-summary"].replaceChildren(
      summaryCard("累計プレイ", () => ui.t("{0} 回", completed.length)),
      summaryCard("累計得点", () => ui.t("{0} 点", totalScore)),
      summaryCard("正解した問題", () => ui.t("{0} 題", correctCount)),
      summaryCard("全回答の正答率", `${accuracy}%`),
    );

    elements["level-count-list"].replaceChildren(
      ...[
        ...[1, 2, 3, 4].map((level) => ({ gameType: "tone", level })),
        ...[1, 2, 3, 4].map((level) => ({ gameType: "pinyin", level })),
        ...[1, 2, 3].map((level) => ({ gameType: "grammar", level })),
      ].map(({ gameType, level }) => {
        const item = document.createElement("div");
        item.className = "level-count";
        const label = document.createElement("span");
        ui.text(label, gameType === "tone" ? LEVEL_TITLES[level] : () => `${ui.t(GAME_LABELS[gameType])} LV${level}`);
        const count = document.createElement("strong");
        const plays = completed.filter((session) =>
          (session.game_type || "tone") === gameType && session.level === level,
        ).length;
        if (level === 4 && !plays) ui.text(count, "準備中");
        else ui.text(count, "{0} 回", plays);
        item.append(label, count);
        return item;
      }),
    );

    ui.text(elements["history-count"], "{0} 件", sessions.length);
    if (!sessions.length) {
      const empty = document.createElement("div");
      empty.className = "history-empty";
      ui.text(empty, "まだ学習記録がありません。学習ゲームに挑戦すると、ここに保存されます。");
      elements["history-list"].replaceChildren(empty);
    } else {
      elements["history-list"].replaceChildren(...sessions.map(renderSession));
    }
    ui.text(elements["records-message"], cloud
      ? "LINEアカウントに保存した学習記録です。"
      : "このブラウザーに保存された声調・ピンイン・文法ゲームの記録です。");
  } catch (error) {
    if (request !== historyRequest) return;
    clearHistory();
    ui.text(elements["records-message"], () => ui.t("学習記録を読み込めませんでした：{0}", ui.errorMessage(error.message)));
    elements["records-message"].classList.add("is-error");
  }
}

elements["refresh-records"].addEventListener("click", loadHistory);
window.addEventListener("chaigo:session-change", () => {
  clearHistory();
  loadHistory();
});
window.ChaiGoMissionProgress.progressChannel?.addEventListener("message", (event) => {
  if (event.data === "imported" || event.data === "updated") loadHistory();
});
window.addEventListener("pageshow", (event) => { if (event.persisted) loadHistory(); });
window.ChaiGoLearningSync?.watchLine(loadHistory);
loadHistory();
