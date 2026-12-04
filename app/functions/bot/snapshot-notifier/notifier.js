const { parseStorageEvent, InvalidEventError } = require("./cloudevent");
const { log } = require("./logger");
const { inSpan, recordStatus, SpanKind } = require("@pixelwar/shared/tracing");
const { failureReason } = require("@pixelwar/shared/trace-record");

const ACK = 204;
const REJECT = 400;
const RETRY = 500;
const SNAPSHOT_PREFIX = "snapshots/";
const SCHEDULER = "scheduler";
const SCHEDULED_ID = "scheduled-";
const MAX_CHAIN = 50;
const MANIFEST = /^manifests\/[A-Za-z0-9_-]{1,200}\.json$/;

const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;

function readableTime(iso) {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : `${date.toISOString().slice(0, 19).replace("T", " ")} UTC`;
}

function snapshotMessage({ url, requestedAt, pixelCount, ttlMinutes, title = "📸 Snapshot" }) {
  const when = readableTime(requestedAt);
  const count = Number.parseInt(pixelCount, 10);
  const details = [when && `from ${when}`, Number.isInteger(count) && plural(count, "pixel")].filter(Boolean);
  const validity = ttlMinutes % 60 === 0 ? plural(ttlMinutes / 60, "hour") : plural(ttlMinutes, "minute");
  return `${title}${details.length ? ` ${details.join(", ")}` : ""}: ${url}\n(link valid for ${validity})`;
}

function isPostTime(requestedAt, previousAt, everyMinutes) {
  const period = everyMinutes * 60 * 1000;
  const at = Date.parse(requestedAt);
  const before = Date.parse(previousAt);
  if (!Number.isFinite(at)) return false;
  return !Number.isFinite(before) || Math.floor(at / period) !== Math.floor(before / period);
}

function createNotifier({ files, discord, bucket, ttlMinutes, webhook = null, postEveryMinutes = 60, recordTrace = async () => {} }) {
  async function previousScheduledAt(manifestName) {
    if (typeof manifestName !== "string" || !MANIFEST.test(manifestName)) return null;
    let manifest = await files.readJson(manifestName);
    for (let step = 0; step < MAX_CHAIN; step++) {
      if (typeof manifest?.previous !== "string" || !MANIFEST.test(manifest.previous)) return null;
      manifest = await files.readJson(manifest.previous);
      if (String(manifest?.snapshot_id ?? "").startsWith(SCHEDULED_ID)) return manifest.requested_at ?? null;
    }
    return null;
  }

  async function postScheduled(name, metadata, context) {
    if (!webhook) {
      log.info("scheduled snapshot not posted: no channel webhook configured", context);
      return { statusCode: ACK, outcome: { ok: true } };
    }
    try {
      if (!isPostTime(metadata.requested_at, await previousScheduledAt(metadata.manifest), postEveryMinutes)) {
        log.info("scheduled snapshot not posted: already one in this period", { ...context, post_every_minutes: postEveryMinutes });
        return { statusCode: ACK, outcome: { ok: true } };
      }

      const url = await files.signedUrl(name, ttlMinutes);
      await webhook.post({
        content: snapshotMessage({ url, requestedAt: metadata.requested_at, pixelCount: metadata.pixel_count, ttlMinutes, title: "🕒 Scheduled snapshot" })
      });
      log.info("scheduled snapshot posted", { ...context, ttl_minutes: ttlMinutes });
      return { statusCode: ACK, outcome: { ok: true } };
    } catch (error) {
      if (error.status !== undefined && !error.retryable) {
        log.warn("could not post the scheduled snapshot", { ...context, error: error.message, status: error.status });
        return { statusCode: ACK, outcome: { ok: false, reason: "discord_error" } };
      }
      log.error("scheduled snapshot post failed", { ...context, error: error.message, status: error.status });
      return { statusCode: RETRY, outcome: { ok: false, reason: failureReason(error) } };
    }
  }

  async function deliver(name, metadata, context) {
    if (!metadata.interaction_token && metadata.requested_by === SCHEDULER) {
      return postScheduled(name, metadata, context);
    }

    if (!metadata.application_id || !metadata.interaction_token) {
      log.warn("snapshot has no Discord interaction to answer", context);
      return { statusCode: ACK, outcome: { ok: false, reason: "internal_error" } };
    }

    try {
      const url = await files.signedUrl(name, ttlMinutes);
      await discord.editOriginal(
        { application_id: metadata.application_id, interaction_token: metadata.interaction_token },
        { content: snapshotMessage({ url, requestedAt: metadata.requested_at, pixelCount: metadata.pixel_count, ttlMinutes }) }
      );
      log.info("snapshot link sent", { ...context, ttl_minutes: ttlMinutes });
      return { statusCode: ACK, outcome: { ok: true } };
    } catch (error) {
      if (error.status !== undefined && !error.retryable) {
        log.warn("could not send the snapshot link to Discord", { ...context, error: error.message, status: error.status });
        return { statusCode: ACK, outcome: { ok: false, reason: "discord_error" } };
      }
      log.error("snapshot notification failed", { ...context, error: error.message, status: error.status });
      return { statusCode: RETRY, outcome: { ok: false, reason: failureReason(error) } };
    }
  }

  return async function handle(headers, rawBody) {
    let event;
    try {
      event = parseStorageEvent(headers, rawBody);
    } catch (error) {
      if (!(error instanceof InvalidEventError)) throw error;
      log.warn("invalid storage event", { error: error.message });
      return { statusCode: REJECT };
    }

    const fields = { event_id: event.id, object: event.name, event_source: event.source, delivery_attempt: event.deliveryAttempt };
    if (!event.finalized || event.bucket !== bucket || !event.name.startsWith(SNAPSHOT_PREFIX) || !event.name.endsWith(".png")) {
      log.info("storage event ignored", { ...fields, event_type: event.type, bucket: event.bucket });
      return { statusCode: ACK };
    }

    let metadata;
    try {
      metadata = await files.metadataOf(event.name);
    } catch (error) {
      log.error("could not read snapshot metadata", { ...fields, error: error.message });
      return { statusCode: RETRY };
    }

    const context = { ...fields, correlation_id: metadata.correlation_id, snapshot_id: metadata.snapshot_id };
    return inSpan("snapshot-notifier deliver", { kind: SpanKind.CONSUMER, parent: { traceparent: metadata.traceparent }, attributes: context }, async (span) => {
      const { statusCode, outcome } = await deliver(event.name, metadata, context);
      recordStatus(span, statusCode);
      // The snapshot id is the request id: the interaction id, or scheduled-<message id>.
      await recordTrace(metadata.snapshot_id, { outcome });
      return { statusCode };
    });
  };
}

module.exports = { createNotifier, snapshotMessage, isPostTime, SNAPSHOT_PREFIX };
