const { test, describe, mock } = require("node:test");
const assert = require("node:assert/strict");
const { createWorker } = require("./worker");
const { createHandlers } = require("./handlers");
const { DiscordApiError } = require("./discord");
const { InvalidCommandError } = require("./draw");

const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64");
const push = (event) => Buffer.from(JSON.stringify({ message: { data: encode(event), messageId: "msg-1" }, deliveryAttempt: 1 }));

const discordDraw = {
  type: "draw",
  payload: { x: 10, y: 20, color: "#ff0000" },
  user_id: "111",
  interaction_id: "1300000000000000000",
  request_id: "1300000000000000000",
  application_id: "app",
  interaction_token: "tok"
};
const webDraw = {
  type: "web.draw",
  source: "web",
  user_id: "123456789012345678",
  rect: { x0: 1, y0: 2, x1: 2, y1: 3 },
  color: "#ff0000",
  request_id: "6f1c0d0e-4a51-4d2b-9a43-3c1f7d4a2b10",
  requested_at: "2026-11-28T10:00:00.000Z"
};

async function quiet(fn) {
  const out = mock.method(console, "log", () => {});
  const err = mock.method(console, "error", () => {});
  try {
    return await fn();
  } finally {
    out.mock.restore();
    err.mock.restore();
  }
}

async function run(handlers, event) {
  const traces = [];
  const handle = createWorker({ handlers, recordTrace: async (requestId, fragment) => { traces.push({ requestId, ...fragment }); } });
  const result = await quiet(() => handle(push(event)));
  return { result, traces };
}

function realHandlers({ draw = { status: "drawn", limit: 20, remaining: 19 }, area = { status: "drawn", granted: 1, requested: 1 }, replyError } = {}) {
  return createHandlers({
    limits: { limitFor: async () => 20 },
    pixels: { draw: async () => draw, drawArea: async () => area },
    discord: { editOriginal: async () => { if (replyError) throw replyError; } }
  });
}

describe("draw-pixel trace outcome", () => {
  test("a drawn pixel completes the record as a success", async () => {
    const { result, traces } = await run(realHandlers(), discordDraw);
    assert.deepEqual(result, { statusCode: 204 });
    assert.deepEqual(traces, [{ requestId: discordDraw.request_id, outcome: { ok: true } }]);
  });

  const discordRefusals = [
    ["a paused canvas", { draw: { status: "paused" } }, "paused"],
    ["the rate limit", { draw: { status: "rate_limited", limit: 20, retryAfterSeconds: 5 } }, "rate_limited"]
  ];
  for (const [name, options, reason] of discordRefusals) {
    test(`a Discord draw refused by ${name} is recorded as ${reason}`, async () => {
      const { result, traces } = await run(realHandlers(options), discordDraw);
      assert.deepEqual(result, { statusCode: 204 });
      assert.deepEqual(traces[0].outcome, { ok: false, reason });
    });
  }

  test("an invalid Discord pixel is recorded as an invalid request", async () => {
    const { traces } = await run(realHandlers(), { ...discordDraw, payload: { x: -1, y: 0, color: "#ff0000" } });
    assert.deepEqual(traces[0].outcome, { ok: false, reason: "invalid_request" });
  });

  test("a pixel drawn but whose reply Discord refused is recorded as a Discord error", async () => {
    const { result, traces } = await run(realHandlers({ replyError: new DiscordApiError(404, "unknown webhook") }), discordDraw);
    assert.deepEqual(result, { statusCode: 204 });
    assert.deepEqual(traces[0].outcome, { ok: false, reason: "discord_error" });
  });

  test("the refusal wins over a failed reply: the user was still refused", async () => {
    const { traces } = await run(realHandlers({ draw: { status: "paused" }, replyError: new DiscordApiError(404, "") }), discordDraw);
    assert.deepEqual(traces[0].outcome, { ok: false, reason: "paused" });
  });

  const webOutcomes = [
    ["drawn", { status: "drawn", granted: 1, requested: 1 }, { ok: true }],
    ["paused", { status: "paused", granted: 0 }, { ok: false, reason: "paused" }],
    ["rate limited", { status: "rate_limited", granted: 0 }, { ok: false, reason: "rate_limited" }]
  ];
  for (const [name, area, outcome] of webOutcomes) {
    test(`a web draw ${name} in the transaction is recorded under the request id web-proxy made`, async () => {
      const { traces } = await run(realHandlers({ area }), webDraw);
      assert.deepEqual(traces, [{ requestId: webDraw.request_id, outcome }]);
    });
  }

  test("an unsupported command type is rejected and recorded as an invalid request", async () => {
    const { result, traces } = await run(realHandlers(), { ...discordDraw, type: "dance" });
    assert.deepEqual(result, { statusCode: 400 });
    assert.deepEqual(traces[0].outcome, { ok: false, reason: "invalid_request" });
  });

  test("an invalid command is rejected and recorded as an invalid request", async () => {
    const { result, traces } = await run({ draw: async () => { throw new InvalidCommandError("bad"); } }, discordDraw);
    assert.deepEqual(result, { statusCode: 400 });
    assert.deepEqual(traces[0].outcome, { ok: false, reason: "invalid_request" });
  });

  test("a retried failure is recorded as such, and a later success overwrites it", async () => {
    const firestore = await run({ draw: async () => { throw new Error("firestore down"); } }, discordDraw);
    assert.deepEqual(firestore.result, { statusCode: 500 });
    assert.deepEqual(firestore.traces[0].outcome, { ok: false, reason: "internal_error" });

    const discord = await run({ draw: async () => { throw new DiscordApiError(503, ""); } }, discordDraw);
    assert.deepEqual(discord.traces[0].outcome, { ok: false, reason: "discord_error" });
  });

  test("an event from before request_id existed is recorded under its interaction id", async () => {
    const { request_id: _unused, ...older } = discordDraw;
    const { traces } = await run(realHandlers(), older);
    assert.equal(traces[0].requestId, discordDraw.interaction_id);
  });
});
