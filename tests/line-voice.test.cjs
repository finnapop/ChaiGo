const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const { join } = require("node:path");
const { Readable } = require("node:stream");
const apiRequire = createRequire(join(__dirname, "../api/package.json"));
const { MockAgent, getGlobalDispatcher, setGlobalDispatcher } = apiRequire("undici");

const audio = (name) => readFileSync(join(__dirname, "../ToneGame/audio", name));
const original = audio("lv1/ma_01.mp3");
const converted = audio("lv1/qi_04.mp3");

function voiceEnv(t) {
  const saved = process.env;
  process.env = {
    ...saved,
    RVC_API_URL: "https://rvc.test/",
    LINE_CHANNEL_ACCESS_TOKEN: "test",
    OPENAI_API_KEY: "test",
    DIFY_API_KEY: "test",
    BLOB_READ_WRITE_TOKEN: "vercel_blob_rw_teststore_token",
    VERCEL_BLOB_API_URL: "https://blob.test",
  };
  delete process.env.LINE_CHANNEL_SECRET;
  delete process.env.DATABASE_URL;
  delete process.env.RVC_ENABLED;
  t.after(() => { process.env = saved; });
}

function pcmWav() {
  const rate = 24000;
  const frames = rate * 2;
  const wav = Buffer.alloc(44 + frames * 2);
  wav.write("RIFF");
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(frames * 2, 40);
  for (let i = 0; i < frames; i++) {
    wav.writeInt16LE(10000 * Math.sin(i * 2 * Math.PI * 440 / rate), 44 + i * 2);
  }
  return wav;
}

test("LINE duration is measured in milliseconds and rejects unplayable audio", async () => {
  const { getAudioDuration } = await import("../api/chat_audio.js");
  assert.equal(await getAudioDuration(original), 1380);
  assert.equal(await getAudioDuration(converted), 3060);
  await assert.rejects(getAudioDuration(Buffer.from("not audio")));
  await assert.rejects(getAudioDuration(Buffer.from([0xff, 0xfb, 0x90, 0x64])));
});

test("only an explicit true enables RVC, even with a tunnel URL configured", async (t) => {
  voiceEnv(t);
  const { prepareLineAudio } = await import("../api/chat_audio.js");
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response(converted));
  for (const value of [undefined, "false", "1", "TRUE", ""]) {
    if (value !== undefined) process.env.RVC_ENABLED = value;
    const result = await prepareLineAudio(original);
    assert.equal(result.buffer, original);
    assert.equal(result.duration, 1380);
  }
  assert.equal(fetch.mock.callCount(), 0);
  process.env.RVC_ENABLED = "true";
  const result = await prepareLineAudio(original);
  assert.deepEqual(result, { buffer: converted, duration: 3060 });
  assert.equal(fetch.mock.callCount(), 1);
  const [url, options] = fetch.mock.calls[0].arguments;
  assert.equal(url, "https://rvc.test/convert");
  assert.equal(options.method, "POST");
  const file = options.body.get("audio");
  assert.equal(file.type, "audio/mpeg");
  assert.equal(file.name, "tts.mp3");
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), original);
});

test("missing RVC URL, network failures and invalid conversion results preserve the original MP3", async (t) => {
  voiceEnv(t);
  process.env.RVC_ENABLED = "true";
  const { prepareLineAudio } = await import("../api/chat_audio.js");
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response(converted));
  delete process.env.RVC_API_URL;
  assert.equal((await prepareLineAudio(original)).buffer, original);
  assert.equal(fetch.mock.callCount(), 0);
  process.env.RVC_API_URL = "https://rvc.test";
  for (const fail of [
    () => { throw new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } }); },
    () => new Response("failed", { status: 502 }),
    () => new Response(),
    () => new Response("<html>cloudflare tunnel unavailable</html>"),
    () => new Response(pcmWav().subarray(0, 80)),
    () => new Response(Buffer.from([0xff, 0xfb, 0x90, 0x64])),
  ]) {
    fetch.mock.mockImplementation(fail);
    const result = await prepareLineAudio(original);
    assert.equal(result.buffer, original);
    assert.equal(result.duration, 1380);
  }
  assert.equal(fetch.mock.callCount(), 6);
});

test("an RVC timeout while waiting for headers or reading audio aborts and falls back", async (t) => {
  voiceEnv(t);
  process.env.RVC_ENABLED = "true";
  const { prepareLineAudio } = await import("../api/chat_audio.js");
  const timeout = t.mock.method(AbortSignal, "timeout", () => {
    const controller = new AbortController();
    setImmediate(() => controller.abort(new DOMException("Timeout", "TimeoutError")));
    return controller.signal;
  });
  for (const pendingBody of [false, true]) {
    let aborted = false;
    const fetch = t.mock.method(globalThis, "fetch", async (_, { signal }) => {
      const wait = () => new Promise((_, reject) => {
        signal.addEventListener("abort", () => {
          aborted = true;
          reject(signal.reason);
        }, { once: true });
      });
      return pendingBody ? { ok: true, arrayBuffer: wait } : wait();
    });
    assert.equal((await prepareLineAudio(original)).buffer, original);
    assert.equal(aborted, true);
    assert.equal(timeout.mock.calls.at(-1).arguments[0], 5000);
    fetch.mock.restore();
  }
});

