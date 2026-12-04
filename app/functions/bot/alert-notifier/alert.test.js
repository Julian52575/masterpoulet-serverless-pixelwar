const { test, describe } = require("node:test");
const assert = require("node:assert/strict");
const { parseAlert, formatAlert, InvalidAlertError, COLORS } = require("./alert");

const INCIDENT = {
  incident_id: "0.abc",
  scoping_project_id: "masterpoulet-dev",
  url: "https://console.cloud.google.com/monitoring/alerting/incidents/0.abc?project=masterpoulet-dev",
  state: "open",
  started_at: 1764763200,
  ended_at: null,
  summary: "Messages in dead-letter queues for masterpoulet-dev is above the threshold of 0 with a value of 2.",
  policy_name: "Pixelwar: messages in a dead-letter queue",
  condition_name: "DLQ backlog above 0",
  severity: "Error",
  observed_value: "2",
  threshold_value: "0",
  documentation: { content: "Look at the -dlq-sub subscriptions.", mime_type: "text/markdown", subject: "Pixelwar: DLQ not empty" }
};

const push = (notification, extra = {}) =>
  Buffer.from(JSON.stringify({ message: { data: Buffer.from(JSON.stringify(notification)).toString("base64"), messageId: "m-1" }, deliveryAttempt: 2, ...extra }));

describe("parseAlert", () => {
  test("reads the incident of a Monitoring notification out of a Pub/Sub push", () => {
    assert.deepEqual(parseAlert(push({ incident: INCIDENT, version: "1.2" })), { incident: INCIDENT, messageId: "m-1", deliveryAttempt: 2 });
  });

  test("rejects a body that is not JSON, data that is not JSON, and a message without an incident", () => {
    assert.throws(() => parseAlert(Buffer.from("nope")), InvalidAlertError);
    assert.throws(() => parseAlert(JSON.stringify({ message: { data: Buffer.from("x").toString("base64") } })), InvalidAlertError);
    assert.throws(() => parseAlert(push({ version: "1.2" })), /no Cloud Monitoring incident/);
    assert.throws(() => parseAlert(undefined), InvalidAlertError);
  });
});

describe("formatAlert", () => {
  test("an open incident is a red embed with its subject, summary, runbook and values", () => {
    const [embed] = formatAlert(INCIDENT).embeds;
    assert.equal(embed.title, "🚨 Firing: Pixelwar: DLQ not empty");
    assert.equal(embed.color, COLORS.open);
    assert.equal(embed.url, INCIDENT.url);
    assert.equal(embed.timestamp, "2025-12-03T12:00:00.000Z");
    assert.match(embed.description, /above the threshold[\s\S]*-dlq-sub/);
    assert.deepEqual(embed.fields.map((f) => f.name), ["Severity", "Condition", "Observed", "Threshold", "Project"]);
  });

  test("a closed incident is green, titled after the policy without a subject, stamped when it ended", () => {
    const [embed] = formatAlert({ ...INCIDENT, state: "closed", ended_at: 1764766800, documentation: undefined }).embeds;
    assert.equal(embed.title, "✅ Resolved: Pixelwar: messages in a dead-letter queue");
    assert.equal(embed.color, COLORS.closed);
    assert.equal(embed.timestamp, "2025-12-03T13:00:00.000Z");
  });

  test("a warning is orange", () => {
    assert.equal(formatAlert({ ...INCIDENT, severity: "Warning" }).embeds[0].color, COLORS.warning);
  });

  test("leaves out what is missing or unsafe, and keeps within Discord's limits", () => {
    const [embed] = formatAlert({ policy_name: "x".repeat(300), url: "javascript:alert(1)", started_at: "soon", observed_value: "", severity: null }).embeds;
    assert.equal(embed.title.length, 256);
    assert.ok(embed.title.endsWith("…"));
    assert.equal(embed.url, undefined);
    assert.equal(embed.timestamp, undefined);
    assert.equal(embed.description, undefined);
    assert.deepEqual(embed.fields, []);
  });
});
