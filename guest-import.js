const ui = window.ChaiGoI18n;
const { readGuestRecords, guestSourceId, progressChannel, BADGES } = window.ChaiGoMissionProgress;
const importKey = "chaigo.guest-import";

function parseBackup(text) {
  const { format, sourceId, sessions, daily, rewards } = JSON.parse(text);
  if (format !== "chaigo-guest-v1" || typeof sourceId !== "string"
    || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(sourceId)
    || ![sessions, daily, rewards].every((list) => Array.isArray(list) && list.every((item) => item && typeof item === "object"))
    || (!sessions.length && !daily.length)) throw new Error("Invalid ChaiGo backup");
  return { sourceId, sessions, daily, rewards };
}

export async function offerGuestImport(user, signal) {
  const open = document.getElementById("guest-import-open");
  const pick = document.getElementById("guest-import-file");
  const file = document.getElementById("guest-backup");
  const note = document.getElementById("guest-transfer-note");
  const decision = localStorage.getItem(importKey);
  if (signal.aborted || (!open && (decision === "done" || decision === "later"))) return;

  let records;
  let readError = false;
  if (decision !== "done") {
    try {
      const saved = await readGuestRecords();
      if (saved.sessions.length || saved.daily.length) records = saved;
    } catch {
      // An unreadable browser store must not block a separate file backup.
      readError = true;
    }
  }
  if (!records && !pick) return;
  const cloud = await window.ChaiGoLearningSync.current();
  if (signal.aborted || cloud?.accountId !== user.userId) return;
  const { imported } = await cloud.guestImportStatus();
  if (imported || signal.aborted) return;

  let dialog;
  function clearControls() {
    if (open) {
      open.hidden = true;
      open.onclick = null;
    }
    if (pick) {
      pick.hidden = true;
      pick.onclick = file.onchange = null;
      file.value = "";
      note.replaceChildren();
    }
  }
  function dismiss() {
    dialog?.close();
    dialog?.remove();
    dialog = null;
  }
  signal.addEventListener("abort", () => { clearControls(); dismiss(); }, { once: true });
  window.addEventListener("storage", (event) => {
    if (event.key === importKey && event.newValue === "done") {
      clearControls();
      dismiss();
    }
  }, { signal });

  function show(data, filename) {
    dismiss();
    dialog = createDialog(user, data, filename);
    const current = dialog;
    const later = dialog.querySelector("#guest-import-later");
    const confirm = dialog.querySelector("#guest-import-confirm");
    const status = dialog.querySelector(".guest-import-status");
    const hint = dialog.querySelector(".guest-import-hint");
    let preview = Boolean(filename);
    const defer = () => {
      if (confirm.disabled) return;
      if (!filename) localStorage.setItem(importKey, "later");
      dismiss();
    };
    later.onclick = defer;
    dialog.oncancel = (event) => { event.preventDefault(); defer(); };

    function showResult(message) {
      clearControls();
      ui.text(current.querySelector("#guest-import-title"), message);
      current.querySelector("#guest-import-note").hidden = true;
      hint.hidden = true;
      status.replaceChildren();
      later.hidden = true;
      confirm.disabled = false;
      ui.text(confirm, "閉じる");
      confirm.onclick = dismiss;
      current.oncancel = dismiss;
      confirm.focus();
    }

    confirm.onclick = async () => {
      if (confirm.disabled || signal.aborted || current !== dialog) return;
      confirm.disabled = later.disabled = true;
      ui.text(status, preview ? "ポイントを確認しています…" : "学習記録を引き継いでいます…");
      try {
        if (!filename && localStorage.getItem(importKey) === "done") return dismiss();
        // File selection is local. Only the explicit preview action sends the
        // answers for grading. It must never consume the account's import.
        const result = preview ? await cloud.previewGuest(data)
          : await cloud.importGuest(filename ? data : { ...data, sourceId: guestSourceId() });
        if (signal.aborted || current !== dialog) return;
        if (preview && !result.imported) {
          if (!Number.isSafeInteger(result.balance) || !Number.isSafeInteger(result.badges)) throw new Error("Invalid preview");
          preview = false;
          ui.text(status, "引き継ぎ後の残高は {0} pt、バッジは {1} 個です。", result.balance, result.badges);
          ui.text(hint, "内容を確認してから「引き継ぐ」を押してください。");
          ui.text(confirm, "引き継ぐ");
          confirm.disabled = later.disabled = false;
          confirm.focus();
          return;
        }
        if (!result.imported) throw new Error("Import failed");
        // A file comes from a different origin. Do not claim this browser's
        // unrelated guest records or replace their source ID.
        if (!filename) localStorage.setItem(importKey, "done");
        if (progressChannel) {
          progressChannel.postMessage("imported");
          progressChannel.dispatchEvent(new MessageEvent("message", { data: "imported" }));
        } else {
          window.dispatchEvent(new Event("chaigo:session-change"));
        }
        showResult("学習記録を引き継ぎました。");
      } catch (error) {
        if (signal.aborted || current !== dialog) return;
        confirm.disabled = later.disabled = false;
        if (error.status === 409 && error.message === "学習記録はすでに引き継ぎ済みです。") {
          ui.text(status, error.message);
          return;
        }
        ui.text(status, filename && error.status === 400
          ? "このファイルの記録を確認できませんでした。元の記録はそのまま残っています。"
          : "引き継げませんでした。この端末の記録は残っています。もう一度お試しください。");
      }
    };
    document.body.append(dialog);
    dialog.showModal();
  }

  if (open && records) {
    open.hidden = false;
    open.onclick = () => show(records);
  }
  if (pick) {
    pick.hidden = false;
    if (readError) ui.text(note, "この端末の学習記録を確認できませんでした。ページを再読み込みしてください。");
    else if (!records) ui.text(note, "ローカルで学習した場合は、元のマイページで書き出したファイルを選んでください。");
    pick.onclick = () => file.click();
    file.onchange = async () => {
      const selected = file.files[0];
      file.value = "";
      if (!selected) return;
      pick.disabled = true;
      note.replaceChildren();
      try {
        const backup = parseBackup(await selected.text());
        if (!signal.aborted && !pick.hidden) show(backup, selected.name);
      } catch {
        if (!signal.aborted) ui.text(note, "ChaiGoで書き出した学習記録ファイル（.json）を選んでください。");
      } finally {
        pick.disabled = false;
      }
    };
  }
  if (records && !localStorage.getItem(importKey)) show(records);
}

function createDialog(user, records, filename) {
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
  if (filename) {
    ui.text(dialog.querySelector("#guest-import-title"), "ファイルの学習記録を引き継ぎますか？");
    ui.text(dialog.querySelector("#guest-import-note"), "「{0}」の記録をアカウントにまとめます。引き継ぎは1回限りです。", filename);
    ui.text(dialog.querySelector(".guest-import-hint"), "「ポイントを確認」で記録を送信して再計算します。この時点では保存されません。");
    ui.text(dialog.querySelector("#guest-import-later"), "キャンセル");
    ui.text(dialog.querySelector("#guest-import-confirm"), "ポイントを確認");
  }
  return dialog;
}
