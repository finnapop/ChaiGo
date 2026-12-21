import { createHmac } from "node:crypto";
import missions from "../../mission-progress.js";
import race from "../../race-engine.js";
import { sessionKey } from "./_session.js";

const { dayKey, WEEKLY_PRIZES } = missions;
const { WEEK, weekStart, dayStart, standings, fillWithCpu } = race;
const partners = missions.BADGES.map(({ partnerId }) => partnerId).filter(Boolean);

// A new anonymous bib and draw each week. Never put a LINE ID in a race snapshot.
function ticket(week, userId) {
  return createHmac("sha256", sessionKey()).update(`race/${week}/${userId}`).digest("hex");
}

async function entrants(sql, week, now = week + WEEK - 1) {
  const start = dayKey(week);
  const today = dayKey(now);
  const theme = race.weeklyTheme(week);
  // Aggregate lifetime credits in Postgres. Only recent stamps and the relevant
  // badge receipts need to travel to the server. A streak may end yesterday.
  const earliestStamp = missions.shiftDay(today, -missions.RADAR_DAYS);
  const rows = await sql`
    SELECT line_user_id, race_partner,
           sum((entry->>'points')::int) FILTER (
             WHERE entry->>'day' >= ${start} AND (entry->>'points')::int > 0
           )::int AS gained,
           jsonb_build_object(
             'tone', sum((entry->>'points')::int) FILTER (WHERE entry->>'type' = 'tone'),
             'pinyin', sum((entry->>'points')::int) FILTER (WHERE entry->>'type' = 'pinyin'),
             'grammar', sum((entry->>'points')::int) FILTER (WHERE entry->>'type' = 'grammar')
           ) AS subjects,
           coalesce(jsonb_agg(entry) FILTER (
             WHERE (entry->>'type' = 'checkin' AND entry->>'day' >= ${earliestStamp})
                OR entry->>'type' = 'reward'
           ), '[]'::jsonb) AS activities
    FROM chaigo_learning_accounts CROSS JOIN LATERAL jsonb_array_elements(activities) AS saved
    CROSS JOIN LATERAL (
      SELECT CASE WHEN saved->>'importedDay' > ${today} THEN saved->'beforeImport' ELSE saved END AS entry
    ) AS snapshot
    WHERE (entry->>'day' <= ${today} AND entry->>'type' IS DISTINCT FROM 'race-prize'
           AND ((entry->>'points')::int > 0 OR entry->>'type' = 'checkin'))
       OR (entry->>'type' = 'reward' AND (entry->>'equipped' = 'true'
           OR entry->>'equippedYesterday' = 'true' OR entry->>'wasEquipped' = 'true'))
    GROUP BY line_user_id, race_partner
    HAVING bool_or(entry->>'day' >= ${start} AND (entry->>'points')::int > 0)
  `;
  const accounts = new Map();
  const players = rows.map(({ line_user_id, race_partner, activities, subjects, gained }) => {
    const id = ticket(week, line_user_id);
    accounts.set(id, line_user_id);
    const partnerId = race_partner ?? partners[parseInt(id.slice(-2), 16) % partners.length];
    return { id, partnerId, gained, ...race.score(race.profile(activities, today, subjects), theme) };
  }).sort((a, b) => a.id.localeCompare(b.id));
  return { players, accounts };
}

