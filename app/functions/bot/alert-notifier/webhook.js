const TIMEOUT_MS = 10000;

class WebhookError extends Error {
  constructor(status) {
    super(`Discord webhook responded ${status}`);
    this.status = status;
    this.retryable = status === 429 || status >= 500;
  }
}

function createWebhook({ url, fetch = globalThis.fetch }) {
  return async function post(message) {
    const response = await fetch(`${url}?wait=true`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ allowed_mentions: { parse: [] }, ...message }),
      signal: AbortSignal.timeout(TIMEOUT_MS)
    });
    if (!response.ok) throw new WebhookError(response.status);
  };
}

module.exports = { createWebhook, WebhookError };
