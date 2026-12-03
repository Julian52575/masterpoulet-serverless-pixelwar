const { test, describe } = require("node:test");
const assert = require("node:assert/strict");
const { createQuota, WINDOW_MS } = require("./quota");
const { fakeFirestore } = require("./fake-firestore");

const NOW = 100 * WINDOW_MS + 15000;

describe("createQuota", () => {
  test("accepts the whole area when the user has enough quota", async () => {
    const quota = createQuota({ db: fakeFirestore(), now: () => NOW });
    assert.deepEqual(await quota.check("111", 5), { status: "ok", accepted: 5, limit: 20, remaining: 15, resetInMs: 45000 });
  });

  test("accepts only what is left this minute", async () => {
    const db = fakeFirestore();
    await db.collection("ratelimit").doc("111_100").set({ count: 17 });
    const quota = createQuota({ db, now: () => NOW });
    assert.deepEqual(await quota.check("111", 9), { status: "ok", accepted: 3, limit: 20, remaining: 0, resetInMs: 45000 });
  });

  test("uses the admin override from limits/{user}", async () => {
    const db = fakeFirestore();
    await db.collection("limits").doc("111").set({ limit: 100 });
    const quota = createQuota({ db, now: () => NOW });
    assert.deepEqual(await quota.check("111", 64), { status: "ok", accepted: 64, limit: 100, remaining: 36, resetInMs: 45000 });
  });

  test("refuses when the quota is used up and says when to retry", async () => {
    const db = fakeFirestore();
    await db.collection("ratelimit").doc("111_100").set({ count: 20 });
    const quota = createQuota({ db, now: () => NOW });
    assert.deepEqual(await quota.check("111", 1), { status: "rate_limited", limit: 20, resetInMs: 45000, retryAfterSeconds: 45 });
  });

  test("ignores the counters of previous minutes", async () => {
    const db = fakeFirestore();
    await db.collection("ratelimit").doc("111_99").set({ count: 20 });
    const quota = createQuota({ db, now: () => NOW });
    assert.equal((await quota.check("111", 1)).status, "ok");
  });

  test("refuses everything while the canvas is paused", async () => {
    const db = fakeFirestore();
    await db.collection("state").doc("canvas").set({ paused: true });
    const quota = createQuota({ db, now: () => NOW });
    assert.deepEqual(await quota.check("111", 1), { status: "paused" });
  });

  test("reads the admin override and what is left without an area", async () => {
    const db = fakeFirestore();
    await db.collection("limits").doc("111").set({ limit: 100 });
    await db.collection("ratelimit").doc("111_100").set({ count: 20 });
    const quota = createQuota({ db, now: () => NOW });
    assert.deepEqual(await quota.read("111"), { paused: false, limit: 100, remaining: 80, resetInMs: 45000 });
  });

  test("reads nothing left, not a negative count, after the limit was lowered", async () => {
    const db = fakeFirestore();
    await db.collection("limits").doc("111").set({ limit: 5 });
    await db.collection("ratelimit").doc("111_100").set({ count: 20 });
    const quota = createQuota({ db, now: () => NOW });
    assert.equal((await quota.read("111")).remaining, 0);
  });

  test("never writes to Firestore", async () => {
    const db = fakeFirestore();
    await createQuota({ db, now: () => NOW }).check("111", 4);
    assert.equal(db.docs.size, 0);
  });
});
