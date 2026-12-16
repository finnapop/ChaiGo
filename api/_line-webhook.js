import { createHmac, timingSafeEqual } from "node:crypto";

export async function readLineWebhook(req, secret) {
  // The Vercel request.body getter parses JSON. Read the original bytes for HMAC.
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks);
  if (secret) {
    const signature = req.headers["x-line-signature"];
    if (typeof signature !== "string" || !/^[A-Za-z0-9+/]{43}=$/.test(signature)) return { status: 401 };
    const expected = createHmac("sha256", secret).update(raw).digest();
    if (!timingSafeEqual(Buffer.from(signature, "base64"), expected)) return { status: 401 };
  }
  try {
    const body = JSON.parse(raw.toString("utf8"));
    return Array.isArray(body?.events) ? { events: body.events } : { status: 400 };
  } catch {
    return { status: 400 };
  }
}
