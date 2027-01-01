const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const { join } = require("node:path");
const { Readable } = require("node:stream");
const { mockRealtime, sendAudio } = require("./realtime-fixture.cjs");
const apiRequire = createRequire(join(__dirname, "../api/package.json"));
const { MockAgent, getGlobalDispatcher, setGlobalDispatcher } = apiRequire("undici");

const audio = (name) => readFileSync(join(__dirname, "../ToneGame/audio", name));
const original = audio("lv1/ma_01.mp3");
const converted = audio("lv3/大家好.m4a");

function voiceEnv(t) {
  const saved = process.env;
  process.env = {
    ...saved,
    RVC_API_URL: "https://rvc.test/",
    RVC_API_KEY: "test-rvc-key",
    LINE_CHANNEL_ACCESS_TOKEN: "test",
    OPENAI_API_KEY: "test-openai-secret",
    DIFY_API_KEY: "test",
    BLOB_READ_WRITE_TOKEN: "vercel_blob_rw_teststore_token",
    VERCEL_BLOB_API_URL: "https://blob.test",
  };
  delete process.env.LINE_CHANNEL_SECRET;
  delete process.env.DATABASE_URL;
  delete process.env.RVC_ENABLED;
  delete process.env.RVC_TIMEOUT_MS;
  t.after(() => { process.env = saved; });
}

test("LINE duration is measured in milliseconds and rejects unplayable audio", async () => {
  const { getAudioDuration } = await import("../api/chat_audio.js");
  assert.equal(await getAudioDuration(original), 1380);
  assert.equal(await getAudioDuration(audio("lv1/qi_04.mp3")), 3060);
  assert.equal(await getAudioDuration(converted), 2200);
  const badSizes = Buffer.from(converted);
  badSizes.writeUInt32BE(1, badSizes.indexOf("stsz") + 16);
  await assert.rejects(getAudioDuration(badSizes), /RVC_INVALID_M4A/);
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
    assert.equal(result.source, "tts");
    assert.equal(result.buffer, original);
    assert.equal(result.duration, 1380);
  }
  assert.equal(fetch.mock.callCount(), 0);
  process.env.RVC_ENABLED = "true";
  const result = await prepareLineAudio(original);
  assert.deepEqual(result, { buffer: converted, duration: 2200, source: "rvc", format: "m4a" });
  assert.equal(fetch.mock.callCount(), 1);
  const [url, options] = fetch.mock.calls[0].arguments;
  assert.equal(url, "https://rvc.test/convert");
  assert.equal(options.method, "POST");
  assert.equal(new Headers(options.headers).get("x-api-key"), "test-rvc-key");
  assert.equal(options.redirect, "error");
  const file = options.body.get("audio");
  assert.equal(file.type, "audio/mpeg");
  assert.equal(file.name, "tts.mp3");
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), original);
  process.env.RVC_API_URL = "https://rvc.test/strawberry/convert/";
  assert.equal((await prepareLineAudio(original)).source, "rvc");
  assert.equal(fetch.mock.calls[1].arguments[0], "https://rvc.test/strawberry/convert");
});

