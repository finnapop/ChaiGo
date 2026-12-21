import missions from "../../mission-progress.js";

const { applyProgress, completedGames, shiftDay, dayKey, STREAK_BONUSES, BADGES, REWARDS } = missions;
const badgeIds = new Set(BADGES.map(({ id }) => id));
const prices = new Map([...BADGES, ...REWARDS].map(({ id, cost }) => [id, cost]));

// From the first browser history through Dec 14, the first completion of
// each game per Tokyo day earned 15 points. The v1 backup omitted the credit
// ledger, so reconstruct its original type:day IDs from verified completions.
function restoreDailyCredits(ledger, games) {
  const paid = new Set();
  for (const entry of ledger.values()) {
    if (entry.points > 0) paid.add(entry.type + ":" + entry.day);
  }
  const stages = [];
  for (const game of games) {
    const day = dayKey(game.timestamp);
    if (day < "2026-10-26" || day >= "2026-12-15" || !["tone", "pinyin"].includes(game.type)) {
      stages.push(game);
      continue;
    }
    const id = game.type + ":" + day;
    if (paid.has(id)) continue;
    ledger.set(id, { ...game, id, day, points: 15 });
    paid.add(id);
  }
  return stages;
}

function combine(records, sessions, daily, now) {
  const ledger = new Map(records.map((entry) => [entry.id, entry]));
  const newStamps = new Set();
  for (const { task, checkinAt } of daily) {
    if (!ledger.get(task.id)?.correct) ledger.set(task.id, task);
    const id = "checkin:" + task.day;
    if (checkinAt && !ledger.has(id)) {
      newStamps.add(id);
      ledger.set(id, { id, type: "checkin", day: task.day, timestamp: checkinAt, points: 0 });
    }
  }

  // Joining two runs can move a milestone. Keep credits already paid to the
  // account and only award the difference for each newly connected streak.
  const stamps = [...ledger.values()].filter((entry) => entry.type === "checkin")
    .sort((a, b) => a.day.localeCompare(b.day));
  for (let start = 0; start < stamps.length;) {
    let end = start + 1;
    while (end < stamps.length && shiftDay(stamps[end - 1].day, 1) === stamps[end].day) end++;
    const run = stamps.slice(start, end);
    start = end;
    if (!run.some((stamp) => newStamps.has(stamp.id))) continue;
    let paid = run.reduce((sum, stamp) => sum + stamp.points, 0);
    for (const [index, stamp] of run.entries()) {
      const streak = index + 1;
      const bonus = STREAK_BONUSES.get(streak) ?? 0;
      const covered = Math.min(bonus, paid);
      paid -= covered;
      ledger.set(stamp.id, { ...stamp, streak, points: stamp.points + bonus - covered });
    }
  }

  const games = sessions.flatMap((round) => completedGames(round.game_type, [round]))
    .sort((a, b) => a.timestamp - b.timestamp);
  const stages = restoreDailyCredits(ledger, games);
  return applyProgress([...ledger.values()], stages, undefined, () => {}, false, {}, now);
}

export function mergeGuestProgress(account, guest, now) {
  const known = new Set();
  const counts = new Map();
  for (const [type, id, completed] of account.existing ?? []) {
    known.add(type + ":" + id);
    if (completed) counts.set(type, (counts.get(type) ?? 0) + 1);
  }
  const sessions = guest.sessions.filter((round) => !known.has(round.game_type + ":" + round.session_id))
    .sort((a, b) => a.started_at.localeCompare(b.started_at));
  for (const round of sessions) {
    round.play_count = (counts.get(round.game_type) ?? 0) + 1;
    if (round.status === "completed") counts.set(round.game_type, round.play_count);
  }

  const progress = combine(account.activities, sessions, guest.daily, now);
  const before = account.activities.reduce((sum, entry) => sum + entry.points, 0);
  let added = progress.balance - before;
  const ledger = progress.activities;
  const importedDay = dayKey(now);
  const prior = new Map(account.activities.map((entry) => [entry.id, entry]));
  for (const entry of ledger.values()) {
    const old = prior.get(entry.id);
    if (!old) entry.importedDay = importedDay;
    // A new streak bonus can land on a stamp the account already had at midnight.
    else if (entry.type === "checkin" && entry.points !== old.points) {
      entry.importedDay = importedDay;
      entry.beforeImport = old;
    }
  }

  // Validate purchases against the guest's own regraded earnings. Overlapping
  // credits must never spend points already held by the signed-in account.
  let available = guest.rewards.length ? combine([], guest.sessions, guest.daily, now).balance : 0;
  let equip;
  for (const { rewardId, timestamp, equipped } of guest.rewards) {
    const badge = badgeIds.has(rewardId);
    if (badge && equipped) equip = rewardId;
    if (badge && progress.badges.has(rewardId)) continue;
    const cost = prices.get(rewardId);
    if (available < cost) return null;
    available -= cost;
    const count = (progress.tickets.get(rewardId) ?? 0) + 1;
    const id = "reward:" + rewardId + (badge ? "" : ":" + count);
    const receipt = { id, type: "reward", rewardId, timestamp, importedDay, points: -Math.min(cost, added) };
    added += receipt.points;
    ledger.set(id, receipt);
    if (badge) progress.badges.set(rewardId, receipt);
    else progress.tickets.set(rewardId, count);
  }
  // Preserve an existing equipment choice and record a new one as of today.
  if (!progress.equipped && equip) {
    applyProgress([...ledger.values()], [], { type: "equip", id: equip }, () => {}, false, {}, now);
  }
  return { sessions, activities: [...ledger.values()] };
}
