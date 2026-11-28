const { startTracing, flushTraces, inSpan, recordStatus, SpanKind } = require("@pixelwar/shared/tracing");

startTracing({ service: "web-proxy" });

const functions = require("@google-cloud/functions-framework");
const { Firestore } = require("@google-cloud/firestore");
const { createHandler } = require("./handler");
const { routeOf } = require("./draws");
const { createDiscordAuth } = require("./auth");
const { createQuota } = require("./quota");
const { createPublisher } = require("./publisher");
const { checkConfig, readBypassDiscord } = require("./config");
const { log } = require("./logger");
const { createTraceRecorder } = require("@pixelwar/shared/trace-record");

const problems = checkConfig();
if (problems.length > 0) {
  for (const problem of problems) log.error("invalid configuration", { problem });
  throw new Error("invalid configuration");
}

const discordAuth = createDiscordAuth().authenticate;
const bypass = readBypassDiscord();
if (bypass) log.warn("BYPASS_DISCORD enabled: unauthenticated draws accepted");

// A fresh id per draw: a shared one makes every draw write the same rate-limit
// doc and the Firestore transactions time out on its lock. Tokens are still validated.
const anonymousId = () => String(Math.floor(Math.random() * 1e15) + 1e15);
const authenticate = async (header) =>
  bypass && !header ? { user_id: anonymousId(), username: "anonymous", cached: false } : discordAuth(header);

const handle = createHandler({
  authenticate,
  quota: createQuota({ db: new Firestore() }),
  publish: createPublisher(),
  recordTrace: createTraceRecorder({ service: "web-proxy" })
});

const INTERNAL_ERROR = { statusCode: 500, headers: { "content-type": "application/json" }, body: JSON.stringify({ error: "internal error" }) };

functions.http("webProxy", async (req, res) => {
  const route = routeOf(req.path) ?? "unknown";
  const span = { kind: SpanKind.SERVER, parent: req.headers, attributes: { "http.request.method": req.method, "http.route": route } };
  const result = await inSpan(`web-proxy ${route}`, span, async (server) => {
    let answer = INTERNAL_ERROR;
    try {
      answer = await handle({
        method: req.method,
        path: req.path,
        headers: req.headers,
        rawBody: req.rawBody ?? Buffer.alloc(0)
      });
    } catch (error) {
      log.error("unhandled web proxy error", { error: error.message });
    }
    recordStatus(server, answer.statusCode);
    return answer;
  });
  await flushTraces();
  res.status(result.statusCode).set(result.headers).send(result.body);
});
