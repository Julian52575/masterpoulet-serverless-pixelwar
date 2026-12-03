const { test, describe, mock } = require("node:test");
const assert = require("node:assert/strict");
const { createNotifier } = require("./notifier");
const { OBJECT_FINALIZED } = require("./cloudevent");
const { DiscordApiError } = require("./discord");

const NAME = "snapshots/2026-10-29T12-43-03-572Z_1565345221745573888.png";
const discordSnapshot = {
  snapshot_id: "1565345221745573888",
  requested_at: "2026-10-29T12:43:03.572Z",
  requested_by: "999",
  application_id: "123456789012345678",
  interaction_token: "secret-token"
};
const scheduledSnapshot = { snapshot_id: "scheduled-42", requested_at: "2026-10-29T12:00:00.000Z", requested_by: "scheduler" };

async function run(metadata, { discordError, webhook = null } = {}) {
  const traces = [];
  const handle = createNotifier({
    files: { metadataOf: async () => metadata, signedUrl: async () => "https://signed", readJson: async () => null },
    discord: { editOriginal: async () => { if (discordError) throw discordError; } },
    bucket: "snaps",
    ttlMinutes: 60,
    webhook,
    recordTrace: async (requestId, fragment) => { traces.push({ requestId, ...fragment }); }
  });
  const out = mock.method(console, "log", () => {});
  const err = mock.method(console, "error", () => {});
  try {
    const result = await handle({ "ce-id": "evt-1", "ce-type": OBJECT_FINALIZED }, Buffer.from(JSON.stringify({ bucket: "snaps", name: NAME })));
    return { result, traces };
  } finally {
    out.mock.restore();
    err.mock.restore();
  }
}

describe("snapshot-notifier trace outcome", () => {
  test("a link sent to Discord completes the /snapshot record as a success", async () => {
    const { result, traces } = await run(discordSnapshot);
    assert.deepEqual(result, { statusCode: 204 });
    assert.deepEqual(traces, [{ requestId: "1565345221745573888", outcome: { ok: true } }]);
  });

  test("a link Discord refused for good is a Discord error, a retried one too", async () => {
    assert.deepEqual((await run(discordSnapshot, { discordError: new DiscordApiError(404, "") })).traces[0].outcome, { ok: false, reason: "discord_error" });
    const retried = await run(discordSnapshot, { discordError: new DiscordApiError(503, "") });
    assert.deepEqual(retried.result, { statusCode: 500 });
    assert.deepEqual(retried.traces[0].outcome, { ok: false, reason: "discord_error" });
  });

  test("a scheduled snapshot completes the scheduler's record, posted or not", async () => {
    const { traces } = await run(scheduledSnapshot);
    assert.deepEqual(traces, [{ requestId: "scheduled-42", outcome: { ok: true } }]);
  });

  test("a scheduled post the channel webhook refused is a Discord error", async () => {
    const webhook = { post: async () => { throw new DiscordApiError(404, ""); } };
    const { traces } = await run(scheduledSnapshot, { webhook });
    assert.deepEqual(traces[0].outcome, { ok: false, reason: "discord_error" });
  });

  test("a Discord snapshot without its interaction cannot be answered: an internal error", async () => {
    const { interaction_token: _unused, ...broken } = discordSnapshot;
    const { traces } = await run(broken);
    assert.deepEqual(traces[0].outcome, { ok: false, reason: "internal_error" });
  });
});
