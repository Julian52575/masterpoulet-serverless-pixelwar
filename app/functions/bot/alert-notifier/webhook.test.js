const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createWebhook, WebhookError } = require("./webhook");

const URL = "https://discord.com/api/webhooks/1/token";

test("posts the message as JSON, without pinging anyone", async () => {
  const calls = [];
  const post = createWebhook({ url: URL, fetch: async (url, init) => (calls.push({ url, init }), { ok: true }) });
  await post({ embeds: [{ title: "t" }] });
  assert.equal(calls[0].url, `${URL}?wait=true`);
  assert.equal(calls[0].init.method, "POST");
  assert.deepEqual(JSON.parse(calls[0].init.body), { allowed_mentions: { parse: [] }, embeds: [{ title: "t" }] });
});

test("a 429 or 5xx can be retried, another error cannot", async () => {
  for (const [status, retryable] of [[429, true], [503, true], [404, false]]) {
    const post = createWebhook({ url: URL, fetch: async () => ({ ok: false, status }) });
    await assert.rejects(post({}), (error) => error instanceof WebhookError && error.status === status && error.retryable === retryable);
  }
});
