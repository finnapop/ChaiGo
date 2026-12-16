const test = require("node:test");
const assert = require("node:assert/strict");
const { existsSync } = require("node:fs");
const { join } = require("node:path");
const { BADGES, applyProgress } = require("../mission-progress.js");

const partners = BADGES.filter((badge) => badge.partnerId);

function wallet(points, ...receipts) {
  const ledger = new Map([["checkin", { id: "checkin", type: "checkin", points }]]);
  for (const entry of receipts) ledger.set(entry.id, entry);
  return (action) => applyProgress([...ledger.values()], [], action, (entry) => {
    ledger.set(entry.id, entry);
  }, false, {});
}

test("the five character badges have distinct portraits, colors and receipt IDs", () => {
  assert.deepEqual(partners.map((badge) => badge.name), ["寶寶", "花花", "小音", "草莓", "雷醬"]);
  assert.equal(new Set(BADGES.map((badge) => badge.id)).size, BADGES.length);
  assert.equal(new Set(partners.map((badge) => badge.color)).size, 5);
  assert.equal(new Set(partners.map((badge) => badge.image)).size, 5);
  for (const badge of partners) {
    assert.equal(badge.cost, 200);
    assert.ok(existsSync(join(__dirname, "..", badge.image)));
  }
});

test("the original equipped chaigo badge is 寶寶 and cannot be charged again", () => {
  const update = wallet(400, {
    id: "reward:chaigo", type: "reward", rewardId: "chaigo", points: -200, equipped: true,
  });
  const baobao = partners.find((badge) => badge.partnerId === "baobao");
  assert.equal(update().equipped, baobao.id);
  assert.equal(update({ type: "redeem", id: baobao.id }).outcome, "already-redeemed");
  assert.equal(update().balance, 200);
  assert.equal(update().badges.size, 1);
});

test("perfect stages pay for a character badge and replaying the history cannot refund it", () => {
  const now = Date.parse("2026-12-16T03:00:00Z");
  const games = Array.from({ length: 40 }, (_, index) => ({
    sessionKey: `tone:${index}`, type: "tone", level: 1, score: 3, total: 3,
    timestamp: now - index * 86400000,
  }));
  const action = { type: "redeem", id: "huahua" };
  const result = applyProgress([], games, action, () => {}, false, {}, now);
  assert.equal(result.outcome, "redeemed");
  assert.equal(result.earned, 200);
  assert.equal(result.balance, 0);
  const saved = [...result.activities.values()];
  const reloaded = applyProgress(saved, games, undefined, () => {}, false, {}, now);
  assert.ok(reloaded.badges.has("huahua"));
  assert.equal(reloaded.balance, 0);
});

test("collecting and switching favorites never double-charges or equips unowned badges", () => {
  const update = wallet(1000);
  for (const [index, { id }] of partners.entries()) {
    assert.equal(update({ type: "equip", id }).outcome, "not-owned");
    const result = update({ type: "redeem", id });
    assert.equal(result.outcome, "redeemed");
    assert.equal(result.badges.size, index + 1);
    assert.equal(update({ type: "redeem", id }).outcome, "already-redeemed");
    const equipped = update({ type: "equip", id });
    assert.equal(equipped.equipped, id);
    assert.equal(equipped.balance, 1000 - (index + 1) * 200);
    assert.equal([...equipped.badges.values()].filter((badge) => badge.equipped).length, 1);
  }
  assert.equal(update({ type: "equip", id: null }).equipped, undefined);
  assert.equal(update().balance, 0);
  const insufficient = wallet(199)({ type: "redeem", id: partners[1].id });
  assert.equal(insufficient.outcome, "insufficient");
  assert.equal(insufficient.balance, 199);
  assert.equal(insufficient.badges.size, 0);
});