test("RVC never sends credentials to a public HTTP URL or audio without a key", async (t) => {
  voiceEnv(t);
  process.env.RVC_ENABLED = "true";
  const { prepareLineAudio } = await import("../api/chat_audio.js");
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response(converted));
  process.env.RVC_API_URL = "http://rvc.test";
  assert.equal((await prepareLineAudio(original)).buffer, original);
  process.env.RVC_API_URL = "https://rvc.test";
  delete process.env.RVC_API_KEY;
  assert.equal((await prepareLineAudio(original)).buffer, original);
  assert.equal(fetch.mock.callCount(), 0);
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
  const failures = [
    () => { throw new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } }); },
    () => new Response("unauthorized", { status: 401 }),
    () => new Response("busy", { status: 503 }),
    () => new Response("failed", { status: 502 }),
    () => new Response(),
    () => new Response("<html>cloudflare tunnel unavailable</html>"),
    () => new Response(original, { headers: { "Content-Type": "audio/mp4" } }),
    () => new Response("RIFF", { headers: { "Content-Type": "audio/wav" } }),
    () => new Response(converted, { headers: { "Content-Length": "10000000" } }),
    () => new Response(new Uint8Array(8 * 1024 * 1024 + 1)),
    () => new Response(audio("lv3/大家好.m4a").subarray(0, 2000)),
    () => new Response(Buffer.from(audio("lv3/大家好.m4a").toString("latin1").replace("mp4a", "avc1"), "latin1")),
    () => new Response(Buffer.from([0xff, 0xfb, 0x90, 0x64])),
  ];
  for (const fail of failures) {
    fetch.mock.mockImplementation(fail);
    const result = await prepareLineAudio(original);
    assert.equal(result.source, "fallback");
    assert.equal(result.buffer, original);
    assert.equal(result.duration, 1380);
  }
  assert.equal(fetch.mock.callCount(), failures.length);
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
    if (pendingBody) process.env.RVC_TIMEOUT_MS = "15000";
    let aborted = false;
    const fetch = t.mock.method(globalThis, "fetch", async (_, { signal }) => {
      const wait = () => new Promise((_, reject) => {
        signal.addEventListener("abort", () => {
          aborted = true;
          reject(signal.reason);
        }, { once: true });
      });
      if (!pendingBody) return wait();
      return new Response(new ReadableStream({
        start(controller) {
          controller.enqueue(converted.subarray(0, 32));
          wait().catch((error) => controller.error(error));
        },
      }));
    });
    const result = await prepareLineAudio(original);
    assert.equal(result.buffer, original);
    assert.equal(result.reason, "RVC_TIMEOUT");
    assert.equal(aborted, true);
    assert.equal(timeout.mock.calls.at(-1).arguments[0], pendingBody ? 15000 : 20000);
    fetch.mock.restore();
  }
});

test("RVC cannot use the time reserved for Blob and LINE or receive invalid TTS data", async (t) => {
  voiceEnv(t);
  process.env.RVC_ENABLED = "true";
  const { prepareLineAudio } = await import("../api/chat_audio.js");
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response(converted));
  const result = await prepareLineAudio(original, performance.now() - 1);
  assert.equal(result.buffer, original);
  assert.equal(result.reason, "RVC_TIME_BUDGET");
  await assert.rejects(prepareLineAudio(Buffer.from("error page")), /TTS_INVALID_MP3/);
  assert.equal(fetch.mock.callCount(), 0);
});

