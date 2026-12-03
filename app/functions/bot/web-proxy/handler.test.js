const { test, describe, mock } = require("node:test");
const assert = require("node:assert/strict");
const { createHandler, MAX_BODY_BYTES } = require("./handler");
const { UnauthorizedError, DiscordUnavailableError } = require("./auth");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const NOW = new Date("2026-11-13T09:00:00.000Z");
const ALICE = { user_id: "123456789012345678", username: "Alice", cached: false };

function setup({ requestId, user = ALICE, authError, check = { status: "ok", accepted: 1, limit: 20, remaining: 19, resetInMs: 30000 }, publishError } = {}) {
  const published = [];
  const checks = [];
  const traces = [];
  const handle = createHandler({
    authenticate: async (header) => {
      if (authError) throw authError;
      assert.equal(header, "Bearer good-token");
      return user;
    },
    quota: {
      check: async (userId, area) => { checks.push({ userId, area }); return check; },
      read: async () => ({ paused: false, limit: 100, remaining: 64, resetInMs: 30000 })
    },
    publish: async (event) => {
      if (publishError) throw publishError;
      published.push(event);
      return "msg-1";
    },
    recordTrace: async (requestId, fragment) => { traces.push({ requestId, ...fragment }); },
    now: () => NOW,
    newRequestId: requestId ? () => requestId : undefined
  });
  return { handle, published, checks, traces };
}

const request = (path, body, extra = {}) => ({
  method: "POST",
  path,
  headers: { authorization: "Bearer good-token" },
  rawBody: Buffer.from(typeof body === "string" ? body : JSON.stringify(body)),
  ...extra
});

async function quiet(fn) {
  const out = mock.method(console, "log", () => {});
  const err = mock.method(console, "error", () => {});
  try {
    const result = await fn();
    const lines = [...out.mock.calls, ...err.mock.calls].map((call) => call.arguments[0]);
    return { result, lines, entries: lines.map((line) => JSON.parse(line)) };
  } finally {
    out.mock.restore();
    err.mock.restore();
  }
}

