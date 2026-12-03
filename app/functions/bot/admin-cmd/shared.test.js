const { test, describe } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const SERVICE = "admin-cmd";
const bot = path.join(__dirname, "..");
const read = (service, file) => fs.readFileSync(path.join(bot, service, file), "utf8");

const SHARED = {
  "envelope.js": ["draw-pixel", "get-canvas", "snapshot-worker"],
  "discord.js": ["draw-pixel", "get-canvas", "snapshot-notifier"],
  "fake-firestore.js": ["draw-pixel", "get-canvas", "snapshot-worker", "web-proxy"],
  "grid.js": ["draw-pixel", "get-canvas", "web-proxy"],
  "pixels.js": ["draw-pixel", "get-canvas"],
  "reply.js": ["draw-pixel", "get-canvas"],
  "state.js": ["draw-pixel", "get-canvas", "web-proxy"],
  "limits.js": ["draw-pixel", "web-proxy"],
  "snowflake.js": ["draw-pixel"]
};

describe("code shared with the other services", () => {
  for (const [file, services] of Object.entries(SHARED)) {
    for (const other of services) {
      test(`${file} is identical in ${other}`, () => {
        assert.equal(read(SERVICE, file), read(other, file), `apply the same change to functions/bot/${other}/${file}`);
      });
    }
  }
});
