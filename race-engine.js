(() => {
  "use strict";

  const { dayKey, learningStats, radarRatios, weekStart, WEEK } = typeof module === "object" && module.exports
    ? require("./mission-progress.js") : window.ChaiGoMissionProgress;

  const DAY = 86400000;
  const dayStart = (now) => Date.parse(dayKey(now) + "T00:00:00+09:00");

  // Each theme puts a different radar axis first. The weights sum to 100.
  const weights = {
    tone:     { tone: 40, pinyin: 25, grammar: 10, streak: 15, missions: 10 },
    pinyin:   { tone: 15, pinyin: 40, grammar: 25, streak: 10, missions: 10 },
    grammar:  { tone: 10, pinyin: 15, grammar: 40, streak: 10, missions: 25 },
    streak:   { tone: 25, pinyin: 10, grammar: 10, streak: 40, missions: 15 },
    missions: { tone: 10, pinyin: 10, grammar: 15, streak: 25, missions: 40 },
  };
  const themes = Object.keys(weights);
  const weeklyTheme = (week) => themes[Math.floor(weekStart(week) / WEEK) % themes.length];
  const nextTheme = (theme) => themes[(themes.indexOf(theme) + 1) % themes.length];
  const boosts = {
    panda: { tone: 20 },
    tea: { pinyin: 20 },
    lantern: { grammar: 20 },
    scooter: { streak: 20 },
    dumpling: { missions: 20 },
    master: { tone: 5, pinyin: 5, grammar: 5, streak: 5, missions: 5 },
    chaigo: { tone: 15, streak: 10 },
    huahua: { pinyin: 15, tone: 10 },
    xiaoyin: { grammar: 15, pinyin: 10 },
    caomei: { missions: 15, grammar: 10 },
    leijiang: { streak: 15, missions: 10 },
  };

  function profile(activities, today = dayKey(Date.now()), subjectTotals) {
    const stats = learningStats({ activities, today });
    if (subjectTotals) stats.subjects = subjectTotals;
    const ratios = radarRatios(stats);
    for (const entry of activities.values()) {
      if (entry.type !== "reward" || !Object.hasOwn(boosts, entry.rewardId)) continue;
      if (entry.timestamp && dayKey(entry.timestamp) > today) continue;
      const equipped = entry.equipWeek > today ? entry.wasEquipped
        : entry.equipDay > today ? entry.equippedYesterday : entry.equipped;
      if (equipped) {
        return { ratios, badgeId: entry.rewardId };
      }
    }
    return { ratios, badgeId: null };
  }

  // Apply a badge only to the weighted contributions of its matching axes.
  function score({ ratios, badgeId }, theme) {
    let base = 0;
    let extra = 0;
    for (const [axis, weight] of Object.entries(weights[theme])) {
      const contribution = (ratios[axis] ?? 0) * weight;
      base += contribution;
      extra += contribution * (boosts[badgeId]?.[axis] ?? 0) / 100;
    }
    const tenths = (value) => Math.round(value * 10 + 1e-9);
    const bonus = tenths(extra);
    return { theme, badgeId, bonus: bonus / 10, points: (tenths(base) + bonus) / 10 };
  }

  // Higher race scores have diminishing returns.
  const speed = (points) => 1 + 0.2 * Math.log2(1 + points / 30);
  const finishTime = (points) => 10000 / speed(points);

  function shuffled(items) {
    const array = [...items];
    for (let i = array.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [array[i], array[j]] = [array[j], array[i]];
    }
    return array;
  }

  function fillWithCpu(partners, runners, count) {
    if (![3, 4, 5].includes(count)) throw new RangeError("Choose 3 to 5 runners");
    const opponents = shuffled(partners.filter((id) => !runners.some(({ partnerId }) => id === partnerId)));
    const badges = shuffled([null, ...Object.keys(boosts)]);
    const levels = shuffled([0.1, 0.25, 0.5, 0.75, 1]);
    return [
      ...runners,
      ...opponents.slice(0, count - runners.length).map((partnerId, i) => {
        const ratios = Object.fromEntries(themes.map((axis) => [axis, levels[i] * Math.random()]));
        return { partnerId, cpu: true, ...score({ ratios, badgeId: badges[i] }, runners[0].theme) };
      }),
    ];
  }

  function practice(partners, partnerId, player, count, theme) {
    return fillWithCpu(partners, [{ partnerId, ...score(player, theme), mine: true }], count);
  }

  function standings(runners) {
    return runners.map((runner, lane) => ({
      ...runner, lane, time: finishTime(runner.points),
      rank: 1 + runners.filter((other) => other.points > runner.points).length,
    }));
  }

  // Vary the pace within the course while preserving each runner's finish time.
  function position({ lane, time }, elapsed) {
    if (elapsed <= 0) return 0;
    if (elapsed >= time) return 1;
    const t = elapsed / time;
    const phase = lane * 2.4;
    return t + 0.04 * (Math.sin(t * Math.PI * 2 + phase) - Math.sin(phase));
  }

  const engine = { speed, finishTime, practice, fillWithCpu, standings, position, dayStart, DAY, weekStart, WEEK,
    weights, boosts, themes, weeklyTheme, nextTheme, profile, score };
  if (typeof module === "object" && module.exports) module.exports = engine;
  else window.ChaiGoRace = Object.freeze(engine);
})();
