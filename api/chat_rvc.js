import { ChatError, checkResponse } from "./_chat-errors.js";

// The Mac limits input to 120 seconds and encodes AAC at 128 kbps (~2 MB).
// Bound the download even if an expired tunnel returns a chunked error page.
const MAX_RVC_BYTES = 8 * 1024 * 1024;

function conversionUrl() {
  const base = process.env.RVC_API_URL?.trim();
  if (!base) throw new ChatError("RVC_URL_MISSING");
  if (!URL.canParse(base)) throw new ChatError("RVC_URL_INVALID");

  const url = new URL(base);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if ((url.protocol !== "https:" && !(local && url.protocol === "http:")) ||
      url.username || url.password || url.search || url.hash) {
    throw new ChatError("RVC_URL_INVALID");
  }
  const path = url.pathname.replace(/\/+$/, "");
  url.pathname = path.endsWith("/convert") ? path : `${path}/convert`;
  return url.href;
}

async function readConversion(response) {
  checkResponse(response, "RVC");
  const type = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (response.status !== 200 || (type && type !== "audio/mp4" && type !== "application/octet-stream")) {
    response.body?.cancel().catch(() => {});
    throw new ChatError("RVC_INVALID_RESPONSE");
  }
  if (Number(response.headers.get("content-length")) > MAX_RVC_BYTES) {
    response.body?.cancel().catch(() => {});
    throw new ChatError("RVC_TOO_LARGE");
  }
  if (!response.body) throw new ChatError("RVC_EMPTY");
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > MAX_RVC_BYTES) throw new ChatError("RVC_TOO_LARGE");
    chunks.push(chunk);
  }
  if (!size) throw new ChatError("RVC_EMPTY");
  return Buffer.concat(chunks, size);
}

// Called only after OpenAI produces a valid MP3 and RVC_ENABLED is exactly true.
export async function handleRVC(mp3, deadline = Infinity) {
  const url = conversionUrl();
  const key = process.env.RVC_API_KEY?.trim();
  if (!key || !/^[!-~]+$/.test(key)) throw new ChatError("RVC_KEY_MISSING_OR_INVALID");
  const configured = Number(process.env.RVC_TIMEOUT_MS);
  const timeout = Number.isInteger(configured) && configured > 0 ? configured : 20000;
  const remaining = Math.min(timeout, 30000, Math.floor(deadline - performance.now()));
  if (remaining <= 0) throw new ChatError("RVC_TIME_BUDGET");

  const form = new FormData();
  form.append("audio", new Blob([mp3], { type: "audio/mpeg" }), "tts.mp3");
  const signal = AbortSignal.timeout(remaining);
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "X-API-Key": key, Accept: "audio/mp4" },
      body: form,
      redirect: "error",
      signal,
    });
    return await readConversion(response);
  } catch (error) {
    if (signal.aborted) throw new ChatError("RVC_TIMEOUT");
    throw error;
  }
}
