const { test, describe } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const bot = path.join(__dirname, "..");

describe("code shared with the other services", () => {
  test("the token it hands out is the one web-proxy checks", () => {
    assert.equal(require("./oauth").USERS_ME, require(path.join(bot, "web-proxy", "auth")).USERS_ME);
  });
});