test("LINE uploads each RVC M4A unchanged or falls back to one original TTS MP3", async (t) => {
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
  let badBlobUrl = false;
  agent.get("https://blob.test").intercept({ method: "PUT", path: /.*/ }).reply(200, (request) => {
    const pathname = new URL(request.path, "https://blob.test").searchParams.get("pathname");
    const headers = new Headers(request.headers);
    const contentType = headers.get("x-content-type");
    const url = (badBlobUrl ? "http" : "https") + "://public.test/" + pathname;
    uploads.push({ url, contentType, access: headers.get("x-vercel-blob-access"), body: Buffer.from(request.body) });
    return { url, pathname, contentType };
  }).persist();

  const replies = [], queries = [], recordings = [];
  const logs = [];
  for (const level of ["info", "error", "warn", "log"]) {
    t.mock.method(console, level, (...args) => logs.push(args));
  }
  const recording = audio("lv3/大家好.m4a");
  let transcript = "大家好";
  let rvcResponse;
  let ttsFails = false;
  let rvcInput;
  const speech = mockRealtime(t, (send) => {
    if (ttsFails) return send({ type: "error", error: { message: "echo " + process.env.OPENAI_API_KEY } });
    sendAudio(send);
  });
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
      case "https://rvc.test/convert":
        rvcCalls++;
        rvcInput = Buffer.from(await options.body.get("audio").arrayBuffer());
        return rvcResponse();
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
  const [greeting] = await send({ type: "text", text: "チャット START！" });
  assert.doesNotMatch(greeting.text, /音声返信はAI/);
  assert.deepEqual(await send({ type: "text", text: "哈囉" }), [{ type: "text", text: "你好！" }]);
  assert.deepEqual(queries, ["哈囉"]);
  assert.equal(speech.length, 0);
  const scenarios = [
    { source: "tts" },
    { source: "fallback", reason: "ENOTFOUND", respond() {
      throw new TypeError("fetch failed", { cause: { code: "ENOTFOUND" } });
    } },
    { source: "fallback", reason: "RVC_HTTP_401", respond: () =>
      new Response(process.env.RVC_API_KEY, { status: 401 }) },
    { source: "fallback", reason: "REQUEST_FAILED", respond() {
      throw new Error("sensitive " + process.env.RVC_API_KEY, { cause: { code: process.env.RVC_API_KEY } });
    } },
    { source: "fallback", reason: "RVC_INVALID_M4A", respond: () =>
      new Response(converted.subarray(0, 256), { headers: { "Content-Type": "audio/mp4" } }) },
    { source: "rvc", respond: () => new Response(converted, { headers: { "Content-Type": "audio/mp4" } }) },
  ];
  for (const [index, { source, reason, respond }] of scenarios.entries()) {
    process.env.RVC_ENABLED = String(source !== "tts");
    rvcResponse = respond;
    const m4a = source === "rvc";
    const duration = m4a ? 2200 : 2064;
    const messages = await send({ type: "audio", id: "voice-id" });
    assert.equal(recordings.length, index + 1);
    assert.equal(recordings[index].size, recording.length);
    assert.equal(queries[index + 1], "大家好");
    assert.equal(speech.length, index + 1);
    assert.equal(speech[index].events[1].item.content[0].text, "你好！");
    assert.equal(speech[index].path, "/v1/realtime?model=gpt-realtime-2.1-mini");
    assert.equal(rvcCalls, index);
    assert.equal(uploads.length, index + 1);
    const upload = uploads[index];
    assert.equal(upload.access, "public");
    assert.equal(upload.contentType, m4a ? "audio/mp4" : "audio/mpeg");
    assert.match(upload.url, /^https:\/\/public\.test\/audio\/.+/);
    assert.equal(upload.url.endsWith(m4a ? ".m4a" : ".mp3"), true);
    assert.deepEqual(upload.body, m4a ? converted : uploads[0].body);
    if (index) assert.deepEqual(rvcInput, uploads[0].body);
    const [label, details] = logs.at(-1);
    assert.equal(label, "[Voice Chat] Audio uploaded");
    assert.equal(details.source, source);
    assert.equal(details.reason, reason);
    assert.equal(details.duration, duration);
    assert.deepEqual(messages, [{ type: "audio", originalContentUrl: upload.url, duration }]);
  }
  transcript = "長".repeat(101);
  const [tooLong] = await send({ type: "audio", id: "voice-id" });
  assert.equal(tooLong.type, "text");
  assert.match(tooLong.text, /もう少し短く/);
  assert.equal(queries.length, scenarios.length + 1);
  assert.equal(speech.length, scenarios.length);
  assert.equal(uploads.length, scenarios.length);

  transcript = "語音";
  badBlobUrl = true;
  const [invalidUrlReply] = await send({ type: "audio", id: "voice-id" });
  assert.equal(invalidUrlReply.type, "text");
  assert.equal(logs.at(-1)[1], "BLOB_INVALID_URL");
  const uploadsBeforeFailure = uploads.length;
  ttsFails = true;
  const [failed] = await send({ type: "audio", id: "voice-id" });
  assert.deepEqual(failed, { type: "text", text: "你好！" });
  assert.equal(uploads.length, uploadsBeforeFailure);
  assert.equal(logs.at(-1)[1], "REALTIME_API_ERROR");
  const output = require("node:util").inspect(logs, { depth: null });
  for (const secret of [process.env.RVC_API_KEY, process.env.OPENAI_API_KEY, "大家好", "你好！"]) {
    assert.equal(output.includes(secret), false, "logs must omit keys, transcripts and Dify replies");
  }
});
