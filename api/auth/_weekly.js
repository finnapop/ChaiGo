import { createHmac } from "node:crypto";
import missions from "../../mission-progress.js";
import race from "../../race-engine.js";
import { sessionKey } from "./_session.js";

const { dayKey } = missions;
const { WEEK, weekStart, standings, fillWithCpu } = race;
const partners = missions.BADGES.map(({ partnerId }) => partnerId).filter(Boolean);

// A new anonymous bib and draw each week. Never put a LINE ID in a race snapshot.
function ticket(week, userId) {
  return createHmac("sha256", sessionKey()).update(`race/${week}/${userId}`).digest("hex");
}

async function entrants(sql, week) {
  const start = dayKey(week);
  const end = dayKey(week + WEEK);
  // day is the Tokyo date recorded by the learning service. Redemptions do not slow a runner.
  const rows = await sql`
    SELECT line_user_id, race_partner, sum((entry->>'points')::int)::int AS points,
           sum((entry->>'points')::int) FILTER (WHERE entry->>'day' >= ${start})::int AS gained
    FROM chaigo_learning_accounts CROSS JOIN LATERAL jsonb_array_elements(activities) AS entry
    WHERE (entry->>'points')::int > 0 AND entry->>'day' < ${end}
    GROUP BY line_user_id, race_partner
    HAVING bool_or(entry->>'day' >= ${start})
  `;
  return rows.map(({ line_user_id, race_partner, points, gained }) => {
    const id = ticket(week, line_user_id);
    const partnerId = race_partner ?? partners[parseInt(id.slice(-2), 16) % partners.length];
    return { id, partnerId, points, gained };
  }).sort((a, b) => a.id.localeCompare(b.id));
}

export function runHeats(players) {
  const heats = [];
  const count = Math.ceil(players.length / 5);
  let offset = 0;
  for (let i = 0; i < count; i++) {
    // Spread the remainder across the heats, e.g. six entrants run 3 + 3.
    const size = Math.ceil((players.length - offset) / (count - i));
    const roster = players.slice(offset, offset + size);
    offset += size;
    heats.push(standings(size < 3 ? fillWithCpu(partners, roster, 3) : roster));
  }
  return heats;
}

async function lastRace(sql, week) {
  const date = dayKey(week);
  const read = async () => (await sql`SELECT heats FROM chaigo_weekly_races WHERE week_start = ${date}`)[0];
  const saved = await read();
  if (saved) return saved.heats;

  // A late cron or the first page view can finish the same closed week. Only one draw wins.
  const heats = runHeats(await entrants(sql, week));
  const [created] = await sql`
    INSERT INTO chaigo_weekly_races (week_start, heats)
    VALUES (${date}, ${JSON.stringify(heats)}::jsonb)
    ON CONFLICT DO NOTHING RETURNING heats
  `;
  return (created ?? await read()).heats;
}

function board(week, players, userId) {
  const me = userId && ticket(week, userId);
  const rows = [];
  let place;
  players.sort((a, b) => b.points - a.points);
  players.forEach(({ id, partnerId, points, gained, rank, time }, index) => {
    if (!index || points !== players[index - 1].points) place = index + 1;
    const mine = id === me;
    if (index < 10 || mine) {
      rows.push({ place, bib: id.slice(0, 5).toUpperCase(), partnerId, points, gained, mine, rank, time });
    }
  });
  return { week, rows, total: players.length };
}

export async function weeklyBoard(sql, userId, partnerId, now = Date.now()) {
  const week = weekStart(now);
  const previous = week - WEEK;
  const heats = await lastRace(sql, previous);
  if (userId && partnerId) {
    await sql`
      INSERT INTO chaigo_learning_accounts (line_user_id, race_partner) VALUES (${userId}, ${partnerId})
      ON CONFLICT (line_user_id) DO UPDATE SET race_partner = excluded.race_partner
      WHERE chaigo_learning_accounts.race_partner IS DISTINCT FROM excluded.race_partner
    `;
  }
  const current = board(week, await entrants(sql, week), userId);
  const last = board(previous, heats.flat().filter((runner) => !runner.cpu), userId);
  if (userId) {
    const me = ticket(previous, userId);
    const heat = heats.find((group) => group.some(({ id }) => id === me));
    last.replay = heat?.map(({ id, partnerId, points, cpu }) => ({
      partnerId, points, cpu, mine: id === me, bib: id?.slice(0, 5).toUpperCase(),
    }));
  }
  return { current, last, now };
}