describe("web proxy handler", () => {
  test("publishes a pixel as a web.draw event and answers 202", async () => {
    const { handle, published, checks } = setup();
    const { result: res } = await quiet(() => handle(request("/pixels", { x: 10, y: 20, color: "red", author: "mallory" })));

    assert.equal(res.statusCode, 202);
    assert.deepEqual(JSON.parse(res.body), { accepted: 1, limit: 20, remaining: 19, reset_in_ms: 30000 });
    assert.match(res.headers["x-correlation-id"], UUID);
    assert.deepEqual(checks, [{ userId: ALICE.user_id, area: 1 }]);
    assert.deepEqual(published, [{
      type: "web.draw",
      source: "web",
      user_id: ALICE.user_id,
      username: "Alice",
      rect: { x0: 10, y0: 20, x1: 11, y1: 21 },
      color: "#e50000",
      request_id: published[0].request_id,
      requested_at: NOW.toISOString(),
      correlation_id: res.headers["x-correlation-id"]
    }]);
    assert.match(published[0].request_id, UUID);
    assert.notEqual(published[0].request_id, res.headers["x-correlation-id"]);
  });

  test("keeps the correlation id sent by the browser in the answer, the event and the logs", async () => {
    const { handle, published } = setup();
    const headers = { authorization: "Bearer good-token", "x-correlation-id": "web-3f9c2a7b1d" };
    const { result: res, entries } = await quiet(() => handle(request("/pixels", { x: 1, y: 2, color: "red" }, { headers })));

    assert.equal(res.headers["x-correlation-id"], "web-3f9c2a7b1d");
    assert.equal(published[0].correlation_id, "web-3f9c2a7b1d");
    assert.ok(entries.every((entry) => entry.correlation_id === "web-3f9c2a7b1d"));
  });

  test("never uses the browser's correlation id as the de-duplication key", async () => {
    const { handle, published } = setup();
    const headers = { authorization: "Bearer good-token", "x-correlation-id": "same-id-every-time" };
    await quiet(() => handle(request("/pixels", { x: 1, y: 2, color: "red" }, { headers })));
    await quiet(() => handle(request("/pixels", { x: 1, y: 2, color: "red" }, { headers })));

    assert.equal(published.length, 2);
    assert.notEqual(published[0].request_id, published[1].request_id);
    for (const event of published) assert.match(event.request_id, UUID);
  });

  test("replaces an invalid correlation id with a new one", async () => {
    const { handle } = setup();
    const headers = { authorization: "Bearer good-token", "x-correlation-id": "bad id\nwith newline" };
    const { result: res } = await quiet(() => handle(request("/pixels", { x: 1, y: 2, color: "red" }, { headers })));
    assert.match(res.headers["x-correlation-id"], UUID);
  });

  test("has no brush route: a brush is the website sending one pixel per request", async () => {
    const { handle, published } = setup();
    for (const path of ["/brush", "/api/brush"]) {
      const res = await handle(request(path, { x: 1, y: 1, color: "red", size: 4 }));
      assert.equal(res.statusCode, 404);
    }
    assert.equal(published.length, 0);
  });


  test("reads the Discord token from X-Forwarded-Authorization, where the API Gateway moves it", async () => {
    const { handle, published } = setup();
    const res = await quiet(() => handle(request("/pixels", { x: 1, y: 1, color: "red" }, {
      headers: { authorization: "Bearer google-id-token-of-the-gateway", "x-forwarded-authorization": "Bearer good-token" }
    })));
    assert.equal(res.result.statusCode, 202);
    assert.equal(published.length, 1);
  });

  test("answers 401 with no Discord user and publishes nothing", async () => {
    const { handle, published } = setup({ authError: new UnauthorizedError("token refused by discord") });
    const { result: res } = await quiet(() => handle(request("/pixels", { x: 1, y: 1, color: "red" })));

    assert.equal(res.statusCode, 401);
    assert.equal(res.headers["www-authenticate"], "Bearer");
    assert.equal(published.length, 0);
  });

  test("answers 503 when Discord cannot be reached", async () => {
    const { handle } = setup({ authError: new DiscordUnavailableError("discord answered 502") });
    const { result: res, entries } = await quiet(() => handle(request("/pixels", { x: 1, y: 1, color: "red" })));

    assert.equal(res.statusCode, 503);
    assert.equal(res.headers["retry-after"], "5");
    assert.equal(entries[0].severity, "ERROR");
  });

  for (const [label, body] of [
    ["invalid JSON", "{"],
    ["a bad color", { x: 1, y: 1, color: "nope" }],
    ["coordinates outside the grid", { x: 10000, y: 1, color: "red" }],
    ["a body too large", JSON.stringify({ x: 1, y: 1, color: "red", pad: "a".repeat(MAX_BODY_BYTES) })]
  ]) {
    test(`answers 400 to ${label}`, async () => {
      const { handle, published } = setup();
      const { result: res } = await quiet(() => handle(request("/pixels", body)));
      assert.equal(res.statusCode, 400);
      assert.ok(JSON.parse(res.body).error);
      assert.equal(published.length, 0);
    });
  }


  test("answers 423 while drawing is paused", async () => {
    const { handle, published } = setup({ check: { status: "paused" } });
    const { result: res } = await quiet(() => handle(request("/pixels", { x: 1, y: 1, color: "red" })));
    assert.equal(res.statusCode, 423);
    assert.equal(published.length, 0);
  });

  test("answers 429 with Retry-After when the quota is used up", async () => {
    const { handle, published } = setup({ check: { status: "rate_limited", limit: 20, resetInMs: 41250, retryAfterSeconds: 42 } });
    const { result: res } = await quiet(() => handle(request("/pixels", { x: 1, y: 1, color: "red" })));

    assert.equal(res.statusCode, 429);
    assert.equal(res.headers["retry-after"], "42");
    assert.deepEqual(JSON.parse(res.body), { error: "rate limited", limit: 20, retry_after: 42, reset_in_ms: 41250 });
    assert.equal(published.length, 0);
  });

  test("answers 500 and logs an ERROR when publishing fails", async () => {
    const { handle } = setup({ publishError: new Error("pubsub down") });
    const { result: res, entries } = await quiet(() => handle(request("/pixels", { x: 1, y: 1, color: "red" })));

    assert.equal(res.statusCode, 500);
    const entry = entries.find((e) => e.message === "failed to publish web draw");
    assert.equal(entry.correlation_id, res.headers["x-correlation-id"]);
  });

  test("answers 404 to an unknown path and 405 to another method", async () => {
    const { handle } = setup();
    assert.equal((await handle(request("/tiles/0/0", {}))).statusCode, 404);
    const res = await handle(request("/pixels", {}, { method: "GET" }));
    assert.equal(res.statusCode, 405);
    assert.equal(res.headers.allow, "POST");
  });

  test("logs one line per draw with the user and correlation id, never the token", async () => {
    const { handle } = setup();
    const { result: res, lines, entries } = await quiet(() => handle(request("/pixels", { x: 1, y: 1, color: "red" })));

    const entry = entries.find((e) => e.message === "web draw published");
    assert.equal(entry.user_id, ALICE.user_id);
    assert.equal(entry.correlation_id, res.headers["x-correlation-id"]);
    assert.equal(entry.message_id, "msg-1");
    assert.ok(!lines.join("\n").includes("good-token"));
  });

  test("gives every request its own correlation id", async () => {
    const { handle } = setup();
    const { result: a } = await quiet(() => handle(request("/pixels", { x: 1, y: 1, color: "red" })));
    const { result: b } = await quiet(() => handle(request("/pixels", { x: 1, y: 1, color: "red" })));
    assert.notEqual(a.headers["x-correlation-id"], b.headers["x-correlation-id"]);
  });
});

