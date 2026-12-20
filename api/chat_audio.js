// LINE accepts MP3 or M4A. This pipeline always delivers MP3, including RVC output.
const MAX_MP3_BYTES = 200_000_000;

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
  if (bytes.length > MAX_MP3_BYTES || !hasMp3Header(bytes)) {
    throw new Error("Invalid or oversized LINE MP3");
  }

  // Count decoded samples, including for VBR and streamed MP3s without a duration tag.
  const { MPEGDecoder } = await import("mpg123-decoder");
  const decoder = new MPEGDecoder();
  await decoder.ready;
  try {
    let seconds = 0;
    const chunkSize = 64 * 1024;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      const result = decoder.decode(bytes.subarray(i, i + chunkSize));
      if (result.errors.length) throw new Error("MP3 decoding failed");
      if (result.samplesDecoded) seconds += result.samplesDecoded / result.sampleRate;
    }
    const duration = Math.round(seconds * 1000);
    if (!Number.isSafeInteger(duration) || duration <= 0) throw new Error("No playable MP3 audio");
    return duration;
  } finally {
    decoder.free();
  }
}

export async function prepareLineAudio(ttsAudio) {
  const original = Buffer.isBuffer(ttsAudio) ? ttsAudio : Buffer.from(ttsAudio);
  if (process.env.RVC_ENABLED === "true") {
    try {
      const { handleRVC } = await import("./chat_rvc.js");
      const converted = await handleRVC(original);
      const duration = await getAudioDuration(converted);
      console.info("[Voice Chat] Using RVC MP3", { duration });
      return { buffer: converted, duration };
    } catch (error) {
      // Only RVC is optional. Never retry TTS or consume a second LINE reply token.
      console.warn("[Voice Chat] RVC failed, using original TTS", error?.cause?.code ?? error?.message);
    }
  }
  const duration = await getAudioDuration(original);
  console.info("[Voice Chat] Using OpenAI TTS MP3", { duration });
  return { buffer: original, duration };
}
