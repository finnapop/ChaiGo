// This module is loaded only for RVC_ENABLED=true.
const RVC_TIMEOUT_MS = 5000;

export async function handleRVC(mp3) {
  const baseUrl = process.env.RVC_API_URL?.trim().replace(/\/+$/, "");
  if (!baseUrl) throw new Error("RVC_API_URL is not configured");

  const deadline = performance.now() + RVC_TIMEOUT_MS;
  const signal = AbortSignal.timeout(RVC_TIMEOUT_MS);
  const form = new FormData();
  form.append("audio", new Blob([mp3], { type: "audio/mpeg" }), "tts.mp3");
  const response = await fetch(`${baseUrl}/convert`, {
    method: "POST", body: form, signal, redirect: "error",
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`RVC HTTP ${response.status}`);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!bytes.length) throw new Error("Empty RVC response");

  // MP3 responses also go through the final decoder check in prepareLineAudio.
  const result = bytes.toString("ascii", 0, 4) === "RIFF" ? await encodeWav(bytes, deadline) : bytes;
  if (performance.now() >= deadline) throw new Error("RVC timed out");
  return result;
}

// RVC returns little-endian PCM or float WAV. Read RIFF chunks rather than
// assuming a fixed 44-byte header (e.g. LIST and fact chunks may be present).
async function encodeWav(wav, deadline) {
  if (wav.toString("ascii", 8, 12) !== "WAVE" || wav.readUInt32LE(4) + 8 !== wav.length) {
    throw new Error("Invalid RVC WAV header");
  }
  let fmt, data;
  for (let pos = 12; pos + 8 <= wav.length;) {
    const name = wav.toString("ascii", pos, pos + 4);
    const size = wav.readUInt32LE(pos + 4);
    const end = pos + 8 + size;
    if (end > wav.length) throw new Error("Truncated RVC WAV");
    if (name === "fmt ") fmt = wav.subarray(pos + 8, end);
    if (name === "data") data = wav.subarray(pos + 8, end);
    pos = end + (size % 2);
  }
  if (!fmt || fmt.length < 16 || !data?.length) throw new Error("Missing RVC WAV audio");
  const format = fmt.readUInt16LE(0);
  const channels = fmt.readUInt16LE(2);
  const sampleRate = fmt.readUInt32LE(4);
  const stride = fmt.readUInt16LE(12);
  const bits = fmt.readUInt16LE(14);
  const pcm = format === 1 && [16, 24, 32].includes(bits);
  const float = format === 3 && bits === 32;
  if ((!pcm && !float) || ![1, 2].includes(channels) || sampleRate < 8000 || sampleRate > 48000 ||
      stride !== channels * bits / 8 || data.length % stride !== 0) {
    throw new Error("Unsupported RVC WAV format");
  }

  // No system ffmpeg or native binaries required on Vercel.
  const { Mp3Encoder } = await import("@breezystack/lamejs");
  const encoder = new Mp3Encoder(channels, sampleRate, 128);
  const chunks = [];
  const frameSize = 1152;
  const samples = Array.from({ length: channels }, () => new Int16Array(frameSize));
  for (let offset = 0; offset < data.length; offset += frameSize * stride) {
    // AbortSignal can't interrupt synchronous encoding.
    if (performance.now() >= deadline) throw new Error("RVC encoding timed out");
    const length = Math.min(frameSize, (data.length - offset) / stride);
    for (let i = 0; i < length; i++) {
      for (let ch = 0; ch < channels; ch++) {
        const pos = offset + i * stride + ch * (bits / 8);
        const value = float ? data.readFloatLE(pos) * 32768 : data.readIntLE(pos, bits / 8) >> (bits - 16);
        if (!Number.isFinite(value)) throw new Error("Invalid RVC WAV samples");
        samples[ch][i] = Math.max(-32768, Math.min(32767, value));
      }
    }
    chunks.push(Buffer.from(encoder.encodeBuffer(...samples.map((s) => s.subarray(0, length)))));
  }
  chunks.push(Buffer.from(encoder.flush()));
  return Buffer.concat(chunks);
}
