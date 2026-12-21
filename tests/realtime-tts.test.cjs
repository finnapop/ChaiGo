const { test } = require("node:test");
const assert = require("node:assert/strict");
const { mockRealtime, sendAudio } = require("./realtime-fixture.cjs");

async function setup(t, respond, acknowledge) {
  const env = process.env;
  process.env = { ...env, OPENAI_API_KEY: "test-realtime-secret" };
  t.after(() => { process.env = env; });
  const calls = mockRealtime(t, respond, acknowledge);
  const { handleTTS } = await import("../api/chat_tts.js");
  return { calls, handleTTS };
}

test("Realtime reads the original Taiwan Mandarin script with coral and produces a playable MP3", async (t) => {
  const { calls, handleTTS } = await setup(t, (send) => sendAudio(send));
  const { getAudioDuration } = await import("../api/chat_audio.js");
  const script = "你好！今天要一起喝咖啡嗎？";
  const buffer = await handleTTS(script, { userId: "line-user" });
  assert.equal(calls.length, 1);
  const { host, path, headers, events } = calls[0];
  assert.equal(host, "api.openai.com");
  assert.equal(path, "/v1/realtime?model=gpt-realtime-2.1-mini");
  assert.equal(headers.authorization, "Bearer test-realtime-secret");
  assert.match(headers["openai-safety-identifier"], /^[a-f0-9]{64}$/);
  assert.deepEqual(events.map((e) => e.type), ["session.update", "conversation.item.create", "response.create"]);
  assert.equal(events[0].session.type, "realtime");
  assert.deepEqual(events[0].session.audio.output, { voice: "coral", format: { type: "audio/pcm", rate: 24000 } });
  assert.match(events[0].session.instructions, /逐字朗讀/);
  assert.match(events[0].session.instructions, /台灣華語/);
  assert.deepEqual(events[1].item, { type: "message", role: "user", content: [{ type: "input_text", text: script }] });
  assert.deepEqual(events[2].response.output_modalities, ["audio"]);
  assert.equal(await getAudioDuration(buffer), 2064);
});

test("Realtime discards partial audio, failed outcomes, invalid PCM and interrupted sessions", async (t) => {
  let respond;
  const { handleTTS } = await setup(t, (send, peer) => respond(send, peer));
  for (const status of ["failed", "cancelled", "incomplete"]) {
    respond = (send) => {
      send({ type: "response.output_audio.delta", delta: "AAABAA==" });
      send({ type: "response.output_audio.done" });
      send({ type: "response.done", response: { status } });
    };
    await assert.rejects(handleTTS("你好"), /REALTIME_INCOMPLETE/);
  }
  respond = (send) => {
    send({ type: "response.output_audio.done" });
    send({ type: "response.done", response: { status: "completed" } });
  };
  await assert.rejects(handleTTS("你好"), /REALTIME_INVALID_AUDIO/);
  respond = (send, peer) => peer.close();
  await assert.rejects(handleTTS("你好"), /REALTIME_DISCONNECTED/);
  respond = () => {};
  await assert.rejects(handleTTS("你好", { deadline: performance.now() + 80 }), /REALTIME_TIMEOUT/);
});

test("Realtime checks the negotiated sample format before sending Dify's script", async (t) => {
  const { calls, handleTTS } = await setup(t, () => {}, () => ({
    audio: { output: { format: { type: "audio/pcmu" } } },
  }));
  await assert.rejects(handleTTS("你好"), /REALTIME_FORMAT_MISMATCH/);
  assert.deepEqual(calls[0].events.map((event) => event.type), ["session.update"]);
});

test("Realtime refuses to connect without an API key, script or remaining time", async (t) => {
  const { handleTTS, calls } = await setup(t, () => {});
  await assert.rejects(handleTTS(" "), /TTS_EMPTY_TEXT/);
  await assert.rejects(handleTTS("你好", { deadline: 0 }), /REALTIME_TIMEOUT/);
  delete process.env.OPENAI_API_KEY;
  await assert.rejects(handleTTS("你好"), /REALTIME_KEY_MISSING/);
  assert.equal(calls.length, 0);
});
