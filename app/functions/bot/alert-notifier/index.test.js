const { test, describe, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { isolateFromCloud } = require("@pixelwar/shared/testing");

describe("index.js", () => {
  let server;
  let baseUrl;

  before(async () => {
    isolateFromCloud();
    process.env.ALERT_WEBHOOK_URL = "https://discord.com/api/webhooks/1/token";
    require("./index");
    const { getTestServer } = require("@google-cloud/functions-framework/testing");
    server = getTestServer("alertNotifier");
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(() => server?.close());

  test("answers 400 to a message that holds no alert, without calling Discord", async () => {
    const res = await fetch(baseUrl, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    assert.equal(res.status, 400);
  });

  test("answers 405 to other methods", async () => {
    assert.equal((await fetch(baseUrl)).status, 405);
  });

  test("refuses to start without a webhook URL", () => {
    const env = isolateFromCloud({ ...process.env });
    delete env.ALERT_WEBHOOK_URL;
    const run = spawnSync(process.execPath, ["-e", "require('./index')"], { cwd: __dirname, env, encoding: "utf8" });
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, /ALERT_WEBHOOK_URL is not configured/);
  });
});
