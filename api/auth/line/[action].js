import { createHash, randomBytes } from "node:crypto";
import { LINE_ISSUER, lineConfig, returnHome, sameValue, verifyLineUser } from "../_line.js";
import {
  OAUTH_COOKIE, OAUTH_TTL, SESSION_COOKIE, SESSION_TTL, allowMethod, cookieHeader,
  openCookie, readCookie, requestAction, sealCookie, sessionKey,
} from "../_session.js";

function login(req, res) {
  if (!allowMethod(req, res, "GET")) return;

  try {
    const config = lineConfig(req);
    const key = sessionKey();
    const state = randomBytes(32).toString("hex");
    const nonce = randomBytes(32).toString("hex");
    const verifier = randomBytes(32).toString("base64url");
    const challenge = createHash("sha256").update(verifier).digest("base64url");

    const url = new URL("/oauth2/v2.1/authorize", LINE_ISSUER);
    url.search = new URLSearchParams({
      response_type: "code",
      client_id: config.channelId,
      redirect_uri: config.redirectUri,
      state,
      scope: "openid profile",
      nonce,
      code_challenge: challenge,
      code_challenge_method: "S256",
    }).toString();

    res.setHeader("Set-Cookie", sealCookie(OAUTH_COOKIE, { state, nonce, verifier }, OAUTH_TTL, key));
    res.setHeader("Location", url.href);
    return res.status(302).end();
  } catch {
    return returnHome(res, "unavailable");
  }
}

async function callback(req, res) {
  if (!allowMethod(req, res, "GET")) return;

  let config;
  let key;
  try {
    config = lineConfig(req);
    key = sessionKey();
  } catch {
    return returnHome(res, "unavailable");
  }

  const params = new URL(req.url, config.redirectUri).searchParams;
  const attempt = openCookie(OAUTH_COOKIE, readCookie(req, OAUTH_COOKIE), key);
  const states = params.getAll("state");
  if (!attempt || states.length !== 1 || !sameValue(states[0], attempt.state)) {
    return returnHome(res, "invalid");
  }

  const clearAttempt = cookieHeader(OAUTH_COOKIE);
  res.setHeader("Set-Cookie", clearAttempt);
  const errors = params.getAll("error");
  const codes = params.getAll("code");
  if (errors.length || codes.length !== 1 || !codes[0]) {
    const cancelled = errors.length === 1 && !codes.length && errors[0].toUpperCase() === "ACCESS_DENIED";
    return returnHome(res, cancelled ? "cancelled" : "failed");
  }

  try {
    const user = await verifyLineUser(codes[0], attempt, config);
    res.setHeader("Set-Cookie", [clearAttempt, sealCookie(SESSION_COOKIE, { user }, SESSION_TTL, key)]);
    return returnHome(res);
  } catch {
    return returnHome(res, "failed");
  }
}

export default function handler(req, res) {
  const action = requestAction(req);
  if (action === "login") return login(req, res);
  if (action === "callback") return callback(req, res);
  return res.status(404).json({ message: "指定のページが見つかりませんでした。" });
}
