const { EventEmitter } = require("node:events");
const https = require("node:https");
const { createRequire } = require("node:module");
const { join } = require("node:path");
const { duplexPair } = require("node:stream");
const { WebSocketServer } = createRequire(join(__dirname, "../api/package.json"))("ws");

// Exercise the real ws client and server with a pair of in-memory streams.
// Intercept only the HTTPS upgrade so no port, API key or Internet access is needed.
function mockRealtime(t, onResponse, acknowledge = (session) => session) {
  const server = new WebSocketServer({ noServer: true, closeTimeout: 100 });
  const calls = [];
  t.after(() => {
    for (const peer of server.clients) peer.terminate();
    server.close();
  });

  t.mock.method(https, "request", (options) => {
    const request = new EventEmitter();
    request.method = "GET";
    request.headers = Object.fromEntries(new Headers(options.headers));
    request.abort = () => {};
    request.end = () => queueMicrotask(() => {
      const [client, remote] = duplexPair();
      const call = { host: options.host, path: options.path, headers: request.headers, events: [] };
      calls.push(call);
      server.handleUpgrade(request, remote, Buffer.alloc(0), (peer) => {
        const lines = client.read().toString().trim().split("\r\n").slice(1);
        const headers = Object.fromEntries(lines.map((line) => {
          const [name, value] = line.split(": ");
          return [name.toLowerCase(), value];
        }));
        request.emit("upgrade", { statusCode: 101, headers }, client, Buffer.alloc(0));
        const send = (event) => peer.send(JSON.stringify(event));
        peer.on("message", (raw) => {
          const event = JSON.parse(raw);
          call.events.push(event);
          if (event.type === "session.update") send({ type: "session.updated", session: acknowledge(event.session) });
          if (event.type === "response.create") onResponse(send, peer);
        });
        send({ type: "session.created" });
      });
    });
    return request;
  });
  return calls;
}

const tone = Buffer.alloc(24000 * 2 * 2);
for (let i = 0; i < tone.length / 2; i++) {
  tone.writeInt16LE(12000 * Math.sin(2 * Math.PI * 440 * i / 24000), i * 2);
}

function sendAudio(send, pcm = tone) {
  // Deliberately split one sample between messages.
  for (const part of [pcm.subarray(0, 20001), pcm.subarray(20001)]) {
    send({ type: "response.output_audio.delta", delta: part.toString("base64") });
  }
  send({ type: "response.output_audio.done" });
  send({ type: "response.done", response: { status: "completed" } });
}

module.exports = { mockRealtime, sendAudio };
