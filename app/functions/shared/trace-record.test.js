const { test, describe, mock } = require("node:test");
const assert = require("node:assert/strict");
const { createTraceRecorder, buildRecord, requestIdOf, failureReason, SUCCESS_TTL_MS, FAILURE_TTL_MS } = require("./trace-record");
const { startTracing, inSpan } = require("./tracing");

startTracing({ service: "test", env: {} });

const AT = new Date("2026-11-28T10:00:00.000Z");
const later = (ms) => new Date(AT.getTime() + ms);
const isPlain = (value) => value && typeof value === "object" && !(value instanceof Date);

// Deep like Firestore's set(..., { merge: true }).
function deepMerge(target, source) {
  const out = { ...target };
  for (const [key, value] of Object.entries(source)) out[key] = isPlain(value) && isPlain(out[key]) ? deepMerge(out[key], value) : value;
  return out;
}

function memoryDb({ fail = false } = {}) {
  const docs = new Map();
  return {
    docs,
    collection: (collection) => ({
      doc: (id) => ({
        set: async (data, options) => {
          if (fail) throw new Error("firestore down");
          assert.deepEqual(options, { merge: true });
          docs.set(`${collection}/${id}`, deepMerge(docs.get(`${collection}/${id}`) ?? {}, data));
        }
      })
    })
  };
}

const silentLog = () => ({ info: mock.fn(), warn: mock.fn(), error: mock.fn() });

describe("trace records", () => {
  test("each service completes the same document without losing what the others wrote", async () => {
    const db = memoryDb();
    const proxy = createTraceRecorder({ service: "web-proxy", db, now: () => AT, log: silentLog() });
    const worker = createTraceRecorder({ service: "draw-pixel", db, now: () => later(1000), log: silentLog() });

    await proxy("req-1", {
      source: "web",
      correlationId: "corr-1",
      request: { user_id: "123", route: "pixels" },
      response: { status: 202 },
      event: { id: "msg-1", type: "web.draw", topic: "draw-pixel" }
    });
    await worker("req-1", { outcome: { ok: true } });

    assert.deepEqual(db.docs.get("traces/req-1"), {
      schema_version: 1,
      request_id: "req-1",
      source: "web",
      correlation_id: "corr-1",
      request: { user_id: "123", route: "pixels", received_at: AT, service: "web-proxy" },
      response: { status: 202, sent_at: AT, service: "web-proxy" },
      events: { "msg-1": { id: "msg-1", type: "web.draw", topic: "draw-pixel", time: AT, source: "web-proxy" } },
      outcome: { ok: true, completed_at: later(1000), service: "draw-pixel" },
      expires_at: later(1000 + SUCCESS_TTL_MS)
    });
  });

  test("keeps a failure for a week and a success for a day", () => {
    assert.deepEqual(buildRecord("r", { outcome: { ok: false, reason: "paused" } }, "s", AT).expires_at, later(FAILURE_TTL_MS));
    assert.deepEqual(buildRecord("r", { outcome: { ok: true } }, "s", AT).expires_at, later(SUCCESS_TTL_MS));
  });

  test("keeps a request without an outcome for a week, in case the outcome never comes", () => {
    assert.deepEqual(buildRecord("r", { request: { user_id: "1" } }, "s", AT).expires_at, later(FAILURE_TTL_MS));
  });

  test("a request rejected at once carries its outcome and the failure expiry", () => {
    const record = buildRecord("r", { request: {}, response: { status: 401 }, outcome: { ok: false, reason: "unauthorized" } }, "web-proxy", AT);
    assert.equal(record.request.user_id, null);
    assert.equal(record.outcome.reason, "unauthorized");
    assert.deepEqual(record.expires_at, later(FAILURE_TTL_MS));
  });

  test("a failure without a reason is an internal error, a success never has one", () => {
    assert.equal(buildRecord("r", { outcome: { ok: false } }, "s", AT).outcome.reason, "internal_error");
    assert.equal(buildRecord("r", { outcome: { ok: true, reason: "paused" } }, "s", AT).outcome.reason, undefined);
  });

  test("links the record to the active trace", async () => {
    const record = await inSpan("request", {}, async () => buildRecord("r", {}, "s", AT));
    assert.match(record.trace_id, /^[0-9a-f]{32}$/);
  });

  test("logs one line per write so Cloud Monitoring can count failures", async () => {
    const log = silentLog();
    await createTraceRecorder({ service: "web-auth", db: memoryDb(), now: () => AT, log })("r", {
      source: "web",
      request: {},
      response: { status: 302 },
      outcome: { ok: false, reason: "discord_error" }
    });
    assert.deepEqual(log.info.mock.calls[0].arguments, [
      "trace record",
      { request_id: "r", source: "web", user_id: null, status: 302, ok: false, reason: "discord_error" }
    ]);
  });

  test("never throws: a failed write, an unknown reason or source only log a warning", async () => {
    const log = silentLog();
    await createTraceRecorder({ service: "s", db: memoryDb({ fail: true }), log })("r", { outcome: { ok: true } });
    await createTraceRecorder({ service: "s", db: memoryDb(), log })("r", { outcome: { ok: false, reason: "bored" } });
    await createTraceRecorder({ service: "s", db: memoryDb(), log })("r", { source: "fax" });
    assert.equal(log.warn.mock.callCount(), 3);
    assert.equal(log.info.mock.callCount(), 0);
  });

  test("writes nothing without a request id", async () => {
    const db = memoryDb();
    await createTraceRecorder({ service: "s", db, log: silentLog() })(undefined, { outcome: { ok: true } });
    assert.equal(db.docs.size, 0);
  });
});

describe("trace helpers", () => {
  test("finds the request id, or the interaction id of an older Discord event", () => {
    assert.equal(requestIdOf({ request_id: "r", interaction_id: "i" }), "r");
    assert.equal(requestIdOf({ interaction_id: "i" }), "i");
    assert.equal(requestIdOf(undefined), undefined);
  });

  test("blames Discord for errors with an HTTP status, the service for the rest", () => {
    assert.equal(failureReason(Object.assign(new Error("429"), { status: 429 })), "discord_error");
    assert.equal(failureReason(new Error("firestore down")), "internal_error");
  });
});
