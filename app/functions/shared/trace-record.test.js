const { test, describe, mock } = require("node:test");
const assert = require("node:assert/strict");
const { createTraceRecorder, buildRecord, requestIdOf, failureReason, MESSAGE } = require("./trace-record");
const { createLogger } = require("./logger");
const { startTracing, inSpan } = require("./tracing");

startTracing({ service: "test", env: {} });

const AT = new Date("2026-11-28T10:00:00.000Z");
const silentLog = () => ({ info: mock.fn(), warn: mock.fn(), error: mock.fn() });

describe("trace records", () => {
  test("logs one structured line holding the service's whole part of the request", async () => {
    const log = silentLog();
    await createTraceRecorder({ service: "web-proxy", now: () => AT, log })("req-1", {
      source: "web",
      correlationId: "corr-1",
      request: { user_id: "123", route: "pixel" },
      response: { status: 202 },
      event: { id: "msg-1", type: "web.draw", topic: "draw-pixel" }
    });

    assert.deepEqual(log.info.mock.calls[0].arguments, [MESSAGE, {
      schema_version: 1,
      request_id: "req-1",
      service: "web-proxy",
      source: "web",
      correlation_id: "corr-1",
      request: { user_id: "123", route: "pixel", received_at: "2026-11-28T10:00:00.000Z" },
      response: { status: 202, sent_at: "2026-11-28T10:00:00.000Z" },
      event: { id: "msg-1", type: "web.draw", topic: "draw-pixel", time: "2026-11-28T10:00:00.000Z", source: "web-proxy" }
    }]);
  });

  test("a worker's line only carries the outcome, joined to the rest by request_id", () => {
    assert.deepEqual(buildRecord("req-1", { outcome: { ok: true } }, "draw-pixel", AT), {
      schema_version: 1,
      request_id: "req-1",
      service: "draw-pixel",
      outcome: { ok: true, completed_at: "2026-11-28T10:00:00.000Z" }
    });
  });

  test("logs a failed outcome as a warning, so failures stand out in Logs Explorer", async () => {
    const log = silentLog();
    await createTraceRecorder({ service: "web-auth", now: () => AT, log })("r", { request: {}, response: { status: 302 }, outcome: { ok: false, reason: "discord_error" } });
    assert.equal(log.info.mock.callCount(), 0);
    const [message, data] = log.warn.mock.calls[0].arguments;
    assert.equal(message, MESSAGE);
    assert.equal(data.request.user_id, null);
    assert.deepEqual(data.outcome, { ok: false, reason: "discord_error", completed_at: "2026-11-28T10:00:00.000Z" });
  });

  test("a failure without a reason is an internal error, a success never has one", () => {
    assert.equal(buildRecord("r", { outcome: { ok: false } }, "s", AT).outcome.reason, "internal_error");
    assert.equal(buildRecord("r", { outcome: { ok: true, reason: "paused" } }, "s", AT).outcome.reason, undefined);
  });

  test("the line carries the Cloud Logging trace fields of the active span, linking it to Cloud Trace", async () => {
    const out = mock.method(console, "log", () => {});
    try {
      const record = createTraceRecorder({ service: "s", now: () => AT, log: createLogger("s", {}) });
      await inSpan("request", {}, () => record("r", { outcome: { ok: true } }));
      const entry = JSON.parse(out.mock.calls[0].arguments[0]);
      assert.equal(entry.message, MESSAGE);
      assert.match(entry.trace_id, /^[0-9a-f]{32}$/);
      assert.equal(entry.request_id, "r");
    } finally {
      out.mock.restore();
    }
  });

  test("never throws: an unknown reason or source only logs a warning", async () => {
    const log = silentLog();
    await createTraceRecorder({ service: "s", log })("r", { outcome: { ok: false, reason: "bored" } });
    await createTraceRecorder({ service: "s", log })("r", { source: "fax" });
    assert.deepEqual(log.warn.mock.calls.map((call) => call.arguments[0]), ["invalid trace record", "invalid trace record"]);
    assert.equal(log.info.mock.callCount(), 0);
  });

  test("logs nothing without a request id", async () => {
    const log = silentLog();
    await createTraceRecorder({ service: "s", log })(undefined, { outcome: { ok: true } });
    assert.equal(log.info.mock.callCount() + log.warn.mock.callCount(), 0);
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
