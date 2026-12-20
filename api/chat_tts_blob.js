import { randomUUID } from "node:crypto";
import { put } from "@vercel/blob";

// Only upload the validated, final MP3. LINE fetches this public URL directly.
export async function uploadTTS(mp3) {
  const blob = await put(`audio/chaigo-${randomUUID()}.mp3`, mp3, {
    access: "public",
    contentType: "audio/mpeg",
  });
  if (blob.contentType && blob.contentType !== "audio/mpeg") {
    throw new Error("Unexpected Blob audio content type");
  }
  const url = new URL(blob.url);
  if (url.protocol !== "https:" || url.href.length > 2000 || !url.pathname.endsWith(".mp3")) {
    throw new Error("Invalid LINE audio URL");
  }
  return url.href;
}
