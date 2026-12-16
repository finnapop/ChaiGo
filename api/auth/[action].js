import { callbackUrl } from "./_line.js";
import {
  OAUTH_COOKIE, SESSION_COOKIE, allowMethod, cookieHeader, openCookie, readCookie,
  requestAction, sessionKey,
} from "./_session.js";

function me(req, res) {
  if (!allowMethod(req, res, "GET")) return;

  const value = readCookie(req, SESSION_COOKIE);
  if (!value) {
    return res.status(401).json({ code: "signed_out", message: "ログインしてください。" });
  }

  try {
    const session = openCookie(SESSION_COOKIE, value, sessionKey());
    if (!session?.user) {
      return res.status(401).json({ code: "session_expired", message: "ログインの有効期限が切れました。もう一度ログインしてください。" });
    }
    return res.status(200).json({ user: session.user, expiresAt: session.expiresAt });
  } catch {
    return res.status(503).json({ message: "ログイン状態を確認できませんでした。" });
  }
}

function logout(req, res) {
  if (!allowMethod(req, res, "POST")) return;

  let site;
  try {
    site = callbackUrl();
  } catch {
    return res.status(503).json({ message: "ログアウトできませんでした。" });
  }

  if (req.headers.host !== site.host || req.headers.origin !== site.origin) {
    return res.status(403).json({ message: "この操作は許可されていません。" });
  }

  res.setHeader("Set-Cookie", [cookieHeader(SESSION_COOKIE), cookieHeader(OAUTH_COOKIE)]);
  return res.status(204).end();
}

export default function handler(req, res) {
  const action = requestAction(req);
  if (action === "me") return me(req, res);
  if (action === "logout") return logout(req, res);
  // The weekly cron fetches this same anonymous board. No date or score is accepted.
  if (action === "weekly-race") {
    if (!allowMethod(req, res, "GET")) return;
    return import("./_learning.js").then(({ publicWeeklyBoard }) => publicWeeklyBoard(res));
  }
  if (action === "learning") return import("./_learning.js").then(({ learning }) => learning(req, res));
  return res.status(404).json({ message: "指定のページが見つかりませんでした。" });
}
