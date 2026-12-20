import { randomUUID } from "node:crypto";
import { put } from "@vercel/blob";
import { ChatError } from "./_chat-errors.js";

// prepareLineAudio validates the payload before choosing its format and duration.
export async function uploadTTS({ buffer, format, duration }) {
  if (!buffer?.length || !["mp3", "m4a"].includes(format) ||
      !Number.isSafeInteger(duration) || duration <= 0) {
    throw new ChatError("INVALID_LINE_AUDIO");
  }
  const contentType = format === "m4a" ? "audio/mp4" : "audio/mpeg";
  const blob = await put(`audio/chaigo-${randomUUID()}.${format}`, buffer, {
    access: "public",
    contentType,
  });
  if (blob.contentType && blob.contentType !== contentType) {
    throw new ChatError("BLOB_CONTENT_TYPE");
  }
  const url = new URL(blob.url);
  if (url.protocol !== "https:" || url.username || url.password ||
      url.href.length > 2000 || !url.pathname.endsWith(`.${format}`)) {
    throw new ChatError("BLOB_INVALID_URL");
  }
  return url.href;
}
