// Cloud Monitoring's Pub/Sub notification (schema 1.2) turned into a Discord message.
class InvalidAlertError extends Error {}

// Discord's embed limits.
const TITLE_MAX = 256;
const DESCRIPTION_MAX = 4096;
const FIELD_MAX = 1024;

const COLORS = { open: 0xe5484d, warning: 0xf5a524, closed: 0x30a46c };

const text = (value, max) => {
  const s = String(value ?? "").trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};

function parseAlert(rawBody) {
  let envelope;
  let notification;
  try {
    envelope = JSON.parse(Buffer.isBuffer(rawBody) ? rawBody.toString("utf8") : String(rawBody ?? ""));
    notification = JSON.parse(Buffer.from(String(envelope?.message?.data ?? ""), "base64").toString("utf8"));
  } catch {
    throw new InvalidAlertError("not a Pub/Sub push message holding JSON");
  }
  const incident = notification?.incident;
  if (!incident || typeof incident !== "object" || typeof incident.policy_name !== "string") {
    throw new InvalidAlertError("message holds no Cloud Monitoring incident");
  }
  return { incident, messageId: envelope.message.messageId ?? envelope.message.message_id ?? null, deliveryAttempt: envelope.deliveryAttempt ?? null };
}

function colorOf(incident) {
  if (incident.state === "closed") return COLORS.closed;
  return /warning/i.test(String(incident.severity ?? "")) ? COLORS.warning : COLORS.open;
}

function timeOf(seconds) {
  const date = new Date(Number(seconds) * 1000);
  return Number.isFinite(date.getTime()) && Number(seconds) > 0 ? date.toISOString() : undefined;
}

function formatAlert(incident) {
  const closed = incident.state === "closed";
  const title = `${closed ? "✅ Resolved" : "🚨 Firing"}: ${incident.documentation?.subject || incident.policy_name}`;
  const description = [incident.summary, incident.documentation?.content].map((part) => String(part ?? "").trim()).filter(Boolean).join("\n\n");
  const fields = [
    ["Severity", incident.severity],
    ["Condition", incident.condition_name],
    ["Observed", incident.observed_value],
    ["Threshold", incident.threshold_value],
    ["Project", incident.scoping_project_id]
  ]
    .filter(([, value]) => value !== undefined && value !== null && String(value).trim() !== "")
    .map(([name, value]) => ({ name, value: text(value, FIELD_MAX), inline: true }));

  const embed = { title: text(title, TITLE_MAX), color: colorOf(incident), fields };
  if (description) embed.description = text(description, DESCRIPTION_MAX);
  if (/^https:\/\//.test(String(incident.url ?? ""))) embed.url = incident.url;
  const timestamp = timeOf(closed ? incident.ended_at : incident.started_at);
  if (timestamp) embed.timestamp = timestamp;

  return { embeds: [embed] };
}

module.exports = { parseAlert, formatAlert, InvalidAlertError, COLORS };
