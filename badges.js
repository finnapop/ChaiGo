(() => {
  "use strict";
  const ui = window.ChaiGoI18n;

  const {
    BADGES, gameSources, progressChannel, loadProgress, shiftDay,
  } = window.ChaiGoMissionProgress;
  const collection = document.getElementById("badges");
  const list = document.getElementById("badge-list");
  const status = document.getElementById("badge-status");
  const partners = BADGES.filter((badge) => badge.partnerId);

  function element(tag, className, text) {
    const item = document.createElement(tag);
    item.className = className;
    if (text !== undefined) ui.text(item, text);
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
        const state = equipped ? "（装備中）" : owned ? "（取得済み）" : collection ? "（未取得）" : "";
        const title = () => ui.t(badge.title) + ui.t(state);
        ui.attr(label, "title", title);
        ui.attr(radio, "aria-label", title);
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
      const heading = element("h3", "badge-name", badge.title);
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
        ui.text(button, !progress ? "…" : collection ? "🔒 未取得" : "取得済み");
        button.disabled = true;
        button.removeAttribute("aria-label");
        return;
      }
      ui.text(state, equipped ? "✓ 装備中" : owned ? "取得済み" : `${item.cost} pt`);
      const shortfall = item.cost - (progress?.balance ?? 0);
      let label = "交換する";
      if (equipped) label = "外す";
      else if (owned) label = "装備する";
      else if (locked) label = "🔒 未取得";
      else if (progress?.temporary) label = "保存不可";
      else if (shortfall > 0) label = () => ui.t("あと {0} pt", shortfall);
      ui.text(button, label);
      button.disabled = !progress || busy || progress.temporary || locked || (!owned && shortfall > 0);
      ui.attr(button, "aria-label", () => `${ui.t(item.title)} ${ui.t(label)}`);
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
      ui.text(status, "先にバッジショップで交換してください。");
      return;
    }
    const worn = BADGES.find(({ id }) => id === progress.equipped);
    ui.text(status, worn ? () => ui.t("{0}を装備しました。", ui.t(worn.title)) : "バッジを外しました。");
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
  let rolloverTimer;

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
        window.ChaiGoProfile.render(result);
        clearTimeout(rolloverTimer);
        const untilMidnight = Date.parse(shiftDay(progress.today, 1) + "T00:00:00+09:00") - Date.now();
        rolloverTimer = setTimeout(() => refresh(), untilMidnight > 0 ? untilMidnight : 60000);
        document.getElementById("badge-count").textContent = `${progress.badges.size} / ${BADGES.length}`;
        ui.text(document.querySelector(".badge-footnote"), cloud
          ? "バッジとポイントはLINEアカウントに保存されます。"
          : "バッジとポイントはこのブラウザーに保存されます。");
        if (status.classList.contains("is-error")) {
          status.textContent = "";
          status.classList.remove("is-error");
        }
        if (progress.temporary) ui.text(status, "ブラウザーの保存設定を確認してください。");
        else if (action?.type === "equip") equipFeedback(progress);
      } catch {
        if (version !== sessionVersion) return;
        window.ChaiGoProfile.clear("学習データを読み込めませんでした。「記録を更新」で再読み込みできます。");
        status.classList.add("is-error");
        ui.text(status, "バッジの読み込み・保存ができませんでした。ページを再読み込みしてください。");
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
    clearTimeout(rolloverTimer);
    window.ChaiGoProfile.clear();
    document.getElementById("badge-count").textContent = "";
    render(undefined, false);
    refresh();
  });
  document.getElementById("refresh-records").addEventListener("click", () => refresh());
  window.ChaiGoLearningSync?.watchLine(() => refresh());
  progressChannel?.addEventListener("message", () => refresh());
  window.addEventListener("pageshow", (event) => { if (event.persisted) refresh(); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
  window.addEventListener("storage", (event) => {
    if (!event.key || gameSources.some(({ storageKey }) => event.key === storageKey)) refresh();
  });
  refresh();
})();
