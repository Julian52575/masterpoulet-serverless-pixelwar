const { SIZE, isCoordinate } = require("./grid");
const { normalizeColor } = require("./palette");

// One pixel per request: brushes are the website sending several.
const ROUTES = { "/pixels": "pixel", "/quota": "quota" };

class InvalidDrawError extends Error {}

function routeOf(path) {
  const clean = String(path ?? "").replace(/\/+$/, "").replace(/^\/api(?=\/)/, "");
  return ROUTES[clean] ?? null;
}

function readDraw(route, body) {
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    throw new InvalidDrawError("the body must be a JSON object");
  }

  const { x, y, color } = body;
  if (!isCoordinate(x) || !isCoordinate(y)) {
    throw new InvalidDrawError(`x and y must be whole numbers between 0 and ${SIZE - 1}`);
  }

  const hex = normalizeColor(color);
  if (!hex) throw new InvalidDrawError("invalid color: use a hex code like #ff0000 or a palette name");

  return { rect: { x0: x, y0: y, x1: x + 1, y1: y + 1 }, color: hex };
}

// TODO: Drop areaOf and quota.check's area argument: every web draw is one pixel since /api/brush was removed.
const areaOf = ({ x0, y0, x1, y1 }) => (x1 - x0) * (y1 - y0);

module.exports = { routeOf, readDraw, areaOf, InvalidDrawError };
