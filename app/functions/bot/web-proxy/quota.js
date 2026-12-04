const { STATE_COLLECTION, CANVAS_DOC } = require("./state");
const { createRateLimits } = require("./limits");

const RATE_COLLECTION = "ratelimit";
const WINDOW_MS = 60 * 1000;

function createQuota({ db, now = () => Date.now() }) {
  const canvas = db.collection(STATE_COLLECTION).doc(CANVAS_DOC);
  const limits = createRateLimits({ db });

  async function usage(userId) {
    const at = now();
    const window = Math.floor(at / WINDOW_MS);
    const counter = db.collection(RATE_COLLECTION).doc(`${userId}_${window}`);
    const [stateSnap, counterSnap, limit] = await Promise.all([canvas.get(), counter.get(), limits.limitFor(userId)]);
    const used = counterSnap.exists ? counterSnap.data().count : 0;
    return {
      paused: stateSnap.exists && stateSnap.data().paused === true,
      limit,
      left: Math.max(0, limit - used),
      resetInMs: (window + 1) * WINDOW_MS - at
    };
  }

  // NOTE: A read-only pre-check, not a transaction: concurrent requests can all pass it.
  // draw-pixel's transaction is the authority on the quota.
  async function check(userId, area) {
    const { paused, limit, left, resetInMs } = await usage(userId);
    if (paused) return { status: "paused" };
    if (left <= 0) {
      return { status: "rate_limited", limit, resetInMs, retryAfterSeconds: Math.ceil(resetInMs / 1000) };
    }
    const accepted = Math.min(area, left);
    return { status: "ok", accepted, limit, remaining: left - accepted, resetInMs };
  }

  // What the website shows, so an admin's /admin ratelimit reaches it without a draw.
  async function read(userId) {
    const { paused, limit, left, resetInMs } = await usage(userId);
    return { paused, limit, remaining: left, resetInMs };
  }

  return { check, read };
}

module.exports = { createQuota, RATE_COLLECTION, WINDOW_MS };
