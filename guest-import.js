const ui = window.ChaiGoI18n;
const { readGuestRecords, guestSourceId, progressChannel, BADGES } = window.ChaiGoMissionProgress;
const importKey = "chaigo.guest-import";

export async function offerGuestImport(user, signal) {
  const open = document.getElementById("guest-import-open");
  const decision = localStorage.getItem(importKey);
  if (signal.aborted || decision === "done" || (!open && decision === "later")) return;

  const records = await readGuestRecords();
  if (!records.sessions.length && !records.daily.length) return;
  const cloud = await window.ChaiGoLearningSync.current();
  if (signal.aborted || cloud?.accountId !== user.userId) return;
  const { imported } = await cloud.guestImportStatus();
  if (imported || signal.aborted || localStorage.getItem(importKey) === "done") return;

  let dialog;
  function clearControls() {
    if (open) {
      open.hidden = true;
      open.onclick = null;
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

  function show() {
    dismiss();
    dialog = createDialog(user, records);
    const current = dialog;
    const later = dialog.querySelector("#guest-import-later");
    const confirm = dialog.querySelector("#guest-import-confirm");
    const status = dialog.querySelector(".guest-import-status");
    const hint = dialog.querySelector(".guest-import-hint");
    const defer = () => {
      if (confirm.disabled) return;
      localStorage.setItem(importKey, "later");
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
      ui.text(status, "学習記録を引き継いでいます…");
      try {
        if (localStorage.getItem(importKey) === "done") return dismiss();
        const result = await cloud.importGuest({ ...records, sourceId: guestSourceId() });
        if (signal.aborted || current !== dialog) return;
        if (!result.imported) throw new Error("Import failed");
        localStorage.setItem(importKey, "done");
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
        ui.text(status, "引き継げませんでした。この端末の記録は残っています。もう一度お試しください。");
      }
    };
    document.body.append(dialog);
    dialog.showModal();
  }

  if (open) {
    open.hidden = false;
    open.onclick = show;
  }
  if (!localStorage.getItem(importKey)) show();
}

function createDialog(user, records) {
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
  return dialog;
}
