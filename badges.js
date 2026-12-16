(() => {
  "use strict";

  const {
    BADGES, checkinStreaks, gameSources, progressChannel, loadProgress,
  } = window.ChaiGoMissionProgress;
  const collection = document.getElementById("badges");
  const list = document.getElementById("badge-list");
  const status = document.getElementById("badge-status");
  const partners = BADGES.filter((badge) => badge.partnerId);

  function element(tag, className, text) {
    const item = document.createElement(tag);
    item.className = className;
    if (text !== undefined) item.textContent = text;
    return item;
  }

  function createPartnerOptions(card, onSelect) {
    const heading = element("h3", "badge-name", "チャイ語娘バッジ");
    heading.id = "partner-badges-title";
    const group = element("div", "badge-portraits");
    group.setAttribute("role", "radiogroup");
    group.setAttribute("aria-labelledby", heading.id);
    card.classList.add("badge-card--featured");
    card.append(heading, group);

    const options = partners.map((badge) => {
      const label = element("label", "badge-portrait");
      label.id = `badge-${badge.id}`;
      const radio = document.createElement("input");
      radio.type = "radio";
      radio.name = "partner-badge";
      radio.value = badge.id;
      radio.disabled = true;
      radio.addEventListener("change", () => onSelect(badge));
      const artwork = element("span", "badge-art");
      artwork.style.backgroundColor = badge.color;
      const portrait = document.createElement("img");
      portrait.src = badge.image;
      portrait.alt = "";
      artwork.append(portrait);
      label.append(radio, artwork);
      group.append(label);
      return { badge, label, radio };
    });

    return (progress, busy) => {
      const available = [];
      for (const option of options) {
        const { badge, label, radio } = option;
        const owned = Boolean(progress?.badges.has(badge.id));
        const equipped = progress?.equipped === badge.id;
        const selectable = progress && (collection ? owned : !owned);
        if (selectable) available.push(option);
        radio.disabled = busy || !selectable;
        label.classList.toggle("is-unavailable", !selectable);
        label.classList.toggle("has-badge", collection ? equipped : owned);
        label.title = badge.title + (equipped ? "（装備中）" : owned ? "（取得済み）" : collection ? "（未取得）" : "");
        radio.setAttribute("aria-label", label.title);
      }
      const selected = available.find(({ radio }) => radio.checked)
        ?? available.find(({ badge }) => badge.id === progress.equipped)
        ?? available[0];
      for (const option of options) option.radio.checked = option === selected;
      return selected?.badge;
    };
  }

  function createCard(badge, onEquip, onExchange) {
    const card = element("li", "badge-card");
    const state = element("span", "badge-state");
    const button = element("button", "btn badge-action");
    button.type = "button";
    button.disabled = true;
    let progress;
    let busy;
    let selected;
    let renderOptions;

    if (badge) {
      card.id = `badge-${badge.id}`;
      const artwork = element("span", "badge-art", badge.icon);
      artwork.setAttribute("aria-hidden", "true");
      artwork.style.backgroundColor = badge.color;
      const heading = element("h3", "badge-name", badge.title.replace(/バッジ$/, ""));
      heading.append(document.createElement("wbr"), "バッジ");
      card.append(artwork, heading);
    } else {
      renderOptions = createPartnerOptions(card, select);
    }

    button.addEventListener("click", () => {
      if (progress.badges.has(selected.id)) {
        onEquip(progress.equipped === selected.id ? null : selected.id);
      } else {
        onExchange(selected);
      }
    });
    card.append(state, button);
    list.append(card);

    function select(item) {
      selected = item;
      const owned = Boolean(item && progress?.badges.has(item.id));
      const equipped = owned && progress.equipped === item.id;
      const locked = Boolean(collection) && !owned;
      card.classList.toggle("is-owned", owned);
      card.classList.toggle("is-equipped", equipped);
      card.classList.toggle("is-locked", locked);
      if (!item) {
        state.textContent = `${partners[0].cost} pt`;
        button.textContent = !progress ? "…" : collection ? "🔒 未取得" : "取得済み";
        button.disabled = true;
        button.removeAttribute("aria-label");
        return;
      }
      state.textContent = equipped ? "✓ 装備中" : owned ? "取得済み" : `${item.cost} pt`;
      const shortfall = item.cost - (progress?.balance ?? 0);
      let label = "交換する";
      if (equipped) label = "外す";
      else if (owned) label = "装備する";
      else if (locked) label = "🔒 未取得";
      else if (progress?.temporary) label = "保存不可";
      else if (shortfall > 0) label = `あと ${shortfall} pt`;
      button.textContent = label;
      button.disabled = !progress || busy || progress.temporary || locked || (!owned && shortfall > 0);
      button.setAttribute("aria-label", `${item.title}　${label}`);
    }

    return (current, pending) => {
      progress = current;
      busy = pending;
      select(renderOptions ? renderOptions(progress, busy) : badge);
    };
  }

  function createGallery(onEquip, onExchange) {
    const cards = BADGES.filter((badge) => !badge.partnerId)
      .map((badge) => createCard(badge, onEquip, onExchange));
    cards.push(createCard(null, onEquip, onExchange));
    return (progress, busy) => {
      for (const render of cards) render(progress, busy);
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
