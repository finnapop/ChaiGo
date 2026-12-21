const ui = window.ChaiGoI18n;
const { gameSources, readGuestActivities, progressChannel, BADGES } = window.ChaiGoMissionProgress;
const importKey = "chaigo.guest-import";
const sourceKey = "chaigo.guest-source";

// The login callback returns to the home page, which doesn't load the games.
// Read only their saved rounds and the inputs needed for server-side grading.
function readSessions({ type, storageKey }) {
  const raw = localStorage.getItem(storageKey);
  if (!raw) return [];
  const store = JSON.parse(raw);
  if (!store?.mock_mode || !Array.isArray(store.sessions)) throw new Error("Invalid guest history");
  return store.sessions.map((round) => ({
    game_type: type, session_id: round.session_id, level: round.level, status: round.status,
    started_at: round.started_at, completed_at: round.completed_at,
    question_ids: round.question_ids, total_questions: round.total_questions,
    answers: round.answers.map((answer) => ({
      question_id: answer.question_id, question_order: answer.question_order,
      answered_at: answer.answered_at, response_time_ms: answer.response_time_ms,
      selected_answer: answer.selected_answer, hint_used: answer.hint_used,
      answer_attempts: answer.answer_attempts?.map(({ input }) => ({ input })),
    })),
  }));
}

async function guestRecords() {
  const sessions = gameSources.flatMap(readSessions);
  const activities = await readGuestActivities();
  const stamps = new Map(activities.filter((entry) => entry.type === "checkin").map((entry) => [entry.day, entry.timestamp]));
  const daily = [];
  const rewards = [];
  for (const entry of activities) {
    if (entry.type === "daily" && entry.correct) {
      const { day, kind, question, response, timestamp } = entry;
      const questionId = kind === "pinyin" ? `lv${question.level}-${question.pinyin}-${question.char}` : question.id;
      daily.push({ day, kind, questionId, response, timestamp, checkinAt: stamps.get(day) });
    } else if (entry.type === "reward") {
      const { rewardId, timestamp, equipped } = entry;
      rewards.push({ rewardId, timestamp, equipped });
    }
  }
  return { sessions, daily, rewards };
}

export async function offerGuestImport(user, signal) {
  if (signal.aborted || localStorage.getItem(importKey) === "done") return;
  const open = document.getElementById("guest-import-open");
  if (!open && localStorage.getItem(importKey) === "later") return;
  const records = await guestRecords();
  if (!records.sessions.length && !records.daily.length) return;
  const cloud = await window.ChaiGoLearningSync.current();
  if (signal.aborted || cloud?.accountId !== user.userId) return;
  const { imported } = await cloud.guestImportStatus();
  if (imported || signal.aborted || localStorage.getItem(importKey) === "done") return;

  const dialog = document.createElement("dialog");
  dialog.className = "guest-import";
  dialog.setAttribute("aria-labelledby", "guest-import-title");
  dialog.setAttribute("aria-describedby", "guest-import-account guest-import-note");
  dialog.innerHTML = `
    <h2 id="guest-import-title">この端末の学習記録を引き継ぎますか？</h2>
    <p id="guest-import-account"></p>
    <dl>
      <div><dt>ゲーム</dt><dd></dd></div>
      <div><dt>ミッション</dt><dd></dd></div>
      <div><dt>チェックイン</dt><dd></dd></div>
      <div><dt>バッジ</dt><dd></dd></div>
    </dl>
    <p id="guest-import-note">ポイントは重複を除いて再計算します。引き継ぎは1回限りで、このブラウザーにも記録が残ります。</p>
    <p class="guest-import-hint">「あとで」を選ぶと、マイページから引き継げます。</p>
    <p class="guest-import-status" role="status"></p>
    <div class="guest-import-actions">
      <button type="button" id="guest-import-later" autofocus>あとで</button>
      <button type="button" id="guest-import-confirm">引き継ぐ</button>
    </div>`;
  ui.localize(dialog);
  ui.text(dialog.querySelector("#guest-import-account"), "LINEアカウント「{0}」", user.displayName);
  const badges = new Set(BADGES.map(({ id }) => id));
  const counts = [records.sessions.length, records.daily.length, records.daily.filter((day) => day.checkinAt).length,
    records.rewards.filter(({ rewardId }) => badges.has(rewardId)).length];
  dialog.querySelectorAll("dd").forEach((node, i) => { node.textContent = counts[i]; });
  const later = dialog.querySelector("#guest-import-later");
  const confirm = dialog.querySelector("#guest-import-confirm");
  const status = dialog.querySelector(".guest-import-status");
  document.body.append(dialog);
  const dismiss = () => {
    dialog.close();
    dialog.remove();
    if (open) {
      open.hidden = true;
      open.onclick = null;
    }
  };
  signal.addEventListener("abort", dismiss, { once: true });
  window.addEventListener("storage", (event) => {
    if (event.key === importKey && event.newValue === "done") dismiss();
  }, { signal });
  if (open) {
    open.hidden = false;
    open.onclick = () => dialog.showModal();
  }
  function defer() {
    if (confirm.disabled) return;
    localStorage.setItem(importKey, "later");
    dialog.close();
  }
  later.onclick = defer;
  dialog.oncancel = (event) => { event.preventDefault(); defer(); };

  function showResult(message) {
    if (open) open.hidden = true;
    ui.text(dialog.querySelector("#guest-import-title"), message);
    dialog.querySelector("#guest-import-note").hidden = true;
    dialog.querySelector(".guest-import-hint").hidden = true;
    status.replaceChildren();
    later.hidden = true;
    confirm.disabled = false;
    ui.text(confirm, "閉じる");
    confirm.onclick = dismiss;
    dialog.oncancel = dismiss;
    confirm.focus();
  }

  confirm.onclick = async () => {
    if (confirm.disabled) return;
    confirm.disabled = later.disabled = true;
    ui.text(status, "学習記録を引き継いでいます…");
    try {
      if (localStorage.getItem(importKey) === "done") return dismiss();
      let sourceId = localStorage.getItem(sourceKey);
      if (!sourceId) {
        sourceId = crypto.randomUUID();
        localStorage.setItem(sourceKey, sourceId);
      }
      const result = await cloud.importGuest({ sourceId, ...records });
      if (signal.aborted) return;
      if (!result.imported) throw new Error("Import failed");
      localStorage.setItem(importKey, "done");
      if (progressChannel) {
        // BroadcastChannel only delivers posted messages to other tabs.
        progressChannel.postMessage("imported");
        progressChannel.dispatchEvent(new MessageEvent("message", { data: "imported" }));
      } else {
        window.dispatchEvent(new Event("chaigo:session-change"));
      }
      showResult("学習記録を引き継ぎました。");
    } catch (error) {
      if (signal.aborted) return;
      confirm.disabled = later.disabled = false;
      if (error.status === 409 && error.message === "学習記録はすでに引き継ぎ済みです。") {
        showResult(error.message);
        return;
      }
      ui.text(status, "引き継げませんでした。この端末の記録は残っています。もう一度お試しください。");
    }
  };
  if (localStorage.getItem(importKey) !== "later") dialog.showModal();
}
