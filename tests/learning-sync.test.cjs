const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");

const client = readFileSync(join(__dirname, "../learning-sync.js"), "utf8");

test("a guest selects browser storage, and an account cannot reuse another account's round adapter", async () => {
  let user = null;
  const requests = [];
  const window = {
    ChaiGoLineSession: { read: async () => user },
    ChaiGoMissionProgress: {},
  };
  runInNewContext(client, {
    window,
    fetch: async (url, options) => {
      requests.push({ url, ...options });
      return { ok: true, json: async () => ({ summary: { score: 3 } }) };
    },
  });

  assert.equal(await window.ChaiGoLearningSync.current(), null);
  assert.equal(requests.length, 0);
  user = { userId: "account-a" };
  const accountA = await window.ChaiGoLearningSync.current();
  await accountA.tone.completeSession("round-a");
  assert.equal(requests[0].headers["X-Chaigo-Account"], "account-a");
  assert.deepEqual(JSON.parse(requests[0].body), {
    operation: "complete", game: "tone", session_id: "round-a",
  });
  user = { userId: "account-b" };
  await assert.rejects(accountA.tone.completeSession("round-a"), /アカウントが変わりました/);
  await assert.rejects(accountA.previewGuest({ sessions: [] }), /アカウントが変わりました/);
  await assert.rejects(accountA.importGuest({ sessions: [] }), /アカウントが変わりました/);
  assert.equal(requests.length, 1);
  const accountB = await window.ChaiGoLearningSync.current();
  await accountB.guestImportStatus();
  assert.deepEqual(JSON.parse(requests[1].body), { operation: "guestImportStatus" });
  assert.equal(requests[1].headers["X-Chaigo-Account"], "account-b");
});

test("the learning endpoint checks the signed session, origin and account before using the database", async () => {
  const { learning } = await import("../api/auth/_learning.js");
  const { SESSION_COOKIE, sealCookie } = await import("../api/auth/_session.js");
  const oldKey = process.env.SESSION_SECRET;
  const oldCallback = process.env.LINE_LOGIN_CALLBACK_URL;
  process.env.SESSION_SECRET = "ab".repeat(32);
  process.env.LINE_LOGIN_CALLBACK_URL = "https://example.test/api/auth/line/callback";

  async function call(headers = {}, body = { operation: "history" }) {
    const res = {
      headers: {},
      setHeader(name, value) { this.headers[name] = value; },
      status(value) { this.statusCode = value; return this; },
      json(value) { this.body = value; },
    };
    await learning({
      method: "POST",
      headers: {
        host: "example.test", origin: "https://example.test", "x-chaigo-account": "account-a", ...headers,
      },
      body,
    }, res);
    assert.equal(res.headers["Cache-Control"], "no-store");
    return res.statusCode;
  }

  try {
    const cookie = sealCookie(SESSION_COOKIE, { user: { userId: "account-a" } }, 120,
      Buffer.from(process.env.SESSION_SECRET, "hex")).split(";")[0];
    assert.equal(await call(), 401);
    assert.equal(await call({ cookie: cookie + "wrong" }), 401);
    assert.equal(await call({ cookie, origin: "https://other.test" }), 403);
    assert.equal(await call({ cookie, "x-chaigo-account": "account-b" }, { operation: "history", userId: "account-b" }), 409);
    assert.equal(await call({ cookie }, { operation: "unknown" }), 400);
  } finally {
    if (oldKey === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = oldKey;
    if (oldCallback === undefined) delete process.env.LINE_LOGIN_CALLBACK_URL;
    else process.env.LINE_LOGIN_CALLBACK_URL = oldCallback;
  }
});
