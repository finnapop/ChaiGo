(() => {
  "use strict";
  const ui = window.ChaiGoI18n;

  const byId = (id) => document.getElementById(id);
  const data = window.ChaiGoGrammarData;
  const levels = [...document.querySelectorAll(".level-card")];
  const board = window.ChaiGoGrammarBoard;
  const submit = byId("submit-answer");
  const next = byId("next-question");
  const start = byId("start-game");
  const feedback = byId("answer-feedback");
  const roundSize = 3;
  let level = 1;
  let round;
  let phase;

  if (!board || !data || !window.ChaiGoMockGrammarLearningService || !window.ChaiGoLearningSync) {
    ui.text(byId("setup-message"), "ゲームを読み込めませんでした。ページを再読み込みしてください。");
    return;
  }

  function setPhase(value) {
    phase = value;
    document.body.dataset.gameState = value;
    const ready = value === "ready";
    byId("ready-content").hidden = !ready;
    byId("game-content").hidden = ready || value === "result";
    byId("result-content").hidden = value !== "result";
    start.disabled = !ready;
    for (const button of levels) button.disabled = !ready;
    next.hidden = value !== "feedback";
  }

  function showPanel(heading) {
    heading.focus({ preventScroll: true });
    const panel = heading.closest(".panel");
    const rect = panel.getBoundingClientRect();
    if (window.innerWidth <= 900 || rect.top < 80 || rect.bottom > window.innerHeight) {
      panel.scrollIntoView({ block: "start", behavior: "instant" });
    }
  }

  function returnHome() {
    round = null;
    setPhase("ready");
    byId("setup-message").textContent = "";
    showPanel(levels[level - 1]);
  }

  function sessionId() {
    if (crypto.randomUUID) return crypto.randomUUID();
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
  }

  async function startGame() {
    if (phase !== "ready" || start.disabled) return;
    start.disabled = true;
    for (const button of levels) button.disabled = true;
    ui.text(byId("setup-message"), "問題を準備しています…");
    try {
      const cloud = await window.ChaiGoLearningSync.current();
      const storage = cloud ? cloud.grammar : window.ChaiGoMockGrammarLearningService;
      const questions = data.shuffle(data.QUESTIONS_BY_LEVEL[level]).slice(0, roundSize);
      const { session } = await storage.startSession({
        session_id: sessionId(), level, total_questions: roundSize,
        question_ids: questions.map((question) => question.id),
      });
      round = { storage, id: session.session_id, questions, answers: [] };
      byId("setup-message").textContent = "";
      ui.text(byId("game-level-label"), () => `LV${level} ${levels[level - 1].querySelector("strong").textContent}`);
      showQuestion();
    } catch (error) {
      setPhase("ready");
      ui.text(byId("setup-message"), () => ui.t("ゲームを開始できませんでした。 {0}", ui.errorMessage(error.message)));
    }
  }

  function showQuestion() {
    const index = round.answers.length;
    const question = round.questions[index];
    round.question = question;
    round.attempts = [];
    round.started = performance.now();
    round.pending = null;
    setPhase("playing");
    ui.text(byId("session-label"), "第 {0} 問 / 全 {1} 問", index + 1, roundSize);
    ui.text(byId("question-prompt"), question.prompt);
    board.load(data.shuffledWords(question), question.punctuation);
    byId("retry-answer").hidden = true;
    byId("answer-status").textContent = "";
    feedback.hidden = true;
    next.disabled = true;
    ui.text(next, index + 1 === roundSize ? "結果を見る →" : "次の問題 →");
    renderScore();
    showPanel(byId("question-prompt"));
  }

  function renderScore() {
    const answered = round.answers.length;
    const correct = round.answers.filter((answer) => answer.is_correct).length;
    byId("answered-count").textContent = answered;
    byId("correct-count").textContent = correct;
    byId("score-count").textContent = correct;
    byId("progress-track").setAttribute("aria-valuenow", answered);
    byId("progress-fill").style.width = `${answered / roundSize * 100}%`;
  }

  function checkAnswer() {
    if (phase !== "playing" || submit.disabled || board.dragging) return;
    const { question, attempts } = round;
    const answer = data.gradeOrder(question, board.sentence());
    if (!answer) return;
    attempts.push(answer);
    window.dispatchEvent(new CustomEvent("chaigo:game-answer", { detail: { isCorrect: answer.is_correct } }));
    const retry = !answer.is_correct && attempts.length === 1;
    feedback.hidden = false;
    feedback.className = answer.is_correct ? "feedback is-correct" : "feedback is-wrong";
    ui.text(feedback, retry ? "おしい！ 並べ替えてもう一度挑戦しよう。" : answer.is_correct ? "正解！" : "正解例");
    if (!retry) {
      const solution = document.createElement("strong");
      solution.lang = "zh-Hant";
      solution.textContent = (answer.is_correct ? answer.input.replaceAll(" ", "") : question.words.join("")) + question.punctuation;
      feedback.append(solution);
    }
    const note = document.createElement("p");
    ui.text(note, question.hint);
    feedback.append(note);
    board.setResult(!retry);
    if (retry) {
      board.focusAnswer();
      return;
    }

    setPhase("feedback");
    round.pending = {
      session_id: round.id, question_order: round.answers.length + 1, question_id: question.id,
      prompt: question.prompt, correct_answer: question.words.join("") + question.punctuation,
      answer_attempts: attempts, attempts: attempts.length, is_correct: answer.is_correct,
      response_time_ms: Math.round(performance.now() - round.started),
    };
    saveAnswer();
  }

  async function saveAnswer() {
    byId("retry-answer").hidden = true;
    ui.text(byId("answer-status"), "保存中…");
    try {
      const { answer } = await round.storage.saveAnswer(round.pending);
      round.answers.push(answer);
      round.pending = null;
      renderScore();
      byId("answer-status").textContent = "";
      next.disabled = false;
      next.focus({ preventScroll: true });
    } catch (error) {
      ui.text(byId("answer-status"), () => ui.t("保存できませんでした。 {0}", ui.errorMessage(error.message)));
      byId("retry-answer").hidden = false;
    }
  }

  async function finishRound() {
    setPhase("result");
    byId("retry-complete").hidden = true;
    byId("retry-game").disabled = byId("result-home").disabled = true;
    const correct = round.answers.filter((answer) => answer.is_correct).length;
    byId("result-score").textContent = byId("result-correct").textContent = correct;
    byId("result-accuracy").textContent = Math.round(correct * 100 / roundSize);
    ui.text(byId("result-message"), correct === roundSize ? "全問正解！すばらしい！" : "語順を確認して、もう一度挑戦しよう。");
    ui.text(byId("result-save-status"), "結果を保存しています…");
    showPanel(byId("result-title"));
    try {
      const { summary, reward } = await round.storage.completeSession(round.id);
      const message = reward ?? await window.ChaiGoMissionProgress.stageRewardMessage("grammar", summary);
      ui.text(byId("result-save-status"), () => [ui.t("✓ 結果を保存しました"), ui.reward(message)].filter(Boolean).join("\n"));
      byId("retry-game").disabled = byId("result-home").disabled = false;
    } catch (error) {
      ui.text(byId("result-save-status"), () => ui.t("保存できませんでした。 {0}", ui.errorMessage(error.message)));
      byId("retry-complete").hidden = false;
    }
  }

  for (const button of levels) {
    button.addEventListener("click", () => {
      level = Number(button.dataset.level);
      for (const card of levels) {
        card.classList.toggle("is-selected", button === card);
        card.setAttribute("aria-pressed", String(button === card));
      }
      ui.text(byId("start-game-label"), "LV{0} に挑戦する", level);
    });
  }
  start.addEventListener("click", startGame);
  submit.addEventListener("click", checkAnswer);
  byId("retry-answer").addEventListener("click", saveAnswer);
  next.addEventListener("click", () => {
    if (phase !== "feedback" || round.pending) return;
    if (round.answers.length === roundSize) finishRound();
    else showQuestion();
  });
  byId("retry-complete").addEventListener("click", finishRound);
  byId("retry-game").addEventListener("click", () => {
    returnHome();
    startGame();
  });
  byId("result-home").addEventListener("click", returnHome);
  setPhase("ready");
})();
