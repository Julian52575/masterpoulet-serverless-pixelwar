const { test, mock } = require("node:test");
const assert = require("node:assert/strict");
const { createNotifier, ACK, REJECT, RETRY } = require("./notifier");
const { WebhookError } = require("./webhook");

const body = Buffer.from(JSON.stringify({
  message: { data: Buffer.from(JSON.stringify({ incident: { policy_name: "p", state: "open" }, version: "1.2" })).toString("base64"), messageId: "1" }
}));

const quiet = () => {
  mock.method(console, "log", () => {});
  mock.method(console, "error", () => {});
};

test("posts the alert and acks the message", async (t) => {
  quiet(); t.after(() => mock.restoreAll());
  const post = mock.fn(async () => {});
  assert.equal(await createNotifier({ post })(body), ACK);
  assert.match(post.mock.calls[0].arguments[0].embeds[0].title, /Firing: p/);
});

test("rejects a message that holds no alert", async (t) => {
  quiet(); t.after(() => mock.restoreAll());
  const post = mock.fn(async () => {});
  assert.equal(await createNotifier({ post })(Buffer.from("{}")), REJECT);
  assert.equal(post.mock.callCount(), 0);
});

test("asks Pub/Sub to retry when Discord is down or limiting, rejects when it refuses the message", async (t) => {
  quiet(); t.after(() => mock.restoreAll());
  const failing = (error) => createNotifier({ post: async () => { throw error; } });
  assert.equal(await failing(new WebhookError(503))(body), RETRY);
  assert.equal(await failing(new Error("network down"))(body), RETRY);
  assert.equal(await failing(new WebhookError(400))(body), REJECT);
});
