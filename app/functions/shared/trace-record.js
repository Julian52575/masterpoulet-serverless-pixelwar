const { createLogger } = require("./logger");

// Log routing (infra/serverless/functions/logging.tf) matches this message: change both together.
const MESSAGE = "trace record";
const SCHEMA_VERSION = 1;
const SCHEDULER_USER = "scheduler";
const SOURCES = new Set(["web", "discord", "scheduler"]);
const REASONS = new Set(["invalid_request", "unauthorized", "paused", "rate_limited", "discord_error", "internal_error"]);

const defined = (object) => Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined));
const iso = (value) => (value instanceof Date ? value.toISOString() : value);

function buildRecord(requestId, fragment, service, at) {
  const { source, correlationId, request, response, event, outcome } = fragment;
  if (source !== undefined && !SOURCES.has(source)) throw new Error(`unknown trace source: ${source}`);
  if (outcome?.reason !== undefined && !REASONS.has(outcome.reason)) throw new Error(`unknown trace reason: ${outcome.reason}`);

  return defined({
    schema_version: SCHEMA_VERSION,
    request_id: requestId,
    service,
    source,
    correlation_id: correlationId,
    request: request && defined({ ...request, user_id: request.user_id ?? null, received_at: iso(request.received_at ?? at) }),
    response: response && defined({ ...response, sent_at: iso(response.sent_at ?? at) }),
    // CloudEvents attribute names.
    event: event && defined({ ...event, time: iso(event.time ?? at), source: service }),
    outcome: outcome && defined({ ok: Boolean(outcome.ok), reason: outcome.ok ? undefined : outcome.reason ?? "internal_error", completed_at: iso(at) })
  });
}

// Events published before request_id existed only carry the Discord interaction id.
const requestIdOf = (event) => event?.request_id ?? event?.interaction_id;

// Errors carrying an HTTP status come from the Discord API clients.
const failureReason = (error) => (error?.status === undefined ? "internal_error" : "discord_error");

/**
 * Each service logs its own part of a request as one structured line; Log Analytics joins a request's
 * lines on request_id. The logger adds the Cloud Logging trace fields, which link each line to its trace.
 * Never throws: tracing must not break the request.
 */
function createTraceRecorder({ service, now = () => new Date(), log = createLogger(service) }) {
  return async function record(requestId, fragment) {
    if (!requestId) return;
    try {
      const data = buildRecord(String(requestId), fragment, service, now());
      if (data.outcome?.ok === false) log.warn(MESSAGE, data);
      else log.info(MESSAGE, data);
    } catch (error) {
      log.warn("invalid trace record", { request_id: String(requestId), error: error.message });
    }
  };
}

module.exports = { createTraceRecorder, buildRecord, requestIdOf, failureReason, MESSAGE, SCHEDULER_USER, REASONS };
