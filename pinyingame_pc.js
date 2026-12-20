const ui = window.ChaiGoI18n;
const QUESTIONS_PER_ROUND = 3;
const learningService = window.ChaiGoMockPinyinLearningService;
if (!learningService) {
  const startButton = document.getElementById("start-game");
  if (startButton) startButton.disabled = true;
  const status = document.getElementById("record-status");
  if (status) {
    status.hidden = false;
    ui.text(status, "学習記録のスクリプトを読み込めませんでした。ページを再読み込みしてください。");
  }
  throw new Error("Pinyin learning service failed to load.");
}

const { QUESTIONS_BY_LEVEL, formattedPinyin, checkPinyin, questionId } = window.ChaiGoPinyinGameData;
const LEVEL_TITLES = {
  1: "単漢字ピンイン",
  2: "二字語ピンイン",
  3: "短文ピンイン",
};

const elements = Object.fromEntries(
  [
    "ready-content", "game-content", "result-content", "record-status", "start-game",
    "start-game-label", "setup-message", "level-list",
    "game-level-label", "question-instruction", "input-help", "session-label", "question-progress",
    "progress-track", "progress-fill", "question-character", "answer-form", "pinyin-input",
    "submit-answer", "play-hint", "hint-status", "audio-error", "answer-feedback", "show-correct-answer",
    "answer-status", "retry-answer", "next-question", "answered-count", "correct-count", "score-count",
    "result-greeting", "result-score", "result-accuracy", "result-correct", "result-message",
    "result-save-status", "retry-complete", "retry-game", "result-home",
  ].map((id) => [id, document.getElementById(id)]),
);

const state = {
  phase: "ready",
  selectedLevel: 1,
  level: 1,
  questions: [],
  index: 0,
  score: 0,
  answered: 0,
  attempts: 0,
  currentAttempts: [],
  hintUsed: false,
  sessionId: null,
  questionStartedAt: 0,
  pendingAnswer: null,
  recordingEnabled: false,
  isSavingAnswer: false,
  isStarting: false,
  isCompleting: false,
  completeSaved: false,
  audio: new Audio(),
};

state.audio.preload = "none";
state.audio.addEventListener("error", showAudioError);
state.audio.addEventListener("ended", () => setHintPlaying(false));

function shuffle(items) {
  const shuffled = [...items];
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const random = globalThis.crypto?.getRandomValues
      ? globalThis.crypto.getRandomValues(new Uint32Array(1))[0] / 0x100000000
      : Math.random();
    const swapIndex = Math.floor(random * (index + 1));
    [shuffled[index], shuffled[swapIndex]] = [shuffled[swapIndex], shuffled[index]];
  }
  return shuffled;
}

function makeId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  const bytes = new Uint8Array(16);
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes);
  else bytes.forEach((_, index) => { bytes[index] = Math.floor(Math.random() * 256); });
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function setPhase(phase) {
  state.phase = phase;
  elements["ready-content"].hidden = phase !== "ready";
  elements["game-content"].hidden = !["playing", "first-wrong", "awaiting-reveal", "answered"].includes(phase);
  elements["result-content"].hidden = phase !== "result";
  elements["level-list"].querySelectorAll(".level-card").forEach((button) => {
    const available = Boolean(QUESTIONS_BY_LEVEL[Number(button.dataset.level)]);
    button.disabled = !available || phase !== "ready";
    button.classList.toggle("is-unavailable", !available);
    button.setAttribute("aria-disabled", String(button.disabled));
    button.setAttribute("aria-pressed", String(Number(button.dataset.level) === state.selectedLevel));
  });
  document.body.dataset.gameState = phase;
}

function updateSelectedLevel(level) {
  if (!QUESTIONS_BY_LEVEL[level]) return;
  state.selectedLevel = level;
  elements["level-list"].querySelectorAll(".level-card").forEach((button) => {
    const selected = Number(button.dataset.level) === level;
    button.classList.toggle("is-selected", selected);
    button.setAttribute("aria-pressed", String(selected));
  });
  ui.text(elements["start-game-label"], "LV{0} に挑戦する", level);
  elements["setup-message"].textContent = "";
}

function setHintPlaying(playing) {
  const available = state.phase === "first-wrong" && !state.hintUsed;
  elements["play-hint"].disabled = !available || playing;
  elements["play-hint"].classList.toggle("is-playing", playing);
  if (playing) ui.text(elements["hint-status"], "音声を再生中…");
  else if (state.hintUsed) ui.text(elements["hint-status"], "この問題のヒントを使いました");
  else if (available) ui.text(elements["hint-status"], "ヒントは 1 回だけ聞けます");
  else ui.text(elements["hint-status"], "1 回目に間違えると使えます");
}

