const { parsePushMessage, InvalidMessageError } = require("./envelope");
const { log } = require("./logger");
const { inSpan, recordStatus, SpanKind } = require("@pixelwar/shared/tracing");
const { requestIdOf, failureReason } = require("@pixelwar/shared/trace-record");

const ACK = 204;
const REJECT = 400;
const RETRY = 500;

const REFUSED = "⛔ This command is for administrators only.";

function createWorker({ handlers, authorizer, discord, recordTrace = async () => {} }) {
  async function refuse(event, fields) {
    log.warn("admin command refused", fields);
    try {
      await discord.editOriginal(event, { content: REFUSED });
    } catch (error) {
      log.warn("could not tell the user the command was refused", {
        ...fields,
        error: error.message,
        status: error.status
      });
      if (error.retryable) return { statusCode: RETRY, outcome: { ok: false, reason: "unauthorized" } };
    }
    return { statusCode: ACK, outcome: { ok: false, reason: "unauthorized" } };
  }

  async function processEvent(event, fields) {
    if (!Object.hasOwn(handlers, event.type)) {
      log.warn("unsupported command type", fields);
      return { statusCode: REJECT, outcome: { ok: false, reason: "invalid_request" } };
    }

    if (!authorizer.isAdmin(event)) return refuse(event, fields);

    log.info("command received", fields);
    const started = Date.now();
    let refusal;

    try {
      refusal = await handlers[event.type](event);
    } catch (error) {
      log.error("command failed", { ...fields, error: error.message, duration_ms: Date.now() - started });
      return { statusCode: RETRY, outcome: { ok: false, reason: failureReason(error) } };
    }

    log.info("command processed", { ...fields, duration_ms: Date.now() - started });
    return { statusCode: ACK, outcome: refusal?.reason ? { ok: false, reason: refusal.reason } : { ok: true } };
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

    const { event, messageId, deliveryAttempt, attributes } = message;
    const fields = {
      correlation_id: event.correlation_id,
      command: event.type,
      user_id: event.user_id,
      interaction_id: event.interaction_id,
      message_id: messageId,
      delivery_attempt: deliveryAttempt
    };

    const name = `admin-cmd ${Object.hasOwn(handlers, event.type) ? event.type : "unknown"}`;
    return inSpan(name, { kind: SpanKind.CONSUMER, parent: attributes, attributes: fields }, async (span) => {
      const { statusCode, outcome } = await processEvent(event, fields);
      recordStatus(span, statusCode);
      await recordTrace(requestIdOf(event), { outcome });
      return { statusCode };
    });
  };
}

module.exports = { createWorker, REFUSED };
