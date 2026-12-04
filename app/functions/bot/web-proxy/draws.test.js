const { test, describe } = require("node:test");
const assert = require("node:assert/strict");
const { routeOf, readDraw, areaOf, InvalidDrawError } = require("./draws");

describe("routeOf", () => {
  for (const [path, route] of [
    ["/pixels", "pixel"],
    ["/pixels/", "pixel"],
    ["/api/pixels", "pixel"],
    ["/quota", "quota"],
    ["/api/quota", "quota"],
    ["/brush", null],
    ["/api/brush", null],
    ["/", null],
    ["/pixels/1/2", null],
    ["/api/tiles/0/0", null],
    [undefined, null]
  ]) {
    test(`${path} → ${route}`, () => assert.equal(routeOf(path), route));
  }
});

describe("readDraw", () => {
  test("turns a pixel into a 1×1 rectangle and normalizes the color", () => {
    assert.deepEqual(readDraw("pixel", { x: 10, y: 20, color: "RED" }), {
      rect: { x0: 10, y0: 20, x1: 11, y1: 21 },
      color: "#e50000"
    });
  });

  test("ignores an author sent in the body", () => {
    assert.deepEqual(readDraw("pixel", { x: 0, y: 0, color: "#00ff00", author: "mallory" }), {
      rect: { x0: 0, y0: 0, x1: 1, y1: 1 },
      color: "#00ff00"
    });
  });

  for (const body of [
    null,
    [],
    "x",
    { x: -1, y: 0, color: "red" },
    { x: 10000, y: 0, color: "red" },
    { x: 1.5, y: 0, color: "red" },
    { x: "1", y: 0, color: "red" },
    { x: 1, y: 1, color: "not-a-color" },
    { x: 1, y: 1 }
  ]) {
    test(`rejects the pixel ${JSON.stringify(body)}`, () => {
      assert.throws(() => readDraw("pixel", body), InvalidDrawError);
    });
  }
});

describe("areaOf", () => {
  test("counts the pixels of a rectangle", () => {
    assert.equal(areaOf({ x0: 0, y0: 0, x1: 4, y1: 3 }), 12);
  });
});
