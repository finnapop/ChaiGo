import { timingSafeEqual } from "node:crypto";

export const LINE_ISSUER = "https://access.line.me";
const LINE_API = "https://api.line.me/oauth2/v2.1";

export function callbackUrl() {
  const url = new URL(process.env.LINE_LOGIN_CALLBACK_URL || "");
  if (url.protocol !== "https:" || url.pathname !== "/api/auth/line/callback"
      || url.username || url.password || url.search || url.hash) {
    throw new Error("Invalid LINE callback URL configuration");
  }
  return url;
}

export function lineConfig(req) {
  const callback = callbackUrl();
  const channelId = process.env.LINE_LOGIN_CHANNEL_ID;
  const channelSecret = process.env.LINE_LOGIN_CHANNEL_SECRET;
  // The browser must start and finish authorization on the same cookie host.
  if (!channelId || !channelSecret || req.headers.host !== callback.host) {
    throw new Error("Invalid LINE Login configuration");
  }
  return { channelId, channelSecret, redirectUri: callback.href };
}

export function sameValue(received, expected) {
  if (typeof received !== "string" || typeof expected !== "string") return false;
  const value = Buffer.from(received);
  const reference = Buffer.from(expected);
  return value.length === reference.length && timingSafeEqual(value, reference);
}

async function postToLine(endpoint, params) {
  const response = await fetch(`${LINE_API}/${endpoint}`, {
    method: "POST",
    body: new URLSearchParams(params),
    redirect: "error",
    signal: AbortSignal.timeout(4000),
  });
  if (!response.ok) throw new Error("LINE Login request failed");
  return response.json();
}

function profilePicture(value) {
  if (typeof value !== "string" || value.length > 1024) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && url.href.length <= 1024
      ? url.href
      : null;
  } catch {
    return null;
  }
}

export async function verifyLineUser(code, attempt, config) {
  const { id_token: idToken } = await postToLine("token", {
    grant_type: "authorization_code",
    code,
    redirect_uri: config.redirectUri,
    client_id: config.channelId,
    client_secret: config.channelSecret,
    code_verifier: attempt.verifier,
  });
  if (typeof idToken !== "string" || !idToken) throw new Error("Missing LINE ID token");

  // LINE checks the token signature and claims using the expected channel and nonce.
  const claims = await postToLine("verify", {
    id_token: idToken,
    client_id: config.channelId,
    nonce: attempt.nonce,
  });
  if (claims.iss !== LINE_ISSUER || claims.aud !== config.channelId
      || !Number.isSafeInteger(claims.exp) || claims.exp <= Math.floor(Date.now() / 1000)
      || !sameValue(claims.nonce, attempt.nonce)
      || typeof claims.sub !== "string" || !/^U[0-9a-f]{32}$/.test(claims.sub)) {
    throw new Error("Invalid LINE ID token claims");
  }

  return {
    userId: claims.sub,
    displayName: typeof claims.name === "string" && claims.name.trim()
      && Buffer.byteLength(claims.name) <= 256 ? claims.name : "LINEユーザー",
    pictureUrl: profilePicture(claims.picture),
  };
}

export function returnHome(res, error) {
  res.setHeader("Location", error ? `/#line-login=${error}` : "/");
  return res.status(303).end();
}
