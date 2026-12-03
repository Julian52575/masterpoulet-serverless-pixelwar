const { STATE_COLLECTION, CANVAS_DOC } = require("./state");
const { createRateLimits } = require("./limits");

const RATE_COLLECTION = "ratelimit";
const WINDOW_MS = 60 * 1000;

function createQuota({ db, now = () => Date.now() }) {
  const canvas = db.collection(STATE_COLLECTION).doc(CANVAS_DOC);
  const limits = createRateLimits({ db });

  // NOTE: A read-only pre-check, not a transaction: concurrent requests can all pass it.
  // draw-pixel's transaction is the authority on the quota.
  async function check(userId, area) {
    const at = now();
    const window = Math.floor(at / WINDOW_MS);
    const counter = db.collection(RATE_COLLECTION).doc(`${userId}_${window}`);
    const [stateSnap, counterSnap, limit] = await Promise.all([canvas.get(), counter.get(), limits.limitFor(userId)]);

    if (stateSnap.exists && stateSnap.data().paused === true) return { status: "paused" };

    const used = counterSnap.exists ? counterSnap.data().count : 0;
    const left = limit - used;
    const resetInMs = (window + 1) * WINDOW_MS - at;
    if (left <= 0) {
      return { status: "rate_limited", limit, resetInMs, retryAfterSeconds: Math.ceil(resetInMs / 1000) };
    }
    const accepted = Math.min(area, left);
    return { status: "ok", accepted, limit, remaining: left - accepted, resetInMs };
  }

  return { check };
}

module.exports = { createQuota, RATE_COLLECTION, WINDOW_MS };
