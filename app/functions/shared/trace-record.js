const { trace, isSpanContextValid } = require("@opentelemetry/api");
const { createLogger } = require("./logger");

const SCHEMA_VERSION = 1;
const COLLECTION = "traces";
const DEFAULT_DATABASE = "traces";
const HOUR_MS = 60 * 60 * 1000;
const SUCCESS_TTL_MS = 24 * HOUR_MS;
// Also the expiry of a record whose outcome never arrives (crash, dead letter).
const FAILURE_TTL_MS = 7 * 24 * HOUR_MS;
const SCHEDULER_USER = "scheduler";
const SOURCES = new Set(["web", "discord", "scheduler"]);
const REASONS = new Set(["invalid_request", "unauthorized", "paused", "rate_limited", "discord_error", "internal_error"]);

let defaultDb;
function traceDatabase(env = process.env) {
  if (!defaultDb) {
    const { Firestore } = require("@google-cloud/firestore");
    defaultDb = new Firestore({ databaseId: env.TRACES_DATABASE || DEFAULT_DATABASE });
  }
  return defaultDb;
}

function activeTraceId() {
  const spanContext = trace.getActiveSpan()?.spanContext();
  return spanContext && isSpanContextValid(spanContext) ? spanContext.traceId : undefined;
}

const defined = (object) => Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined));

function buildRecord(requestId, fragment, service, at) {
  const { source, correlationId, request, response, event, outcome } = fragment;
  if (source !== undefined && !SOURCES.has(source)) throw new Error(`unknown trace source: ${source}`);
  if (outcome?.reason !== undefined && !REASONS.has(outcome.reason)) throw new Error(`unknown trace reason: ${outcome.reason}`);

  const record = defined({
    schema_version: SCHEMA_VERSION,
    request_id: requestId,
    trace_id: activeTraceId(),
    source,
    correlation_id: correlationId
  });
  if (request) {
    record.request = defined({ ...request, user_id: request.user_id ?? null, received_at: request.received_at ?? at, service });
    // NOTE: a proxy writes after publishing, so a worker that finishes first gets its 24 h expiry
    // pushed back to 7 days. The record is only kept longer; avoiding it would cost a transaction.
    record.expires_at = new Date(at.getTime() + FAILURE_TTL_MS);
  }
  if (response) record.response = defined({ ...response, sent_at: response.sent_at ?? at, service });
  // A map, not an array: merging adds an event without reading the document.
  if (event) record.events = { [event.id]: defined({ ...event, time: event.time ?? at, source: service }) };
  if (outcome) {
    record.outcome = defined({ ok: Boolean(outcome.ok), reason: outcome.ok ? undefined : outcome.reason ?? "internal_error", completed_at: at, service });
    record.expires_at = new Date(at.getTime() + (outcome.ok ? SUCCESS_TTL_MS : FAILURE_TTL_MS));
  }
  return record;
}

// Events published before request_id existed only carry the Discord interaction id.
const requestIdOf = (event) => event?.request_id ?? event?.interaction_id;

// Errors carrying an HTTP status come from the Discord API clients.
const failureReason = (error) => (error?.status === undefined ? "internal_error" : "discord_error");

/**
 * Each service merges its own part into traces/{requestId}, so nothing written earlier is lost.
 * A failed write is logged, never thrown: tracing must not break the request.
 */
function createTraceRecorder({ service, db = null, now = () => new Date(), log = createLogger(service) }) {
  return async function record(requestId, fragment) {
    if (!requestId) return;
    try {
      const data = buildRecord(String(requestId), fragment, service, now());
      await (db ?? traceDatabase()).collection(COLLECTION).doc(String(requestId)).set(data, { merge: true });
      // Lets Cloud Monitoring count failures from the logs; Firestore stays the record admins read.
      log.info("trace record", defined({
        request_id: String(requestId),
        source: data.source,
        user_id: data.request?.user_id,
        status: data.response?.status,
        event_type: fragment.event?.type,
        ok: data.outcome?.ok,
        reason: data.outcome?.reason
      }));
    } catch (error) {
      log.warn("could not write trace record", { request_id: String(requestId), error: error.message });
    }
  };
}

module.exports = { createTraceRecorder, buildRecord, traceDatabase, requestIdOf, failureReason, COLLECTION, SCHEDULER_USER, REASONS, SUCCESS_TTL_MS, FAILURE_TTL_MS };
