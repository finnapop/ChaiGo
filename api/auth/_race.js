import { randomBytes } from "node:crypto";
import missions from "../../mission-progress.js";
import race from "../../race-engine.js";

const partners = missions.BADGES.filter((badge) => badge.partnerId).map((badge) => badge.partnerId);
const roomMissing = "ルームが見つかりません。番号と有効期限を確認してください。";

export class RaceError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export function isRaceAction(action) {
  if (!["create", "join", "status", "start", "leave"].includes(action?.type)) return false;
  if (action.type !== "create" && !(typeof action.code === "string" && /^[A-F0-9]{8}$/.test(action.code))) return false;
  return !["create", "join"].includes(action.type) || partners.includes(action.partnerId);
}

// Only the viewer sees their own badge details. The first remaining member hosts.
function view(code, members, userId, startsAt) {
  return {
    code,
    runners: members.map(({ partnerId, points, theme, badgeId, bonus, userId: id }) => ({
      partnerId, points, theme, mine: id === userId, ...(id === userId && { badgeId, bonus }),
    })),
    startIn: startsAt == null ? null : Number(startsAt) - Date.now(),
  };
}

async function entrant(sql, userId, partnerId, theme) {
  const [account] = await sql`SELECT activities FROM chaigo_learning_accounts WHERE line_user_id = ${userId}`;
  const activities = account?.activities ?? [];
  if (theme) return { userId, partnerId, ...race.score(race.profile(activities), theme) };
  // A room already open during rollout keeps its original rules until expiry.
  const { earned } = missions.applyProgress(activities, [], null, () => {}, false, {});
  return { userId, partnerId, points: earned };
}

export async function raceRoom(sql, userId, { type, code, partnerId }) {
  if (type === "create") {
    // Rotate per host, even across devices. Store the theme with each member so
    // the room keeps the same rules when the original host leaves.
    const [host] = await sql`
      INSERT INTO chaigo_learning_accounts (line_user_id, hosted_races) VALUES (${userId}, 1)
      ON CONFLICT (line_user_id) DO UPDATE SET hosted_races = chaigo_learning_accounts.hosted_races + 1
      RETURNING hosted_races, activities
    `;
    const theme = race.themes[(Number(host.hosted_races) - 1) % race.themes.length];
    const members = [{ userId, partnerId, ...race.score(race.profile(host.activities), theme) }];
    await sql`DELETE FROM chaigo_race_rooms WHERE expires_at <= now()`;
    for (let i = 0; i < 3; i++) {
      code = randomBytes(4).toString("hex").toUpperCase();
      const rows = await sql`
        INSERT INTO chaigo_race_rooms (code, members) VALUES (${code}, ${JSON.stringify(members)}::jsonb)
        ON CONFLICT DO NOTHING RETURNING code
      `;
      if (rows.length) return view(code, members, userId);
    }
    throw new RaceError("ルームを作成できませんでした。もう一度お試しください。", 503);
  }

  // Retry concurrent joins against the latest roster, including any start or departure.
  for (let attempt = 0; attempt < 8; attempt++) {
    const [room] = await sql`
      SELECT members, starts_at, revision FROM chaigo_race_rooms WHERE code = ${code} AND expires_at > now()
    `;
    if (!room) throw new RaceError(roomMissing, 404);
    const { members, revision } = room;
    let startsAt = room.starts_at;
    const index = members.findIndex((member) => member.userId === userId);
    if (index < 0 && type !== "join") throw new RaceError(roomMissing, 404);
    if (type === "status" || (type === "join" && index >= 0) || (startsAt != null && index >= 0)) {
      return view(code, members, userId, startsAt);
    }

    if (type === "join") {
      if (startsAt != null) throw new RaceError("このレースはすでに始まっています。");
      if (members.length >= 5) throw new RaceError("このルームは満員です。");
      const available = partners.filter((id) => !members.some((member) => member.partnerId === id));
      members.push(await entrant(sql, userId, available.includes(partnerId) ? partnerId : available[0], members[0].theme));
    } else if (type === "leave") {
      members.splice(index, 1);
      if (!members.length) {
        const deleted = await sql`DELETE FROM chaigo_race_rooms WHERE code = ${code} AND revision = ${revision} RETURNING code`;
        if (!deleted.length) continue;
        return { left: true };
      }
    } else {
      if (index !== 0) throw new RaceError("ホストだけがスタートできます。", 403);
      if (members.length < 3) throw new RaceError("3人以上でスタートできます。");
      startsAt = Date.now() + 3000;
    }

    const rows = await sql`
      UPDATE chaigo_race_rooms
      SET members = ${JSON.stringify(members)}::jsonb, starts_at = ${startsAt}, revision = revision + 1,
          expires_at = CASE WHEN ${type === "start"}::boolean THEN greatest(expires_at, now() + interval '1 minute')
                            ELSE expires_at END
      WHERE code = ${code} AND revision = ${revision} AND expires_at > now()
      RETURNING code
    `;
    if (rows.length) return type === "leave" ? { left: true } : view(code, members, userId, startsAt);
  }
  throw new RaceError("参加者が変わりました。もう一度お試しください。", 503);
}
