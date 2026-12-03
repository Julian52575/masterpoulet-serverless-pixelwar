const { test, describe, mock } = require("node:test");
const assert = require("node:assert/strict");
const { createWorker } = require("./worker");
const { createHandlers } = require("./handlers");
const { createAuthorizer } = require("./authz");
const { DiscordApiError } = require("./discord");

const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64");
const push = (event) => Buffer.from(JSON.stringify({ message: { data: encode(event), messageId: "msg-1" }, deliveryAttempt: 1 }));
const ADMIN = "999";
const command = (type, payload = {}, userId = ADMIN) => ({
  type,
  payload,
  user_id: userId,
  roles: [],
  interaction_id: "1300000000000000000",
  request_id: "1300000000000000000",
  application_id: "app",
  interaction_token: "tok"
});

async function run(event, { replyError } = {}) {
  const traces = [];
  const discord = { editOriginal: async () => { if (replyError) throw replyError; } };
  const handle = createWorker({
    handlers: createHandlers({ state: { setPaused: async () => {} }, limits: { setLimit: async () => {} }, discord }),
    authorizer: createAuthorizer({ adminUserIds: [ADMIN], adminRoleIds: [] }),
    discord,
    recordTrace: async (requestId, fragment) => { traces.push({ requestId, ...fragment }); }
  });
  const out = mock.method(console, "log", () => {});
  const err = mock.method(console, "error", () => {});
  try {
    return { result: await handle(push(event)), traces };
  } finally {
    out.mock.restore();
    err.mock.restore();
  }
}

describe("admin-cmd trace outcome", () => {
  test("an admin command that went through is a success", async () => {
    const { result, traces } = await run(command("admin.pause"));
    assert.deepEqual(result, { statusCode: 204 });
    assert.deepEqual(traces, [{ requestId: "1300000000000000000", outcome: { ok: true } }]);
  });

  test("a non-admin is recorded as unauthorized", async () => {
    const { traces } = await run(command("admin.pause", {}, "111"));
    assert.deepEqual(traces[0].outcome, { ok: false, reason: "unauthorized" });
  });

  test("an invalid rate limit is recorded as an invalid request", async () => {
    const { result, traces } = await run(command("admin.ratelimit", { user: "123456789012345678", limit: "lots" }));
    assert.deepEqual(result, { statusCode: 204 });
    assert.deepEqual(traces[0].outcome, { ok: false, reason: "invalid_request" });
  });

  test("a command done but whose reply Discord refused is recorded as a Discord error", async () => {
    const { traces } = await run(command("admin.resume"), { replyError: new DiscordApiError(404, "") });
    assert.deepEqual(traces[0].outcome, { ok: false, reason: "discord_error" });
  });
});
