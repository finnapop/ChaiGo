(() => {
  "use strict";

  // The bonus grows more slowly at higher totals, with no hard cap.
  const speed = (points) => 1 + 0.2 * Math.log2(1 + points / 30);
  const finishTime = (points) => 10000 / speed(points);
  const WEEK = 7 * 86400000;

  // Monday 00:00 in Japan. Tokyo has no daylight saving changes.
  function weekStart(now) {
    const monday = Date.parse("1970-01-05T00:00:00+09:00");
    return monday + Math.floor((now - monday) / WEEK) * WEEK;
  }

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
    const scores = shuffled([0, 5, 10, 15, 20, 30, 45, 60, 80, 100]);
    return [
      ...runners,
      ...opponents.slice(0, count - runners.length).map((id, i) => ({ partnerId: id, points: scores[i], cpu: true })),
    ];
  }

  function practice(partners, partnerId, points, count) {
    return fillWithCpu(partners, [{ partnerId, points, mine: true }], count);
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

  const engine = { speed, finishTime, practice, fillWithCpu, standings, position, weekStart, WEEK };
  if (typeof module === "object" && module.exports) module.exports = engine;
  else window.ChaiGoRace = Object.freeze(engine);
})();
