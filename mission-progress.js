export const TIME_ZONE = "Asia/Tokyo";

export const TASKS = {
  checkin: { title: "チェックイン", points: 10 },
  tone: { title: "声調ゲーム", points: 15 },
  pinyin: { title: "ピンインゲーム", points: 15 },
};

export const REWARDS = [
  { id: "panda", title: "パンダバッジ", icon: "🐼", color: "mint", cost: 25 },
  { id: "tea", title: "タピオカバッジ", icon: "🧋", color: "pink", cost: 60 },
  { id: "lantern", title: "ランタンバッジ", icon: "🏮", color: "blue", cost: 100 },
];

const dayFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit",
});

export function dayKey(date) {
  const { year, month, day } = Object.fromEntries(dayFormatter.formatToParts(date).map(({ type, value }) => [type, value]));
  return `${year}-${month}-${day}`;
}

export function shiftDay(day, offset) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

export function checkinStreaks(days, today) {
  const ordered = [...days].filter((day) => day <= today).sort();
  let longest = 0;
  let run = 0;
  let previous;
  for (const day of ordered) {
    run = previous === shiftDay(day, -1) ? run + 1 : 1;
    longest = Math.max(longest, run);
    previous = day;
  }
  return { longest, current: previous === today || previous === shiftDay(today, -1) ? run : 0 };
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("chaigo-missions", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("activities", { keyPath: "id" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function updateProgress(games, action) {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    // Serialize balance checks and inserts across tabs in the same transaction.
    const transaction = database.transaction("activities", "readwrite");
    const store = transaction.objectStore("activities");
    const request = store.getAll();
    let result;
    let failure;

    transaction.oncomplete = () => resolve(result);
    transaction.onabort = () => reject(failure ?? transaction.error);

    request.onsuccess = () => {
      try {
        const now = Date.now();
        const today = dayKey(now);
        const activities = new Map(request.result.map((entry) => [entry.id, entry]));
        const add = (entry) => {
          activities.set(entry.id, entry);
          store.add(entry);
        };

        // Old and new game records use the same first-completion-per-day rule.
        for (const game of games) {
          if (game.timestamp > now) continue;
          const day = dayKey(game.timestamp);
          const id = `${game.type}:${day}`;
          if (!activities.has(id)) add({ ...game, id, day, points: TASKS[game.type].points });
        }

        let outcome;
        if (action?.type === "checkin") {
          const id = `checkin:${today}`;
          outcome = "checked-in";
          if (activities.has(id)) {
            outcome = "already-checked-in";
          } else {
            add({ id, type: "checkin", day: today, timestamp: now, points: TASKS.checkin.points });
          }
        }

        let earned = 0;
        let balance = 0;
        for (const entry of activities.values()) {
          if (entry.points > 0) earned += entry.points;
          balance += entry.points;
        }

        if (action?.type === "redeem") {
          const reward = REWARDS.find(({ id }) => id === action.id);
          const id = `reward:${reward.id}`;
          if (activities.has(id)) {
            outcome = "already-redeemed";
          } else if (balance < reward.cost) {
            outcome = "insufficient";
          } else {
            add({ id, type: "reward", rewardId: reward.id, timestamp: now, points: -reward.cost });
            balance -= reward.cost;
            outcome = "redeemed";
          }
        }

        result = { activities, today, earned, balance, outcome, changed: activities.size > request.result.length };
      } catch (error) {
        failure = error;
        transaction.abort();
      }
    };
  }).finally(() => database.close());
}