test("LINE webhook uses STT, Dify, one TTS and one public MP3 for each voice reply", async (t) => {
  voiceEnv(t);
  // Exercise the real Blob SDK but intercept its HTTP transport.
  const dispatcher = getGlobalDispatcher();
  const agent = new MockAgent();
  agent.disableNetConnect();
  setGlobalDispatcher(agent);
  t.after(async () => {
    setGlobalDispatcher(dispatcher);
    await agent.close();
  });
  const uploads = [];
  agent.get("https://blob.test").intercept({ method: "PUT", path: /.*/ }).reply(200, (request) => {
    const pathname = new URL(request.path, "https://blob.test").searchParams.get("pathname");
    const headers = new Headers(request.headers);
    const contentType = headers.get("x-content-type");
    const url = "https://public.test/" + pathname;
    uploads.push({ url, contentType, access: headers.get("x-vercel-blob-access"), body: Buffer.from(request.body) });
    return { url, pathname, contentType };
  }).persist();

  const replies = [], queries = [], speech = [], recordings = [];
  const recording = audio("lv3/大家好.m4a");
  let transcript = "大家好";
  let rvcResponse;
  let rvcCalls = 0;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    switch (url) {
      case "https://api-data.line.me/v2/bot/message/voice-id/content":
        return new Response(recording, { headers: { "Content-Type": "audio/mp4" } });
      case "https://api.openai.com/v1/audio/transcriptions":
        recordings.push(options.body.get("file"));
        return Response.json({ text: transcript });
      case "https://api.dify.ai/v1/chat-messages":
        queries.push(JSON.parse(options.body).query);
        return Response.json({ answer: "你好！" });
      case "https://api.openai.com/v1/audio/speech":
        speech.push(JSON.parse(options.body));
        return new Response(original, { headers: { "Content-Type": "audio/mpeg" } });
      case "https://rvc.test/convert":
        rvcCalls++;
        if (!rvcResponse) throw new TypeError("fetch failed", { cause: { code: "ENOTFOUND" } });
        return new Response(rvcResponse, { headers: { "Content-Type": "audio/wav" } });
      case "https://api.line.me/v2/bot/message/reply":
        replies.push(JSON.parse(options.body));
        return Response.json({});
      default:
        throw new Error("Unexpected request " + url);
    }
  });

  const { default: handler } = await import("../api/webhook.js");
  async function send(message) {
    const count = replies.length;
    const replyToken = "token-" + count;
    const event = { type: "message", source: { userId: "test-user" }, replyToken, message };
    const req = Readable.from([Buffer.from(JSON.stringify({ events: [event] }))]);
    req.method = "POST";
    const res = { status(code) { this.code = code; return this; }, json(data) { this.data = data; } };
    await handler(req, res);
    assert.equal(res.code, 200);
    assert.deepEqual(res.data, { ok: true });
    assert.equal(replies.length, count + 1);
    assert.equal(replies[count].replyToken, replyToken);
    return replies[count].messages;
  }
  await send({ type: "text", text: "チャット START！" });
  assert.deepEqual(await send({ type: "text", text: "哈囉" }), [{ type: "text", text: "你好！" }]);
  assert.deepEqual(queries, ["哈囉"]);
  assert.equal(speech.length, 0);
  const scenarios = [
    { enabled: "false", duration: 1380, calls: 0 },
    { enabled: "true", duration: 1380, calls: 1 }, // DNS error
    { enabled: "true", duration: 2064, calls: 2, wav: pcmWav() }, // includes MP3 padding
  ];
  for (const [index, { enabled, duration, calls, wav }] of scenarios.entries()) {
    process.env.RVC_ENABLED = enabled;
    rvcResponse = wav;
    const messages = await send({ type: "audio", id: "voice-id" });
    assert.equal(recordings.length, index + 1);
    assert.equal(recordings[index].size, recording.length);
    assert.equal(queries[index + 1], "大家好");
    assert.equal(speech.length, index + 1);
    assert.equal(speech[index].input, "你好！");
    assert.equal(speech[index].response_format, "mp3");
    assert.equal(rvcCalls, calls);
    assert.equal(uploads.length, index + 1);
    const upload = uploads[index];
    assert.equal(upload.access, "public");
    assert.equal(upload.contentType, "audio/mpeg");
    assert.match(upload.url, /^https:\/\/public\.test\/audio\/.+\.mp3$/);
    if (wav) assert.equal(upload.body[0], 0xff); // MPEG frame sync, no WAV header
    else assert.deepEqual(upload.body, original);
    assert.deepEqual(messages, [{ type: "audio", originalContentUrl: upload.url, duration }]);
  }
  transcript = "長".repeat(101);
  const [tooLong] = await send({ type: "audio", id: "voice-id" });
  assert.equal(tooLong.type, "text");
  assert.match(tooLong.text, /もう少し短く/);
  assert.equal(queries.length, 4);
  assert.equal(speech.length, 3);
  assert.equal(uploads.length, 3);
});
