const { startTracing, flushTraces } = require("@pixelwar/shared/tracing");

startTracing({ service: "alert-notifier" });

const functions = require("@google-cloud/functions-framework");
const { createNotifier, RETRY } = require("./notifier");
const { createWebhook } = require("./webhook");
const { loadConfig } = require("./config");
const { log } = require("./logger");

const config = loadConfig();
if (config.problems.length > 0) {
  for (const problem of config.problems) log.error("invalid configuration", { problem });
  throw new Error("invalid configuration");
}

const handle = createNotifier({ post: createWebhook({ url: config.webhookUrl }) });

functions.http("alertNotifier", async (req, res) => {
  if (req.method !== "POST") {
    res.status(405).end();
    return;
  }

  let statusCode = RETRY;
  try {
    statusCode = await handle(req.rawBody ?? Buffer.alloc(0));
  } catch (error) {
    log.error("unhandled notifier error", { error: error.message });
  }
  await flushTraces();
  res.status(statusCode).end();
});
