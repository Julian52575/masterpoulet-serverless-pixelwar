// Lets function tests capture spans without depending on OpenTelemetry themselves.
const { InMemorySpanExporter } = require("@opentelemetry/sdk-trace-base");
const { SpanKind, SpanStatusCode } = require("@opentelemetry/api");

// Nothing listens on the discard port, so a client that escapes its stub fails fast instead of reaching GCP.
const UNREACHABLE = "127.0.0.1:9";

/**
 * Points the Google clients of a function loaded in a test at an unreachable host and turns off the dev-only
 * switches. Call it before requiring index.js: the dev shell sources .env and gcloud may target a real project.
 */
function isolateFromCloud(env = process.env) {
  delete env.BYPASS_DISCORD;
  Object.assign(env, {
    GOOGLE_CLOUD_PROJECT: "pixelwar-test",
    GCLOUD_PROJECT: "pixelwar-test",
    TRACING_ENABLED: "false",
    PUBSUB_EMULATOR_HOST: UNREACHABLE,
    FIRESTORE_EMULATOR_HOST: UNREACHABLE,
    STORAGE_EMULATOR_HOST: `http://${UNREACHABLE}`,
    STORAGE_API_ENDPOINT: `http://${UNREACHABLE}`
  });
  return env;
}

module.exports = { InMemorySpanExporter, SpanKind, SpanStatusCode, isolateFromCloud };
