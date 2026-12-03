const { test, describe, mock } = require("node:test");
const assert = require("node:assert/strict");
const { createWorker } = require("./worker");
const { DiscordApiError } = require("./discord");

const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64");
const push = (event) => Buffer.from(JSON.stringify({ message: { data: encode(event), messageId: "msg-1" }, deliveryAttempt: 1 }));
const getEvent = { type: "get", user_id: "111", interaction_id: "1300000000000000000", request_id: "1300000000000000000" };

async function run(get) {
  const traces = [];
  const handle = createWorker({ handlers: { get }, recordTrace: async (requestId, fragment) => { traces.push({ requestId, ...fragment }); } });
  const out = mock.method(console, "log", () => {});
  const err = mock.method(console, "error", () => {});
  try {
    return { result: await handle(push(getEvent)), traces };
  } finally {
    out.mock.restore();
    err.mock.restore();
  }
}

describe("get-canvas trace outcome", () => {
  test("a canvas sent is a success", async () => {
    const { traces } = await run(async () => undefined);
    assert.deepEqual(traces, [{ requestId: "1300000000000000000", outcome: { ok: true } }]);
  });

  test("a canvas Discord refused to show is a Discord error", async () => {
    const { result, traces } = await run(async () => ({ reason: "discord_error" }));
    assert.deepEqual(result, { statusCode: 204 });
    assert.deepEqual(traces[0].outcome, { ok: false, reason: "discord_error" });
  });

  test("a failure Pub/Sub retries is recorded, Discord or not", async () => {
    assert.deepEqual((await run(async () => { throw new Error("bucket down"); })).traces[0].outcome, { ok: false, reason: "internal_error" });
    assert.deepEqual((await run(async () => { throw new DiscordApiError(503, ""); })).traces[0].outcome, { ok: false, reason: "discord_error" });
  });
});
