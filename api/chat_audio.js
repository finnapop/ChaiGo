import { ChatError, safeErrorCode } from "./_chat-errors.js";

// LINE accepts MP3 and M4A. Determine the type from bytes, not the tunnel's headers.
const MAX_AUDIO_BYTES = 200_000_000;

function isM4a(bytes) {
  return bytes.toString("ascii", 4, 8) === "ftyp";
}

// The Mac sends short, non-fragmented, audio-only FFmpeg M4As with 32-bit boxes.
// Walk box boundaries so embedded text cannot masquerade as metadata.
function box(parent, name) {
  for (let offset = 0; offset + 8 <= parent.length;) {
    const size = parent.readUInt32BE(offset);
    if (size < 8 || offset + size > parent.length) throw new Error("Truncated M4A box");
    if (parent.toString("ascii", offset + 4, offset + 8) === name) {
      return parent.subarray(offset + 8, offset + size);
    }
    offset += size;
  }
  throw new Error(`Missing M4A ${name} box`);
}

function m4aDuration(bytes) {
  try {
    return readM4aDuration(bytes);
  } catch {
    throw new ChatError("RVC_INVALID_M4A");
  }
}

function readM4aDuration(bytes) {
  if (!isM4a(bytes)) throw new Error("Missing M4A header");
  const moov = box(bytes, "moov");
  const mdia = box(box(moov, "trak"), "mdia");
  const stbl = box(box(mdia, "minf"), "stbl");
  const codec = box(stbl, "stsd").subarray(8);
  if (box(mdia, "hdlr").toString("ascii", 8, 12) !== "soun" || box(codec, "mp4a").length < 28) {
    throw new Error("Invalid AAC audio track");
  }
  // In a single-track FFmpeg file the sample sizes must account for the entire payload.
  const sizes = box(stbl, "stsz");
  const uniform = sizes.readUInt32BE(4);
  const count = sizes.readUInt32BE(8);
  let expected = uniform * count;
  if (!uniform) {
    if (sizes.length !== 12 + 4 * count) throw new Error("Invalid M4A sample table");
    for (let i = 0; i < count; i++) expected += sizes.readUInt32BE(12 + i * 4);
  }
  if (!expected || expected !== box(bytes, "mdat").length) throw new Error("Incomplete M4A audio");

  // Movie duration includes FFmpeg's edit for AAC encoder delay.
  const header = box(moov, "mvhd");
  if (header[0] !== 0 && header[0] !== 1) throw new Error("Unsupported M4A header");
  const scale = header.readUInt32BE(header[0] ? 20 : 12);
  const ticks = header[0] ? Number(header.readBigUInt64BE(24)) : header.readUInt32BE(16);
  const ms = Math.round(ticks * 1000 / scale);
  if (!Number.isSafeInteger(ms) || ms <= 0 || ms > 121000) throw new Error("Invalid RVC duration");
  return ms;
}

function hasMp3Header(bytes) {
  // Skip the optional ID3v2 tag before checking for MPEG Layer III.
  let offset = 0;
  if (bytes.toString("ascii", 0, 3) === "ID3") {
    if (bytes.length < 10) return false;
    const size = bytes.subarray(6, 10).reduce((n, byte) => n * 128 + byte, 0);
    offset = 10 + size + (bytes[5] & 0x10 ? 10 : 0);
  }
  return bytes[offset] === 0xff && (bytes[offset + 1] & 0xe6) === 0xe2;
}

export async function getAudioDuration(audioBuffer) {
  const bytes = Buffer.isBuffer(audioBuffer) ? audioBuffer : Buffer.from(audioBuffer);
  if (bytes.length > MAX_AUDIO_BYTES) throw new ChatError("AUDIO_TOO_LARGE");
  if (isM4a(bytes)) return m4aDuration(bytes);
  if (!hasMp3Header(bytes)) throw new ChatError("TTS_INVALID_MP3");

  // Count decoded samples, including for VBR and streamed MP3s without a duration tag.
  const { MPEGDecoder } = await import("mpg123-decoder");
  const decoder = new MPEGDecoder();
  await decoder.ready;
  try {
    let seconds = 0;
    const chunkSize = 64 * 1024;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      const result = decoder.decode(bytes.subarray(i, i + chunkSize));
      if (result.errors.length) throw new ChatError("TTS_INVALID_MP3");
      if (result.samplesDecoded) seconds += result.samplesDecoded / result.sampleRate;
    }
    const duration = Math.round(seconds * 1000);
    if (!Number.isSafeInteger(duration) || duration <= 0) throw new ChatError("TTS_INVALID_MP3");
    return duration;
  } finally {
    decoder.free();
  }
}

export async function prepareLineAudio(ttsAudio, rvcDeadline = Infinity) {
  const original = Buffer.isBuffer(ttsAudio) ? ttsAudio : Buffer.from(ttsAudio);
  // Validate once before sending anything to the Mac. This same buffer is the
  // fallback even if the tunnel times out mid-download.
  if (isM4a(original)) throw new ChatError("TTS_INVALID_MP3");
  const tts = { buffer: original, duration: await getAudioDuration(original), format: "mp3" };
  if (process.env.RVC_ENABLED !== "true") return { ...tts, source: "tts" };

  try {
    const { handleRVC } = await import("./chat_rvc.js");
    const buffer = await handleRVC(original, rvcDeadline);
    const duration = m4aDuration(buffer);
    return { buffer, duration, format: "m4a", source: "rvc" };
  } catch (error) {
    return { ...tts, source: "fallback", reason: safeErrorCode(error) };
  }
}
