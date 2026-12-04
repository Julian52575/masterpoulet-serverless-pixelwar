const { parseAlert, formatAlert, InvalidAlertError } = require("./alert");
const { log } = require("./logger");

const ACK = 204;
const REJECT = 400;
const RETRY = 500;

// A rejected or failed message is retried by Pub/Sub, then dead-lettered to alerts-dlq.
function createNotifier({ post }) {
  return async function handle(rawBody) {
    let alert;
    try {
      alert = parseAlert(rawBody);
    } catch (error) {
      if (!(error instanceof InvalidAlertError)) throw error;
      log.warn("invalid alert message", { error: error.message });
      return REJECT;
    }

    const { incident, messageId, deliveryAttempt } = alert;
    const fields = {
      incident_id: incident.incident_id,
      policy: incident.policy_name,
      state: incident.state,
      message_id: messageId,
      delivery_attempt: deliveryAttempt
    };
    try {
      await post(formatAlert(incident));
    } catch (error) {
      if (error.status !== undefined && !error.retryable) {
        log.error("Discord refused the alert", { ...fields, status: error.status });
        return REJECT;
      }
      log.error("could not post the alert", { ...fields, status: error.status, error: error.message });
      return RETRY;
    }
    log.info("alert posted", fields);
    return ACK;
  };
}

module.exports = { createNotifier, ACK, REJECT, RETRY };