describe("web proxy trace record", () => {
  test("an accepted draw records the request, the 202 and the event, and leaves the outcome to draw-pixel", async () => {
    const { handle, published, traces } = setup({ requestId: "req-1" });
    const { result } = await quiet(() => handle(request("/pixels", { x: 1, y: 2, color: "red" })));

    assert.equal(result.headers["x-request-id"], "req-1");
    assert.equal(published[0].request_id, "req-1");
    assert.deepEqual(traces, [{
      requestId: "req-1",
      source: "web",
      correlationId: result.headers["x-correlation-id"],
      request: { received_at: NOW, user_id: ALICE.user_id, username: "Alice", route: "pixel" },
      response: { status: 202 },
      event: { id: "msg-1", type: "web.draw", topic: "draw-pixel" },
      outcome: undefined
    }]);
  });

  const refusals = [
    ["a missing token", { authError: new UnauthorizedError("no token") }, { x: 1, y: 1, color: "red" }, 401, "unauthorized", null],
    ["Discord being down", { authError: new DiscordUnavailableError("down") }, { x: 1, y: 1, color: "red" }, 503, "discord_error", null],
    ["an invalid pixel", {}, { x: -1, y: 1, color: "red" }, 400, "invalid_request", ALICE.user_id],
    ["a paused canvas", { check: { status: "paused" } }, { x: 1, y: 1, color: "red" }, 423, "paused", ALICE.user_id],
    ["the rate limit", { check: { status: "rate_limited", limit: 20, retryAfterSeconds: 5, resetInMs: 5000 } }, { x: 1, y: 1, color: "red" }, 429, "rate_limited", ALICE.user_id],
    ["a failed publish", { publishError: new Error("pubsub down") }, { x: 1, y: 1, color: "red" }, 500, "internal_error", ALICE.user_id]
  ];
  for (const [name, options, body, status, reason, userId] of refusals) {
    test(`ends the record at the proxy on ${name} (${status} ${reason})`, async () => {
      const { handle, traces } = setup({ requestId: "req-1", ...options });
      const { result } = await quiet(() => handle(request("/pixels", body)));

      assert.equal(result.statusCode, status);
      assert.equal(result.headers["x-request-id"], "req-1");
      assert.equal(traces.length, 1);
      assert.equal(traces[0].request.user_id, userId);
      assert.deepEqual(traces[0].response, { status });
      assert.deepEqual(traces[0].outcome, { ok: false, reason });
      assert.equal(traces[0].event, undefined);
    });
  }

  test("records an internal error and still fails when something unexpected throws", async () => {
    const { handle, traces } = setup({ requestId: "req-1", authError: new TypeError("bug") });
    await assert.rejects(quiet(() => handle(request("/pixels", { x: 1, y: 1, color: "red" }))), TypeError);
    assert.deepEqual(traces[0].outcome, { ok: false, reason: "internal_error" });
    assert.deepEqual(traces[0].response, { status: 500 });
  });

  test("records nothing for a preflight, an unknown path or a wrong method", async () => {
    const { handle, traces } = setup({ requestId: "req-1" });
    await quiet(() => handle({ method: "OPTIONS", path: "/pixels" }));
    await quiet(() => handle(request("/nowhere", {})));
    await quiet(() => handle({ method: "GET", path: "/pixels" }));
    assert.equal(traces.length, 0);
  });

  test("answers the user's quota to a GET on /quota, without publishing or tracing", async () => {
    const { handle, published, traces } = setup({ requestId: "req-1" });
    const res = await handle({ method: "GET", path: "/api/quota", headers: { authorization: "Bearer good-token" } });

    assert.equal(res.statusCode, 200);
    assert.deepEqual(JSON.parse(res.body), { limit: 100, remaining: 64, reset_in_ms: 30000, paused: false });
    assert.equal(res.headers["cache-control"], "no-store");
    assert.deepEqual(published, []);
    assert.deepEqual(traces, []);
  });

  test("refuses a quota read without a valid token and any other method on /quota", async () => {
    const { handle } = setup({ authError: new UnauthorizedError("bad token") });
    const { result: res } = await quiet(() => handle({ method: "GET", path: "/quota", headers: {} }));
    assert.equal(res.statusCode, 401);

    const post = await handle(request("/quota", {}));
    assert.equal(post.statusCode, 405);
    assert.equal(post.headers.allow, "GET");
  });

  test("allows GET in the CORS preflight answer", async () => {
    const { handle } = setup();
    const res = await handle({ method: "OPTIONS", path: "/quota" });
    assert.equal(res.statusCode, 204);
    assert.match(res.headers["access-control-allow-methods"], /GET/);
  });

  test("lets the website read the request id across origins", async () => {
    const { handle } = setup({ requestId: "req-1" });
    const { result } = await quiet(() => handle(request("/pixels", { x: 1, y: 1, color: "red" })));
    assert.match(result.headers["access-control-expose-headers"], /x-request-id/);
  });
});
