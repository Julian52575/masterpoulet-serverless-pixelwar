const { parsePushMessage, InvalidMessageError } = require("./envelope");
const { InvalidRequestError } = require("./snapshot");
const { log } = require("./logger");
const { inSpan, recordStatus, SpanKind } = require("@pixelwar/shared/tracing");
const { SCHEDULER_USER } = require("@pixelwar/shared/trace-record");

const SNAPSHOT_SCHEDULED = "snapshot.scheduled";

// Undefined lets the recorder use its own clock when Pub/Sub gave no usable publish time.
function validDate(value) {
  const date = new Date(value ?? NaN);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

const ACK = 204;
const REJECT = 400;
const RETRY = 500;

// A stored snapshot leaves the outcome to snapshot-notifier, which answers the user.
function createWorker({ takeSnapshot, recordTrace = async () => {} }) {
  async function take(event, fields, delivery) {
    log.info("snapshot requested", fields);
    const started = Date.now();

    try {
      const result = await takeSnapshot(event, delivery);
      if (result.skipped) {
        log.info("snapshot skipped: nothing changed", { ...fields, snapshot_id: result.snapshotId, duration_ms: Date.now() - started });
        return { statusCode: ACK, outcome: { ok: true } };
      }
      log.info("snapshot stored", {
        ...fields,
        snapshot_id: result.snapshotId ?? fields.snapshot_id,
        scheduled: result.scheduled,
        object: result.name,
        pixel_count: result.count,
        mode: result.mode,
        changed_tiles: result.changedTiles,
        pixels_read: result.pixelsRead,
        bytes: result.bytes,
        duration_ms: Date.now() - started
      });
      return { statusCode: ACK };
    } catch (error) {
      if (error instanceof InvalidRequestError) {
        log.warn("invalid snapshot request", { ...fields, error: error.message });
        return { statusCode: REJECT, outcome: { ok: false, reason: "invalid_request" } };
      }
      log.error("snapshot failed", { ...fields, error: error.message, duration_ms: Date.now() - started });
      return { statusCode: RETRY, outcome: { ok: false, reason: "internal_error" } };
    }
  }

  return async function handle(rawBody) {
    let message;
    try {
      message = parsePushMessage(rawBody);
    } catch (error) {
      if (!(error instanceof InvalidMessageError)) throw error;
      log.warn("invalid pubsub push message", { error: error.message });
      return { statusCode: REJECT };
    }

    const { event, messageId, publishTime, deliveryAttempt, attributes } = message;
    const fields = {
      correlation_id: event.correlation_id ?? messageId,
      snapshot_id: event.snapshot_id,
      requested_by: event.requested_by,
      event_type: event.type,
      message_id: messageId,
      delivery_attempt: deliveryAttempt
    };

    const scheduled = event.type === SNAPSHOT_SCHEDULED;
    // The same ids snapshot.js gives the snapshot, so snapshot-notifier completes the same record.
    const requestId = scheduled ? `scheduled-${messageId}` : event.request_id ?? event.snapshot_id;

    return inSpan("snapshot-worker take snapshot", { kind: SpanKind.CONSUMER, parent: attributes, attributes: fields }, async (span) => {
      // No proxy saw a scheduled run, so the worker opens its record, before the notifier can complete it.
      if (scheduled) {
        await recordTrace(requestId, {
          source: "scheduler",
          request: { received_at: validDate(publishTime), user_id: SCHEDULER_USER, route: SNAPSHOT_SCHEDULED }
        });
      }
      const { statusCode, outcome } = await take(event, fields, { messageId, publishTime });
      recordStatus(span, statusCode);
      if (outcome) await recordTrace(requestId, { outcome });
      return { statusCode };
    });
  };
}

module.exports = { createWorker };