function showAudioError() {
  elements["audio-error"].hidden = false;
  ui.text(elements["audio-error"], "音声を再生できませんでした。回答はそのまま続けられます。");
  setHintPlaying(false);
}

function renderScore() {
  elements["answered-count"].innerHTML = `${state.answered} <small>/ ${state.questions.length || QUESTIONS_PER_ROUND}</small>`;
  elements["correct-count"].textContent = String(state.score);
  elements["score-count"].firstChild.data = state.score + " ";
}

function renderQuestion() {
  const question = state.questions[state.index];
  const number = state.index + 1;
  const totalQuestions = state.questions.length;
  const isWord = question.level === 2;
  const isPhrase = question.level === 3;
  const isMultiSyllable = isWord || isPhrase;
  state.questionStartedAt = performance.now();
  ui.text(elements["session-label"], "第 {0} 問 / 全 {1} 問", number, totalQuestions);
  ui.text(elements["question-progress"], "第 {0} 問 / 全 {1} 問", number, totalQuestions);
  elements["progress-track"].setAttribute("aria-valuenow", String(state.index));
  elements["progress-fill"].style.width = `${(state.index / totalQuestions) * 100}%`;
  const level = state.level;
  ui.text(elements["game-level-label"], () => `LV${level} ${ui.t(LEVEL_TITLES[level])}`);
  ui.text(elements["question-instruction"], isPhrase
    ? "このフレーズのピンインと声調は？"
    : isWord
      ? "この言葉のピンインと声調は？"
      : "この漢字のピンインと声調は？");
  elements["question-character"].textContent = question.char;
  elements["question-character"].classList.toggle("is-phrase", isPhrase);
  elements["pinyin-input"].value = "";
  ui.attr(elements["pinyin-input"], "placeholder", isPhrase
    ? "例：da4jia1hao3 または dà jiā hǎo"
    : isWord
      ? "例：gao1xing4 または gāoxìng"
      : "例：shu1 または shū");
  ui.text(elements["input-help"], isPhrase
    ? "「大家好」の例：da4jia1hao3 / dà jiā hǎo。各音節を続けて入力できます。"
    : isWord
      ? "二つの音節を続けて入力できます。例：gao1xing4 / gāoxìng。"
      : "声調数字は 1〜4。声調記号での入力にも対応しています。");
  elements["pinyin-input"].disabled = false;
  elements["submit-answer"].disabled = false;
  elements["next-question"].disabled = true;
  ui.text(elements["next-question"], "次の問題 →");
  elements["answer-feedback"].hidden = true;
  elements["answer-feedback"].textContent = "";
  elements["answer-feedback"].className = "feedback pinyin-feedback";
  elements["show-correct-answer"].hidden = true;
  elements["show-correct-answer"].disabled = false;
  elements["answer-status"].textContent = "";
  elements["answer-status"].className = "save-status";
  elements["retry-answer"].hidden = true;
  elements["retry-answer"].disabled = false;
  elements["audio-error"].hidden = true;
  state.attempts = 0;
  state.currentAttempts = [];
  state.hintUsed = false;
  state.pendingAnswer = null;
  state.audio.pause();
  state.audio.currentTime = 0;
  setHintPlaying(false);
  setPhase("playing");
}

