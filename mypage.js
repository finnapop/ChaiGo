(() => {
  "use strict";
  const ui = window.ChaiGoI18n;

  const { learningStats, radarRatios } = window.ChaiGoMissionProgress;
  const byId = (id) => document.getElementById(id);
  const panel = document.querySelector(".radar-panel");
  const total = document.querySelector(".radar-total");
  const rows = [...panel.querySelectorAll(".radar-list > div")];
  const plot = byId("radar-plot");
  const number = new Intl.NumberFormat("ja-JP");
  const radius = 125;

  // file: pages cannot load ES modules or share their storage with the login site.
  if (location.protocol === "file:") {
    const save = byId("guest-export");
    const note = byId("guest-transfer-note");
    const { readGuestRecords, guestSourceId, dayKey } = window.ChaiGoMissionProgress;
    save.hidden = false;
    ui.text(note, "ローカルの記録は自動で同期されません。書き出したファイルを公式サイトのマイページで選んでください。");
    save.onclick = async () => {
      save.disabled = true;
      try {
        const records = await readGuestRecords();
        if (!records.sessions.length && !records.daily.length) {
          ui.text(note, "書き出せる学習記録がありません。学習したブラウザーで開いてください。");
          return;
        }
        const backup = { format: "chaigo-guest-v1", sourceId: guestSourceId(), ...records };
        const link = document.createElement("a");
        link.href = URL.createObjectURL(new Blob([JSON.stringify(backup)], { type: "application/json" }));
        link.download = "ChaiGo-" + dayKey(Date.now()) + ".json";
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(link.href), 30000);
        ui.text(note, "公式サイトのマイページで「ファイルから引き継ぐ」を選び、{0} を開いてください。ファイルは他の人と共有しないでください。", link.download);
      } catch {
        ui.text(note, "書き出せませんでした。ブラウザーの保存設定を確認してください。");
      } finally {
        save.disabled = false;
      }
    };
  }

  function svg(tag, attributes) {
    const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    return node;
  }

  const axes = rows.map((row, i) => {
    const angle = 2 * Math.PI * i / rows.length;
    const point = (ratio) => [
      210 + Math.sin(angle) * radius * ratio,
      170 - Math.cos(angle) * radius * ratio,
    ];
    return { key: row.dataset.axis, row, point };
  });

  // Draw the grid once. The adjacent definition list supplies the accessible values.
  for (let ring = 5; ring > 0; ring--) {
    plot.append(svg("polygon", {
      points: axes.map(({ point }) => point(ring / 5)).join(" "),
      class: "radar-ring",
    }));
  }
  const labelPositions = [[210, 22], [374, 127], [300, 302], [120, 302], [46, 127]];
  axes.forEach(({ key, row, point }, index) => {
    const [x, y] = point(1);
    const [left, top] = labelPositions[index];
    const label = ui.source(row.querySelector("dt span"));
    const width = 17 * label.length;
    const axis = svg("g", { "data-axis": key });
    const title = svg("text", { x: left, y: top + 6, "text-anchor": "middle" });
    ui.text(title, label);
    axis.append(
      svg("line", { x1: 210, y1: 170, x2: x, y2: y, class: "radar-spoke" }),
      svg("rect", { x: left - width / 2 - 3, y: top, width: width + 6, height: 8, rx: 3 }),
      title,
    );
    plot.append(axis);
  });
  const data = svg("g", { class: "radar-data" });
  plot.append(data);

  function draw(values, ratios) {
    const points = [];
    for (const [index, { key, row, point }] of axes.entries()) {
      const { value, unit } = values[key];
      const cell = row.querySelector("dd");
      cell.classList.toggle("unmeasured", value == null);
      if (value == null) {
        ui.text(cell, key === "grammar" ? "未計測" : "取得不可");
        continue;
      }
      const suffix = document.createElement("small");
      ui.text(suffix, unit);
      cell.replaceChildren(number.format(value), suffix);
      const ratio = ratios[key];
      const [x, y] = point(ratio);
      points.push({ x, y, index, key, ratio });
    }

    data.replaceChildren();
    data.append(svg("polygon", { points: points.map(({ x, y }) => [x, y]).join(" ") }));
    for (const [i, from] of points.entries()) {
      const to = points[(i + 1) % points.length];
      // Bridge unmeasured axes with a dashed edge, without inventing a zero score.
      const gap = (from.index + 1) % axes.length !== to.index;
      data.append(svg("line", {
        x1: from.x, y1: from.y, x2: to.x, y2: to.y, "stroke-dasharray": gap ? "5 6" : "none",
      }));
    }
    if (points.every(({ ratio }) => ratio === 0)) {
      data.append(svg("circle", { cx: 210, cy: 170, r: 4, fill: "white" }));
    }
    for (const { x, y, key, ratio } of points) {
      if (!ratio) continue;
      const r = ratio < 0.1 ? 3.5 : 6;
      data.append(svg("circle", { cx: x, cy: y, r, "data-axis": key }));
    }
  }

  function render({ progress, missingGames = [] }) {
    const { subjects, streak, missions } = learningStats(progress);
    for (const { type } of missingGames) subjects[type] = null;
    const credits = (key) => ({ value: subjects[key], unit: "pt" });

    const currentCount = byId("profile-streak");
    currentCount.textContent = streak.current;
    ui.bind(currentCount.nextSibling, () => " " + ui.t(streak.current === 1 ? "oneDayStreak" : "日連続"));
    byId("profile-balance").textContent = number.format(progress.balance);
    byId("profile-stats").hidden = Boolean(progress.temporary);
    byId("radar-earned").textContent = number.format(progress.earned);
    ui.text(byId("radar-streak-note"), "連続チェックイン（最長{0}日）", streak.longest);
    ui.text(byId("radar-mission-note"), "直近{0}日間のミッションクリア率", missions.days);
    ui.text(byId("radar-grammar-note"), subjects.grammar == null
      ? "文法ゲームで全問正解しよう" : "文法ゲームで獲得");
    draw({
      tone: credits("tone"),
      pinyin: credits("pinyin"),
      grammar: credits("grammar"),
      streak: { value: streak.current, unit: streak.current === 1 ? "oneDay" : "日" },
      missions: { value: missions.percent, unit: "%" },
    }, radarRatios({ subjects, streak, missions }));
    ui.text(byId("radar-status"), missingGames.length || progress.temporary
      ? "一部の記録を読み込めなかったため、確認できたデータを表示しています。" : "");
    panel.hidden = total.hidden = false;
  }

  function clear(message = "学習データを読み込んでいます…") {
    byId("profile-stats").hidden = panel.hidden = total.hidden = true;
    ui.text(byId("radar-status"), message);
  }

  window.ChaiGoProfile = { render, clear };
})();
