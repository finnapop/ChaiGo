(() => {
  "use strict";

  const {
    BADGES, checkinStreaks, gameSources, progressChannel, loadProgress,
  } = window.ChaiGoMissionProgress;
  const collection = document.getElementById("badges");
  const list = document.getElementById("badge-list");
  const partnerList = document.getElementById("partner-badge-list");
  const partnerCount = document.getElementById("partner-badge-count");
  const partnerBadges = BADGES.filter((badge) => badge.partnerId);
  const status = document.getElementById("badge-status");

  function element(tag, className, text) {
    const item = document.createElement(tag);
    item.className = className;
    if (text !== undefined) item.textContent = text;
    return item;
  }

  function createGallery(onEquip, onExchange) {
    const cards = BADGES.map((badge) => {
      const card = element("li", "badge-card");
      card.id = `badge-${badge.id}`;
      const artwork = element("span", "badge-art", badge.icon);
      artwork.setAttribute("aria-hidden", "true");
      artwork.style.backgroundColor = badge.color;
      if (badge.partnerId) {
        artwork.classList.add("partner-icon");
        artwork.style.backgroundImage = `url("${badge.image}")`;
        card.style.setProperty("--partner-color", badge.color);
      }

      const heading = element("h4", "badge-name", badge.title.replace(/バッジ$/, ""));
      heading.append(document.createElement("wbr"), "バッジ");
      const state = element("span", "badge-state");
      const button = element("button", "btn badge-action");
      button.type = "button";
      button.disabled = true;
      button.addEventListener("click", () => {
        if (card.classList.contains("is-owned")) {
          onEquip(card.classList.contains("is-equipped") ? null : badge.id);
        } else {
          onExchange(badge);
        }
      });
      card.append(artwork, heading, state, button);
      (badge.partnerId ? partnerList : list).append(card);
      return { badge, card, state, button };
    });

    return (progress, busy) => {
      const collected = partnerBadges.filter((badge) => progress?.badges.has(badge.id)).length;
      partnerCount.textContent = progress
        ? `${collected} / ${partnerBadges.length}${collected === partnerBadges.length ? "　コンプリート！" : ""}`
        : "";
      for (const { badge, card, state, button } of cards) {
        const owned = Boolean(progress?.badges.has(badge.id));
        const equipped = progress?.equipped === badge.id;
        const locked = Boolean(collection) && !owned;
        card.classList.toggle("is-owned", owned);
        card.classList.toggle("is-equipped", equipped);
        card.classList.toggle("is-locked", locked);
        state.textContent = equipped ? "✓ 装備中" : owned ? "取得済み" : `${badge.cost} pt`;
        const shortfall = badge.cost - (progress?.balance ?? 0);
        let label = "交換する";
        if (equipped) label = "外す";
        else if (owned) label = badge.partnerId ? "推しにする" : "装備する";
        else if (locked) label = "🔒 未取得";
        else if (progress?.temporary) label = "保存不可";
        else if (shortfall > 0) label = `あと ${shortfall} pt`;
        button.textContent = label;
        button.disabled = !progress || busy || progress.temporary || locked || (!owned && shortfall > 0);
        button.setAttribute("aria-label", `${badge.title}　${label}`);
      }
    };
  }

  function equipFeedback(progress) {
    if (progress.outcome === "not-owned") {
      status.textContent = "先にバッジショップで交換してください。";
      return;
    }
    const worn = BADGES.find(({ id }) => id === progress.equipped);
    status.textContent = worn ? `${worn.title}を装備しました。` : "バッジを外しました。";
    window.dispatchEvent(new Event("chaigo:badge-change"));
  }

  window.ChaiGoBadgeGallery = { createGallery, equipFeedback };
  progressChannel?.addEventListener("message", ({ data }) => {
    if (data === "equipped" || data === "redeemed") status.textContent = "";
  });
  if (!collection) return;

  const render = createGallery((id) => refresh({ type: "equip", id }));
  let queue = Promise.resolve();
  let progress;
  let progressCloud;
  let sessionVersion = 0;

  function refresh(action) {
    const version = sessionVersion;
    const actionCloud = progressCloud;
    if (action?.type === "equip") render(progress, true);
    queue = queue.then(async () => {
      try {
        if (version !== sessionVersion) return;
        const cloud = action ? actionCloud : await window.ChaiGoLearningSync?.current();
        if (action) await window.ChaiGoLearningSync?.assertAccount(cloud?.accountId ?? null);
        const result = await loadProgress(cloud, action, { includeDaily: false, includeHistory: false });
        if (version !== sessionVersion) return;
        progress = result.progress;
        progressCloud = cloud;
        if (progress.changed) progressChannel?.postMessage(progress.outcome ?? "updated");
        const days = new Set([...progress.activities.values()]
          .filter((entry) => entry.type === "checkin").map((entry) => entry.day));
        document.getElementById("profile-streak").textContent = checkinStreaks(days, progress.today).current;
        document.getElementById("profile-balance").textContent = progress.balance.toLocaleString("ja-JP");
        document.getElementById("profile-stats").hidden = progress.temporary;
        document.getElementById("badge-count").textContent = `${progress.badges.size} / ${BADGES.length}`;
        document.querySelector(".badge-footnote").textContent = cloud
          ? "バッジとポイントはLINEアカウントに保存されます。"
          : "バッジとポイントはこのブラウザーに保存されます。";
        if (progress.temporary) status.textContent = "ブラウザーの保存設定を確認してください。";
        else if (action?.type === "equip") equipFeedback(progress);
      } catch {
        if (version !== sessionVersion) return;
        status.textContent = "バッジの読み込み・保存ができませんでした。ページを再読み込みしてください。";
      } finally {
        render(progress, false);
      }
    });
  }

  window.addEventListener("chaigo:session-change", () => {
    sessionVersion++;
    progress = undefined;
    progressCloud = undefined;
    status.textContent = "";
    document.getElementById("profile-stats").hidden = true;
    document.getElementById("badge-count").textContent = "";
    render(undefined, false);
    refresh();
  });
  progressChannel?.addEventListener("message", () => refresh());
  window.addEventListener("pageshow", (event) => { if (event.persisted) refresh(); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
  window.addEventListener("storage", (event) => {
    if (!event.key || gameSources.some(({ storageKey }) => event.key === storageKey)) refresh();
  });
  refresh();
})();