async function startGame() {
  if (state.isStarting) return;
  state.isStarting = true;
  elements["start-game"].disabled = true;
  ui.text(elements["setup-message"], "新しいゲームと学習記録を準備しています…");
  state.level = state.selectedLevel;
  state.questions = shuffle(QUESTIONS_BY_LEVEL[state.level]).slice(0, QUESTIONS_PER_ROUND);
  state.sessionId = makeId();
  state.recordingEnabled = true;
  state.completeSaved = false;
  try {
    const cloud = await window.ChaiGoLearningSync?.current();
    state.storage = cloud?.pinyin ?? learningService;
    await state.storage.startSession({
      session_id: state.sessionId,
      level: state.level,
      question_ids: state.questions.map(questionId),
      total_questions: QUESTIONS_PER_ROUND,
    });
    elements["setup-message"].textContent = "";
  } catch (error) {
    state.recordingEnabled = false;
    ui.text(elements["setup-message"], () => ui.t("記録を保存できませんでした。このラウンドの記録は残りません：{0}", ui.errorMessage(error.message)));
  }
  state.index = 0;
  state.score = 0;
  state.answered = 0;
  renderScore();
  renderQuestion();
  elements["start-game"].disabled = false;
  state.isStarting = false;
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function submitAnswer(event) {
  event.preventDefault();
  if (!["playing", "first-wrong"].includes(state.phase)) return;

  const answer = elements["pinyin-input"].value.trim();
  if (!answer) {
    ui.text(elements["answer-status"], "ピンインを入力してください。");
    elements["pinyin-input"].focus();
    return;
  }

  state.attempts += 1;
  elements["answer-status"].textContent = "";
  const question = state.questions[state.index];
  const { isCorrect, hasCorrectBase } = checkPinyin(question, answer);
  state.currentAttempts.push({ input: answer, is_correct: isCorrect, answered_at: new Date().toISOString() });
  window.dispatchEvent(new CustomEvent("chaigo:game-answer", {
    detail: { isCorrect },
  }));

  if (isCorrect) {
    state.score += 1;
    resolveQuestion(true, () => ui.t("正解！【{0}】のピンインは {1} です。", question.char, formattedPinyin(question)), answer);
    return;
  }

  if (state.attempts === 1) {
    const message = hasCorrectBase
      ? "ピンインは合っていますが、声調が違います。もう一度入力してみましょう。"
      : "もう一度チャレンジしてみましょう。";
    ui.text(elements["answer-feedback"], () => ui.t("{0} 音声ヒントも 1 回聞けます。", ui.t(message)));
    elements["answer-feedback"].classList.add("is-wrong");
    elements["answer-feedback"].hidden = false;
    setPhase("first-wrong");
    setHintPlaying(false);
    elements["pinyin-input"].select();
    return;
  }

  state.audio.pause();
  elements["pinyin-input"].disabled = true;
  elements["submit-answer"].disabled = true;
  ui.text(elements["answer-feedback"], "2 回目も不正解です。ボタンを押すと正解を確認できます。");
  elements["answer-feedback"].className = "feedback pinyin-feedback is-wrong";
  elements["answer-feedback"].hidden = false;
  elements["show-correct-answer"].hidden = false;
  setPhase("awaiting-reveal");
  setHintPlaying(false);
}

function revealCorrectAnswer() {
  if (state.phase !== "awaiting-reveal") return;
  const question = state.questions[state.index];
  const lastAttempt = state.currentAttempts[state.currentAttempts.length - 1];
  resolveQuestion(
    false,
    () => ui.t("正解は {0} です。", formattedPinyin(question)),
    lastAttempt?.input || "",
  );
}

function resolveQuestion(isCorrect, message, selectedPinyin) {
  const question = state.questions[state.index];
  state.answered += 1;
  state.pendingAnswer = {
    session_id: state.sessionId,
    question_id: questionId(question),
    question_order: state.index + 1,
    character: question.char,
    correct_pinyin: formattedPinyin(question),
    selected_pinyin: selectedPinyin,
    is_correct: isCorrect,
    attempts: state.currentAttempts.length,
    answer_attempts: [...state.currentAttempts],
    hint_used: state.hintUsed,
    answered_at: new Date().toISOString(),
    response_time_ms: Math.max(0, Math.round(performance.now() - state.questionStartedAt)),
  };
  elements["pinyin-input"].disabled = true;
  elements["submit-answer"].disabled = true;
  ui.text(elements["answer-feedback"], message);
  elements["answer-feedback"].className = `feedback pinyin-feedback ${isCorrect ? "is-correct" : "is-wrong"}`;
  elements["answer-feedback"].hidden = false;
  elements["show-correct-answer"].hidden = true;
  ui.text(elements["answer-status"], isCorrect ? "✓ 正解" : "次の問題で再チャレンジ！");
  elements["next-question"].disabled = true;
  ui.text(elements["next-question"], state.index + 1 === state.questions.length ? "結果を見る →" : "次の問題 →");
  state.audio.pause();
  renderScore();
  setPhase("answered");
  setHintPlaying(false);
  persistCurrentAnswer();
}

async function persistCurrentAnswer() {
  const answer = state.pendingAnswer;
  if (!answer || state.isSavingAnswer) return;
  if (!state.recordingEnabled || !state.sessionId) {
    ui.text(elements["answer-status"], "このラウンドの記録は保存されていません。");
    elements["answer-status"].className = "save-status is-error";
    elements["next-question"].disabled = false;
    return;
  }

  state.isSavingAnswer = true;
  elements["next-question"].disabled = true;
  elements["retry-answer"].hidden = true;
  elements["retry-answer"].disabled = true;
  ui.text(elements["answer-status"], "回答を学習記録に保存しています…");
  elements["answer-status"].className = "save-status";
  try {
    await state.storage.saveAnswer(answer);
    state.pendingAnswer = null;
    ui.text(elements["answer-status"], "✓ この回答を学習記録に保存しました。");
    elements["answer-status"].className = "save-status is-ready";
    elements["next-question"].disabled = false;
  } catch (error) {
    ui.text(elements["answer-status"], () => ui.t("保存できませんでした：{0}", ui.errorMessage(error.message)));
    elements["answer-status"].className = "save-status is-error";
    elements["retry-answer"].hidden = false;
    elements["retry-answer"].disabled = false;
  } finally {
    state.isSavingAnswer = false;
  }
}

function playHint() {
  if (state.phase !== "first-wrong" || state.hintUsed) return;
  state.hintUsed = true;
  elements["audio-error"].hidden = true;
  state.audio.src = state.questions[state.index].audio;
  setHintPlaying(true);
  const playback = state.audio.play();
  if (playback?.catch) playback.catch(showAudioError);
  else setHintPlaying(false);
}

async function advanceQuestion() {
  if (state.phase !== "answered") return;
  if (state.index + 1 >= state.questions.length) {
    await showResult();
    return;
  }
  state.index += 1;
  renderQuestion();
}

async function showResult() {
  const totalQuestions = state.questions.length;
  const accuracy = Math.round((state.score / totalQuestions) * 100);
  elements["progress-track"].setAttribute("aria-valuenow", String(totalQuestions));
  elements["progress-fill"].style.width = "100%";
  ui.text(elements["result-greeting"], "おつかれさま！");
  elements["result-score"].innerHTML = `${state.score} <small>/ ${totalQuestions}</small>`;
  elements["result-accuracy"].innerHTML = `${accuracy}<small>%</small>`;
  elements["result-correct"].innerHTML = `${state.score} <small>/ ${totalQuestions}</small>`;
  ui.text(elements["result-message"], state.score === totalQuestions
    ? "🏆 全問正解！すばらしい！"
    : state.score >= 2
      ? "🎉 いい感じ！次は満点を目指そう。"
      : "💪 音声ヒントも使いながら、もう一度練習してみよう。");
  elements["result-save-status"].textContent = "";
  elements["retry-complete"].hidden = true;
  state.audio.pause();
  setPhase("result");
  await persistCompletion();
}

async function persistCompletion() {
  if (state.completeSaved || state.isCompleting) return;
  if (!state.recordingEnabled || !state.sessionId) {
    ui.text(elements["result-save-status"], "このラウンドは学習記録に保存されていません。");
    return;
  }

  state.isCompleting = true;
  elements["retry-game"].disabled = true;
  elements["result-home"].disabled = true;
  elements["retry-complete"].hidden = true;
  ui.text(elements["result-save-status"], "ラウンド結果を学習記録に保存しています…");
  try {
    const response = await state.storage.completeSession(state.sessionId);
    const reward = response.reward ?? await window.ChaiGoMissionProgress.stageRewardMessage("pinyin", response.summary);
    state.completeSaved = true;
    const saved = () => ui.t("✓ 学習記録に保存しました · ピンインゲーム {0} 回目", response.summary.play_count);
    ui.text(elements["result-save-status"], () => [saved(), ui.reward(reward)].filter(Boolean).join("\n"));
  } catch (error) {
    ui.text(elements["result-save-status"], () => ui.t("回答は保存済みですが、ラウンド結果を確定できませんでした：{0}", ui.errorMessage(error.message)));
    elements["retry-complete"].hidden = false;
  } finally {
    state.isCompleting = false;
    elements["retry-game"].disabled = false;
    elements["result-home"].disabled = false;
  }
}

function returnToReady() {
  state.audio.pause();
  setPhase("ready");
  ui.text(elements["setup-message"], "いつでも LV{0} に挑戦できます。", state.selectedLevel);
  window.scrollTo({ top: 0, behavior: "smooth" });
}

elements["start-game"].addEventListener("click", startGame);
elements["retry-game"].addEventListener("click", startGame);
elements["result-home"].addEventListener("click", returnToReady);
elements["level-list"].addEventListener("click", (event) => {
  const button = event.target.closest(".level-card");
  if (!button || button.disabled || state.phase !== "ready") return;
  updateSelectedLevel(Number(button.dataset.level));
});
elements["answer-form"].addEventListener("submit", submitAnswer);
elements["show-correct-answer"].addEventListener("click", revealCorrectAnswer);
elements["retry-answer"].addEventListener("click", persistCurrentAnswer);
elements["retry-complete"].addEventListener("click", persistCompletion);
elements["play-hint"].addEventListener("click", playHint);
elements["next-question"].addEventListener("click", advanceQuestion);

setPhase("ready");