// Share the same competition ranking for payout and display, before the top-ten
// cutoff. Keep the anonymous draw order intact for the individual heats.
function placements(players) {
  let place;
  return [...players].sort((a, b) => b.points - a.points).map((player, index, sorted) => {
    if (!index || player.points !== sorted[index - 1].points) place = index + 1;
    return { player, place };
  });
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

  const { players, accounts } = await entrants(sql, week);
  const awards = [];
  const timestamp = week + WEEK;
  const day = dayKey(timestamp);
  for (const { player, place } of placements(players)) {
    const points = WEEKLY_PRIZES[place - 1];
    if (!points) break;
    player.prize = points;
    awards.push({
      user_id: accounts.get(player.id),
      entry: { id: `race-prize:${date}`, type: "race-prize", week: date, day, timestamp, place, points },
    });
  }
  const heats = runHeats(players);
  // The unique week insert gates every payout in the same statement. A concurrent
  // page view or cron retry cannot award again or leave a partially paid race.
  const [created] = await sql`
    WITH settled AS (
      INSERT INTO chaigo_weekly_races (week_start, heats)
      VALUES (${date}, ${JSON.stringify(heats)}::jsonb)
      ON CONFLICT DO NOTHING RETURNING heats
    ), credited AS (
      UPDATE chaigo_learning_accounts AS account
      SET activities = account.activities || jsonb_build_array(award.entry),
          revision = account.revision + 1
      FROM settled, jsonb_to_recordset(${JSON.stringify(awards)}::jsonb) AS award(user_id text, entry jsonb)
      WHERE account.line_user_id = award.user_id
        AND NOT account.activities @> jsonb_build_array(jsonb_build_object('id', award.entry->>'id'))
    )
    SELECT heats FROM settled
  `;
  return (created ?? await read()).heats;
}

async function dailyRankings(sql, week, midnight) {
  // Monday's cutoff goes to lastRace. The new week has no completed days yet.
  if (midnight === week) return [];
  const date = dayKey(midnight);
  const read = async () => (await sql`
    SELECT standings FROM chaigo_daily_rankings WHERE ranking_day = ${date}
  `)[0]?.standings;
  const saved = await read();
  if (saved) return saved;

  // A page view can fill in for a late cron. Never include activity after midnight.
  const { players } = await entrants(sql, week, midnight - 1);
  const ranked = placements(players.map(({ id, partnerId, gained, points, theme }) =>
    ({ id, partnerId, gained, points, theme })));
  const [created] = await sql`
    WITH expired AS (
      DELETE FROM chaigo_daily_rankings WHERE ranking_day < ${dayKey(week)}
    )
    INSERT INTO chaigo_daily_rankings (ranking_day, standings)
    VALUES (${date}, ${JSON.stringify(ranked)}::jsonb)
    ON CONFLICT DO NOTHING RETURNING standings
  `;
  return created?.standings ?? await read();
}

function board(week, ranked, userId) {
  const me = userId && ticket(week, userId);
  const rows = [];
  ranked.forEach(({ player, place }, index) => {
    const { id, partnerId, points, gained, rank, time, prize } = player;
    const mine = id === me;
    if (index < 10 || mine) {
      rows.push({ place, bib: id.slice(0, 5).toUpperCase(), partnerId, points, gained, mine, rank, time, prize });
    }
  });
  // A stored heat without a theme predates radar scoring. Keep its original totals.
  const theme = ranked.length ? ranked[0].player.theme ?? null : race.weeklyTheme(week);
  return { week, theme, rows, total: ranked.length };
}

export async function weeklyBoard(sql, userId, partnerId, now = Date.now()) {
  const week = weekStart(now);
  const previous = week - WEEK;
  const heats = await lastRace(sql, previous);
  const current = board(week, await dailyRankings(sql, week, dayStart(now)), userId);
  if (userId && partnerId) {
    await sql`
      INSERT INTO chaigo_learning_accounts (line_user_id, race_partner) VALUES (${userId}, ${partnerId})
      ON CONFLICT (line_user_id) DO UPDATE SET race_partner = excluded.race_partner
      WHERE chaigo_learning_accounts.race_partner IS DISTINCT FROM excluded.race_partner
    `;
  }
  const last = board(previous, placements(heats.flat().filter((runner) => !runner.cpu)), userId);
  if (userId) {
    const me = ticket(previous, userId);
    const heat = heats.find((group) => group.some(({ id }) => id === me));
    last.replay = heat?.map(({ id, partnerId, points, cpu, theme, badgeId, bonus }) => ({
      partnerId, points, cpu, theme, mine: id === me, bib: id?.slice(0, 5).toUpperCase(),
      ...(id === me && { badgeId, bonus }),
    }));
  }
  return { current, last, now };
}
