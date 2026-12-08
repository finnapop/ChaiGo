import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export const OAUTH_COOKIE = "__Host-chaigo_line_oauth";
export const SESSION_COOKIE = "__Host-chaigo_line_session";
export const OAUTH_TTL = 10 * 60;
export const SESSION_TTL = 8 * 60 * 60;

export function sessionKey() {
  const secret = process.env.SESSION_SECRET || "";
  if (!/^[0-9a-f]{64}$/i.test(secret)) throw new Error("Invalid session key configuration");
  return Buffer.from(secret, "hex");
}

export function cookieHeader(name, value = "", maxAge = 0) {
  const sameSite = name === OAUTH_COOKIE ? "Lax" : "Strict";
  return `${name}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=${sameSite}`;
}

export function readCookie(req, name) {
  const prefix = `${name}=`;
  const cookies = (req.headers.cookie || "").split(";").map((part) => part.trim());
  const cookie = cookies.find((part) => part.startsWith(prefix));
  return cookie?.slice(prefix.length) || "";
}

export function sealCookie(name, data, maxAge, key) {
  // Cookie names are authenticated so an OAuth cookie cannot be used as a session.
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(name));
  const payload = JSON.stringify({ ...data, expiresAt: Date.now() + maxAge * 1000 });
  const ciphertext = Buffer.concat([cipher.update(payload, "utf8"), cipher.final()]);
  const value = Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64url");
  return cookieHeader(name, value, maxAge);
}

export function openCookie(name, value, key) {
  if (value.length > 3800 || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  const data = Buffer.from(value, "base64url");
  if (data.length <= 28 || data.toString("base64url") !== value) return null;

  try {
    const iv = data.subarray(0, 12);
    const tag = data.subarray(12, 28);
    const decipher = createDecipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
    decipher.setAAD(Buffer.from(name));
    decipher.setAuthTag(tag);
    const payload = JSON.parse(Buffer.concat([
      decipher.update(data.subarray(28)),
      decipher.final(),
    ]).toString("utf8"));
    return Number.isSafeInteger(payload.expiresAt) && payload.expiresAt > Date.now()
      ? payload
      : null;
  } catch {
    return null;
  }
}

export function requestAction(req) {
  const url = new URL(req.url, "https://localhost");
  const action = url.pathname.split("/").at(-1);
  // Vercel's dynamic route also supplies the captured segment as a query parameter.
  return /^(?:\[action\]|%5Baction%5D)(?:\.js)?$/i.test(action)
    ? url.searchParams.get("action")
    : action;
}

export function allowMethod(req, res, method) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Referrer-Policy", "no-referrer");
  if (req.method === method) return true;
  res.setHeader("Allow", method);
  res.status(405).json({ message: "この操作は許可されていません。" });
  return false;
}
