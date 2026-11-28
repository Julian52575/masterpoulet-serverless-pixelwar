const { test, describe, mock } = require("node:test");
const assert = require("node:assert/strict");
const { createWorker } = require("./worker");
const { InvalidRequestError } = require("./snapshot");

const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64");
const PUBLISHED = "2026-11-13T12:05:00.000Z";
const push = (event, publishTime = PUBLISHED) =>
  Buffer.from(JSON.stringify({ message: { data: encode(event), messageId: "m-1", publishTime }, deliveryAttempt: 1 }));
const requested = { type: "snapshot.requested", snapshot_id: "1300000000000000000", request_id: "1300000000000000000", requested_at: PUBLISHED };
const scheduled = { type: "snapshot.scheduled" };

async function run(event, takeSnapshot, publishTime) {
  const traces = [];
  const handle = createWorker({ takeSnapshot, recordTrace: async (requestId, fragment) => { traces.push({ requestId, ...fragment }); } });
  const out = mock.method(console, "log", () => {});
  const err = mock.method(console, "error", () => {});
  try {
    return { result: await handle(push(event, publishTime)), traces };
  } finally {
    out.mock.restore();
    err.mock.restore();
  }
}

const stored = async () => ({ snapshotId: "x", name: "snapshots/x.png" });

describe("snapshot-worker trace record", () => {
  test("a stored /snapshot writes nothing: snapshot-notifier completes the record", async () => {
    const { result, traces } = await run(requested, stored);
    assert.deepEqual(result, { statusCode: 204 });
    assert.deepEqual(traces, []);
  });

  test("a scheduled run logs its request part for the scheduler user before taking the snapshot", async () => {
    const order = [];
    const traces = [];
    const handle = createWorker({
      takeSnapshot: async () => { order.push("snapshot"); return { snapshotId: "scheduled-m-1", name: "snapshots/x.png" }; },
      recordTrace: async (requestId, fragment) => { order.push("record"); traces.push({ requestId, ...fragment }); }
    });
    const out = mock.method(console, "log", () => {});
    try {
      await handle(push(scheduled));
    } finally {
      out.mock.restore();
    }
    assert.deepEqual(order, ["record", "snapshot"]);
    assert.deepEqual(traces, [{
      requestId: "scheduled-m-1",
      source: "scheduler",
      request: { received_at: new Date(PUBLISHED), user_id: "scheduler", route: "snapshot.scheduled" }
    }]);
  });

  test("a scheduled run with nothing to snapshot ends as a success", async () => {
    const { traces } = await run(scheduled, async () => ({ skipped: true, snapshotId: "scheduled-m-1" }));
    assert.deepEqual(traces.at(-1), { requestId: "scheduled-m-1", outcome: { ok: true } });
  });

  test("lets the recorder pick the time when Pub/Sub gave no publish time", async () => {
    const { traces } = await run(scheduled, stored, null);
    assert.equal(traces[0].request.received_at, undefined);
  });

  test("an invalid request is rejected and recorded, a failed snapshot is retried and recorded", async () => {
    const invalid = await run(requested, async () => { throw new InvalidRequestError("bad id"); });
    assert.deepEqual(invalid.result, { statusCode: 400 });
    assert.deepEqual(invalid.traces, [{ requestId: requested.request_id, outcome: { ok: false, reason: "invalid_request" } }]);

    const failed = await run(requested, async () => { throw new Error("bucket down"); });
    assert.deepEqual(failed.result, { statusCode: 500 });
    assert.deepEqual(failed.traces[0].outcome, { ok: false, reason: "internal_error" });
  });

  test("an older /snapshot event without request_id is recorded under its snapshot id", async () => {
    const { request_id: _unused, ...older } = requested;
    const { traces } = await run(older, async () => { throw new Error("down"); });
    assert.equal(traces[0].requestId, requested.snapshot_id);
  });
});
