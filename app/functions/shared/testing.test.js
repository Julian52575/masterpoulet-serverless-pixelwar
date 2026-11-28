const { test } = require("node:test");
const assert = require("node:assert/strict");
const { isolateFromCloud } = require("./testing");

test("isolateFromCloud turns off the dev bypass and points every Google client at an unreachable host", () => {
  const env = isolateFromCloud({ BYPASS_DISCORD: "true", GOOGLE_CLOUD_PROJECT: "masterpoulet-prod", PATH: "/bin" });
  assert.equal(env.BYPASS_DISCORD, undefined);
  assert.equal(env.GOOGLE_CLOUD_PROJECT, "pixelwar-test");
  assert.equal(env.TRACING_ENABLED, "false");
  for (const name of ["PUBSUB_EMULATOR_HOST", "FIRESTORE_EMULATOR_HOST", "STORAGE_EMULATOR_HOST", "STORAGE_API_ENDPOINT"]) {
    assert.match(env[name], /127\.0\.0\.1:9$/);
  }
  assert.equal(env.PATH, "/bin");
});
