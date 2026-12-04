const { test } = require("node:test");
const assert = require("node:assert/strict");
const { loadConfig } = require("./config");

const URL = "https://discord.com/api/webhooks/123/abc_DEF-1";

test("accepts a Discord webhook URL", () => {
  assert.deepEqual(loadConfig({ ALERT_WEBHOOK_URL: ` ${URL} ` }), { webhookUrl: URL, problems: [] });
});

test("needs the webhook URL", () => {
  assert.deepEqual(loadConfig({}).problems, ["ALERT_WEBHOOK_URL is not configured"]);
});

test("refuses any other URL, so alerts never leave for another host", () => {
  assert.match(loadConfig({ ALERT_WEBHOOK_URL: "https://example.com/api/webhooks/1/a" }).problems[0], /must be a Discord webhook URL/);
});
