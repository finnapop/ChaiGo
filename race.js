(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const { BADGES, STAGE_POINTS, DAILY_GAME_LIMIT, STREAK_BONUSES, gameSources, progressChannel, loadProgress } = window.ChaiGoMissionProgress;
  const { speed, practice, standings, position, weekStart, WEEK } = window.ChaiGoRace;
  const partners = new Map(BADGES.filter((badge) => badge.partnerId).map((badge) => [badge.partnerId, badge]));
  const partnerIds = [...partners.keys()];
  const number = new Intl.NumberFormat("ja-JP");
  const partnerKey = "chaigo.vtubers.partner";
  const stadium = $("stadium");
  const clock = $("clock");
  const room = $("room");
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  let selected = partnerIds[0];
  let points = 0;
  let localGained = 0;
  let cloud;
  let progressRequest = 0;
  let runners = [];
  let lanes = [];
  let frame;
  let mode = "practice";

  document.querySelectorAll("[data-points]").forEach((node) => { node.textContent = STAGE_POINTS; });
  $("limit").textContent = DAILY_GAME_LIMIT;
  $("bonus").textContent = [...STREAK_BONUSES].map(([days, pt]) => `${days}日連続 ＋${pt} pt`).join(" / ");

  try {
    const saved = localStorage.getItem(partnerKey);
    if (partners.has(saved)) selected = saved;
  } catch {
    // Partner selection also works without persistent storage.
  }
  // Frame the runner's face and shoulders in the circular picker.
  const portraitSprite = $("lane").content.querySelector(".sprite").cloneNode(true);
  portraitSprite.setAttribute("viewBox", "9 -7 86 86");
  portraitSprite.setAttribute("aria-hidden", "true");
  function createPortrait(partnerId) {
    const portrait = document.createElement("span");
    portrait.className = "character";
    portrait.dataset.id = partnerId;
    portrait.style.backgroundColor = partners.get(partnerId).color;
    portrait.append(portraitSprite.cloneNode(true));
    return portrait;
  }
  for (const [partnerId, partner] of partners) {
    const label = document.createElement("label");
    const radio = document.createElement("input");
    radio.type = "radio";
    radio.name = "partner";
    radio.value = partnerId;
    radio.checked = selected === partnerId;
    radio.setAttribute("aria-label", partner.name);
    label.title = partner.name;
    label.append(radio, createPortrait(partnerId));
    $("partners").append(label);
  }

  function showStats(total) {
    $("earned").textContent = number.format(total);
    $("speed").textContent = speed(total).toFixed(2);
  }

  function drawLanes(roster) {
    runners = standings(roster);
    lanes = runners.map(({ partnerId, mine, cpu, points, rank, time, bib }) => {
      const row = $("lane").content.firstElementChild.cloneNode(true);
      row.dataset.id = partnerId;
      row.classList.toggle("mine", Boolean(mine));
      row.style.setProperty("--step", `${440 / speed(points)}ms`);
      row.querySelector(".bib b").textContent = partners.get(partnerId).name;
      row.querySelector(".bib small").textContent = mine ? "YOU" : cpu ? "CPU" : bib ? "#" + bib : "";
      row.querySelector(".points").textContent = number.format(points) + " pt";
      const placing = row.querySelector(".placing");
      placing.querySelector("b").textContent = rank + "位";
      placing.querySelector("span").textContent = (time / 1000).toFixed(3) + " 秒";
      return { row, placing, sprite: row.querySelector(".runner") };
    });
    $("lanes").replaceChildren(...lanes.map(({ row }) => row));
    showStats(mode === "replay" ? points : runners.find((runner) => runner.mine).points);
  }

  function preview() {
    const count = Number($("count").querySelector(":checked").value);
    drawLanes(practice(partnerIds, selected, points, count));
  }

  $("partners").addEventListener("change", (event) => {
    selected = event.target.value;
    try {
      localStorage.setItem(partnerKey, selected);
    } catch {
      // Keep this page's selection.
    }
    preview();
    if (cloud) refreshWeekly();
    else if (!weekly) renderWeekly();
  });
  $("count").addEventListener("change", preview);

  async function refreshProgress() {
    const request = ++progressRequest;
    try {
      const account = await window.ChaiGoLearningSync.current();
      const { progress, missingGames } = await loadProgress(account, undefined, { includeDaily: false, includeHistory: false });
      if (request !== progressRequest) return;
      cloud = account;
      points = progress.earned;
      if (!account) {
        const monday = window.ChaiGoMissionProgress.dayKey(weekStart(Date.now()));
        localGained = [...progress.activities.values()].reduce((sum, entry) =>
          entry.day >= monday && entry.points > 0 ? sum + entry.points : sum, 0);
      }
      if (progress.changed) progressChannel?.postMessage("updated");
      $("notice").hidden = !missingGames.length && !progress.temporary;
      $("notice").textContent = "一部の記録を読み込めなかったため、確認できたポイントで走ります。";
    } catch {
      if (request !== progressRequest) return;
      $("notice").hidden = false;
      $("notice").textContent = "ポイントを読み込めませんでした。再読み込みするか、0 pt で練習できます。";
      points = localGained = 0;
    }
    $("start").disabled = false;
    $("friends").disabled = false;
    // Keep the starting lineup and points fixed through the finish.
    if (stadium.dataset.state === "ready") drawLanes(runners.map((runner) => runner.mine ? { ...runner, points } : runner));
    refreshWeekly();
  }

  function showClock(ms) {
    clock.textContent = "00:" + (ms / 1000).toFixed(2).padStart(5, "0");
  }

  function reset() {
    cancelAnimationFrame(frame);
    $("skip").onclick = null;
    stadium.dataset.state = "ready";
    mode = "practice";
    $("race-label").textContent = "100 m";
    $("setup").hidden = false;
    $("race-status").hidden = $("countdown").hidden = true;
    $("replay").disabled = false;
    showClock(0);
    preview();
  }

  function start(startIn = 2400) {
    if (stadium.dataset.state !== "ready") return;
    const startTime = performance.now() + startIn;
    const endTime = Math.max(...runners.map((runner) => runner.time));
    const mine = runners.find((runner) => runner.mine);
    const name = partners.get(mine.partnerId).name;
    const countdown = $("countdown");
    stadium.dataset.state = "countdown";
    $("replay").disabled = true;
    $("setup").hidden = true;
    $("race-status").hidden = $("skip").hidden = false;
    $("reset").hidden = $("again").hidden = true;
    $("announcement").textContent = name + "、位置について！";
    $("skip").focus({ preventScroll: true });
    stadium.scrollIntoView({ block: "nearest" });

    function tick(now) {
      const elapsed = now - startTime;
      if (elapsed < 0) {
        const digit = Math.ceil(-elapsed / (mode === "practice" ? 800 : 1000)).toString();
        if (countdown.textContent !== digit) countdown.textContent = digit;
        countdown.hidden = false;
        countdown.classList.remove("go");
      } else {
        if (stadium.dataset.state === "countdown") {
          stadium.dataset.state = "running";
          countdown.textContent = "GO!";
          countdown.classList.add("go");
          $("announcement").textContent = name + "、がんばれ！";
          for (const { row } of lanes) row.classList.add("running");
        }
        countdown.hidden = elapsed > 450;
        showClock(Math.min(elapsed, endTime));
        runners.forEach((runner, index) => {
          const { row, sprite, placing } = lanes[index];
          if (!placing.hidden) return;
          if (elapsed >= runner.time) {
            sprite.style.transform = "translateX(100%)";
            row.classList.remove("running");
            row.classList.toggle("winner", runner.rank === 1);
            placing.hidden = false;
          } else if (!reducedMotion.matches) {
            sprite.style.transform = `translateX(${position(runner, elapsed) * 100}%)`;
          }
        });
        if (elapsed >= endTime) {
          stadium.dataset.state = "finished";
          $("replay").disabled = false;
          $("announcement").textContent = `${name}は${runners.length}人中${mine.rank}位！ ${(mine.time / 1000).toFixed(3)} 秒`;
          $("skip").hidden = true;
          $("again").hidden = mode !== "practice";
          $("reset").hidden = false;
          $(mode === "practice" ? "again" : "reset").focus({ preventScroll: true });
          return;
        }
      }
      frame = requestAnimationFrame(tick);
    }
    $("skip").onclick = () => {
      cancelAnimationFrame(frame);
      tick(startTime + endTime + 1);
    };
    tick(performance.now());
  }

  $("start").addEventListener("click", () => start());
  $("reset").addEventListener("click", () => {
    reset();
    $("start").focus({ preventScroll: true });
  });
  $("again").addEventListener("click", () => {
    reset();
    start();
  });

  const dateLabel = new Intl.DateTimeFormat("ja-JP", { timeZone: "Asia/Tokyo", month: "numeric", day: "numeric" });
  let weekly;
  let showLast = false;
  let weeklyRequest = 0;
  let weeklyTimer;
  let loading = false;
  let syncedPartner;

  function weeklyRow({ place, partnerId, mine, bib, gained, points, rank, time }) {
    const row = document.createElement("tr");
    row.classList.toggle("mine", mine);
    const medal = document.createElement("span");
    medal.className = "weekly-place";
    medal.dataset.place = place ?? "";
    medal.textContent = place ?? "—";
    row.insertCell().append(medal);

    const runner = document.createElement("span");
    runner.className = "weekly-runner";
    const tag = document.createElement("span");
    tag.className = "runner-tag";
    tag.textContent = mine ? "YOU" : "#" + bib;
    runner.append(createPortrait(partnerId), partners.get(partnerId).name, tag);
    row.insertCell().append(runner);
    function value(text, unit) {
      const small = document.createElement("small");
      small.textContent = unit;
      row.insertCell().append(text, small);
    }
    value("+" + number.format(gained), "pt");
    value(number.format(points), "pt");
    if (showLast) value(rank + "位", (time / 1000).toFixed(3) + "秒");
    return row;
  }

  function renderWeekly() {
    const board = showLast ? weekly?.last : weekly?.current;
    const week = board?.week ?? weekStart(Date.now()) - (showLast ? WEEK : 0);
    const period = dateLabel.format(week) + " 〜 " + dateLabel.format(week + WEEK - 1);
    $("weekly-period").textContent = period + (board ? "　" + number.format(board.total) + "人参加" : "");
    $("weekly-current").setAttribute("aria-pressed", String(!showLast));
    $("weekly-last").setAttribute("aria-pressed", String(showLast));
    $("heat-result").hidden = !showLast;
    $("weekly-login").hidden = Boolean(cloud);
    $("weekly-login").href = $("lineLogin").href;
    $("replay").hidden = !board?.replay;
    $("weekly-retry").hidden = Boolean(board) || weekly === undefined || location.protocol === "file:";
    const rows = board ? [...board.rows] : [];
    let status;
    if (weekly === undefined) {
      status = "ランキングを読み込んでいます…";
    } else if (!board) {
      status = "ランキングに接続できませんでした。";
      if (!cloud && !showLast) {
        rows.push({ partnerId: selected, mine: true, points, gained: localGained });
        status = "この端末の記録を表示中。週間レースへの参加にはLINEログインが必要です。";
      }
    } else if (!board.total) {
      status = showLast ? "先週は参加者がいませんでした。" : "今週の最初のランナーになろう！";
    } else if (showLast) {
      status = "1組3〜5人。3人未満のときはCPUが参加します。";
    } else if (!cloud) {
      status = "LINEでログインして、今週のレースに参加しよう！";
    } else {
      status = rows.some((row) => row.mine) ? "今週のレースにエントリー済み！" : "今週の最初のポイントを獲得しよう！";
    }
    if (board?.total > 10) status += rows.length > 10 ? " 上位10人と自分の順位を表示しています。" : " 上位10人を表示しています。";
    $("weekly-status").textContent = status;
    $("weekly-rows").replaceChildren(...rows.map(weeklyRow));
  }

  // Coalesce partner changes during a request so the latest choice is saved last.
  async function refreshWeekly() {
    const request = ++weeklyRequest;
    if (loading) return;
    loading = true;
    clearTimeout(weeklyTimer);
    $("weekly-retry").disabled = true;
    try {
      let data;
      if (cloud) {
        const partner = selected;
        const account = cloud;
        data = await account.weekly(syncedPartner === partner ? undefined : partner);
        if (account === cloud) syncedPartner = partner;
      } else if (location.protocol !== "file:") {
        const response = await fetch("/api/auth/weekly-race", { cache: "no-store" });
        if (response.ok) data = await response.json();
      }
      if (request === weeklyRequest) weekly = data?.current && data?.last ? data : null;
    } catch {
      syncedPartner = undefined;
      if (request === weeklyRequest) weekly = null;
    } finally {
      loading = false;
      $("weekly-retry").disabled = false;
    }
    if (request !== weeklyRequest) return refreshWeekly();
    renderWeekly();
    const now = weekly?.now ?? Date.now();
    weeklyTimer = setTimeout(refreshProgress, weekStart(now) + WEEK - now + 1000);
  }

  $("weekly-current").addEventListener("click", () => { showLast = false; renderWeekly(); });
  $("weekly-last").addEventListener("click", () => { showLast = true; renderWeekly(); });
  $("weekly-retry").addEventListener("click", refreshWeekly);
  $("replay").addEventListener("click", () => {
    if (!weekly?.last.replay || $("replay").disabled) return;
    reset();
    mode = "replay";
    $("race-label").textContent = "先週のリプレイ";
    drawLanes(weekly.last.replay);
    start(3000);
  });

  let roomCode;
  let pollTimer;
  let roomRequest = 0;
  let busy = false;

  function closeRoom() {
    ++roomRequest;
    clearTimeout(pollTimer);
    roomCode = undefined;
    busy = false;
    room.close();
  }

  function showLobby(roster) {
    $("room-intro").hidden = $("room-entry").hidden = true;
    $("lobby").hidden = false;
    $("leave").textContent = "退室する";
    $("room-code").textContent = roomCode;
    $("members").replaceChildren(...roster.map(({ mine, partnerId, points }, index) => {
      const item = document.createElement("li");
      item.classList.toggle("mine", mine);
      item.textContent = (index === 0 ? "ホスト · " : "") + partners.get(partnerId).name;
      if (mine) {
        const tag = document.createElement("small");
        tag.textContent = "YOU";
        item.append(" ", tag);
      }
      item.append(" · " + number.format(points) + " pt");
      return item;
    }));
    const host = roster[0].mine;
    const waiting = roster.length + " / 5人　" + (roster.length < 3
      ? "あと" + (3 - roster.length) + "人でスタートできます。"
      : host ? "スタートできます！" : "ホストのスタートを待っています。");
    if ($("waiting").textContent !== waiting) $("waiting").textContent = waiting;
    $("launch").hidden = !host || roster.length < 3;
  }

  async function roomAction(type) {
    if (!cloud || busy) return;
    const request = ++roomRequest;
    clearTimeout(pollTimer);
    const action = { type, code: roomCode };
    if (type === "join") action.code = $("code").value.toUpperCase();
    if (type === "join" || type === "create") action.partnerId = selected;
    const buttons = room.querySelectorAll("button");
    if (type !== "status") {
      busy = true;
      buttons.forEach((button) => { button.disabled = true; });
    }
    try {
      const data = await cloud.race(action);
      if (request !== roomRequest) return;
      $("room-error").textContent = "";
      if (data.left) {
        closeRoom();
        return;
      }
      if (data.startIn !== null) {
        closeRoom();
        mode = "friends";
        drawLanes(data.runners);
        start(data.startIn);
        return;
      }
      roomCode = data.code;
      showLobby(data.runners);
    } catch (error) {
      if (request !== roomRequest) return;
      $("room-error").textContent = error.message;
      if (type === "leave" || error.status === 404) {
        roomCode = undefined;
        $("lobby").hidden = true;
        $("room-entry").hidden = $("room-intro").hidden = false;
        $("leave").textContent = "閉じる";
      }
    } finally {
      if (request === roomRequest) {
        busy = false;
        buttons.forEach((button) => { button.disabled = false; });
        if (roomCode) pollTimer = setTimeout(() => roomAction("status"), 1400);
      }
    }
  }

  $("friends").addEventListener("click", () => {
    $("room-error").textContent = "";
    $("leave").textContent = "閉じる";
    $("room-intro").hidden = false;
    $("lobby").hidden = true;
    $("login-prompt").hidden = Boolean(cloud);
    $("room-login").href = $("lineLogin").href;
    $("room-entry").hidden = !cloud;
    room.querySelectorAll("button").forEach((button) => { button.disabled = false; });
    room.showModal();
  });
  $("create").addEventListener("click", () => roomAction("create"));
  $("launch").addEventListener("click", () => roomAction("start"));
  $("join-form").addEventListener("submit", (event) => {
    event.preventDefault();
    roomAction("join");
  });
  $("leave").addEventListener("click", () => roomCode ? roomAction("leave") : closeRoom());
  room.addEventListener("cancel", (event) => {
    event.preventDefault();
    $("leave").click();
  });

  window.addEventListener("chaigo:session-change", () => {
    closeRoom();
    points = localGained = 0;
    cloud = undefined;
    weekly = syncedPartner = undefined;
    ++weeklyRequest;
    renderWeekly();
    reset();
    $("friends").disabled = $("start").disabled = true;
    refreshProgress();
  });
  progressChannel?.addEventListener("message", refreshProgress);
  window.addEventListener("storage", (event) => {
    if (!event.key || gameSources.some(({ storageKey }) => storageKey === event.key)) refreshProgress();
  });
  window.addEventListener("pageshow", (event) => { if (event.persisted) refreshProgress(); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshProgress(); });

  $("friends").disabled = true;
  preview();
  refreshProgress();
})();
