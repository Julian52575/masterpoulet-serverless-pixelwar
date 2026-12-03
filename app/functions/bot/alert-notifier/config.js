const WEBHOOK_URL = /^https:\/\/(?:(?:canary|ptb)\.)?discord(?:app)?\.com\/api(?:\/v\d+)?\/webhooks\/\d{1,20}\/[A-Za-z0-9_-]{1,100}$/;

function loadConfig(env = process.env) {
  const webhookUrl = String(env.ALERT_WEBHOOK_URL ?? "").trim();
  const problems = [];
  if (!webhookUrl) problems.push("ALERT_WEBHOOK_URL is not configured");
  else if (!WEBHOOK_URL.test(webhookUrl)) {
    problems.push("ALERT_WEBHOOK_URL must be a Discord webhook URL (https://discord.com/api/webhooks/<id>/<token>)");
  }
  return { webhookUrl, problems };
}

module.exports = { loadConfig, WEBHOOK_URL };
