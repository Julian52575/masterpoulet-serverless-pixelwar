const { randomUUID } = require("node:crypto");
const nacl = require("tweetnacl");
const { log } = require("./logger");
const { parseInteraction } = require("./interaction");
const { publishCommand } = require("./publisher");
const { readAdmins, readPublicKey } = require("./config");
const { createAuthorizer } = require("./admins");
const { annotate } = require("@pixelwar/shared/tracing");
const { createTraceRecorder } = require("@pixelwar/shared/trace-record");
const { SNAPSHOT_REQUESTED } = require("./routing");

const EPHEMERAL = 64;
const ADMIN_ONLY = new Set(["snapshot"]);
const REFUSED = "⛔ This command is for administrators only.";

function reply(statusCode, body, correlationId) {
  return {
    statusCode,
    headers: {
      "content-type": "application/json",
      "x-correlation-id": correlationId
    },
    body: JSON.stringify(body)
  };
}

const MAX_TIMESTAMP_AGE_SECONDS = 300;

function verifyDiscordRequest(publicKey, signature, timestamp, rawBody) {
  if (!publicKey || !signature || !timestamp || rawBody == null) {
    return false;
  }

  try {
    if (!/^[0-9a-f]{128}$/i.test(signature)) return false;
    if (!/^[0-9a-f]{64}$/i.test(publicKey)) return false;
    if (!/^\d+$/.test(timestamp)) return false;

    const age = Math.floor(Date.now() / 1000) - Number(timestamp);
    if (age < -30 || age > MAX_TIMESTAMP_AGE_SECONDS) return false;

    const body = Buffer.isBuffer(rawBody)
      ? rawBody
      : Buffer.from(rawBody, "utf8");

    const message = Buffer.concat([
      Buffer.from(timestamp, "utf8"),
      body
    ]);

    return nacl.sign.detached.verify(
      message,
      Buffer.from(signature, "hex"),
      Buffer.from(publicKey, "hex")
    );
  } catch {
    return false;
  }
}

async function command(interaction, { publish, isAdmin }, trace) {
  const correlationId = randomUUID();
  annotate({ correlation_id: correlationId });
  trace.correlationId = correlationId;
  const command = parseInteraction(interaction);

  if (!command) {
    log.warn("unknown discord command", {
      correlation_id: correlationId,
      command: interaction.data?.name
    });
    trace.outcome = { ok: false, reason: "invalid_request" };
    return reply(200, {
      type: 4,
      data: { content: "Unknown command.", flags: EPHEMERAL }
    }, correlationId);
  }

  const fields = {
    correlation_id: correlationId,
    command: command.type,
    user_id: command.user_id,
    interaction_id: command.interaction_id,
    guild_id: command.guild_id
  };
  log.info("discord command received", fields);
  annotate(fields);
  trace.command = command.type;

  if (ADMIN_ONLY.has(command.type) && !isAdmin(command)) {
    log.warn("admin command refused", fields);
    trace.outcome = { ok: false, reason: "unauthorized" };
    return reply(200, { type: 4, data: { content: REFUSED, flags: EPHEMERAL } }, correlationId);
  }

  try {
    const messageId = await publish({ ...command, request_id: trace.requestId, correlation_id: correlationId });
    trace.event = { id: String(messageId), type: command.type === "snapshot" ? SNAPSHOT_REQUESTED : command.type };
    log.info("discord command published", { ...fields, message_id: messageId });
  } catch (error) {
    log.error("failed to publish discord command", { ...fields, error: error.message });
    trace.outcome = { ok: false, reason: "internal_error" };
    return reply(500, { error: "Failed to queue command" }, correlationId);
  }

  const deferred = command.type.startsWith("admin.")
    ? { type: 5, data: { flags: EPHEMERAL } }
    : { type: 5 };
  return reply(200, deferred, correlationId);
}

const discordUser = (interaction) => interaction.member?.user ?? interaction.user;

// Only slash commands are traced: a PING or a bad signature has no user behind it.
async function tracedCommand(interaction, deps) {
  const trace = { requestId: interaction.id, receivedAt: deps.now() };
  let result = reply(500, { error: "internal error" });
  try {
    result = await command(interaction, deps, trace);
    return result;
  } finally {
    await deps.recordTrace(trace.requestId, {
      source: "discord",
      correlationId: trace.correlationId,
      request: {
        received_at: trace.receivedAt,
        user_id: discordUser(interaction)?.id ?? null,
        username: discordUser(interaction)?.global_name ?? discordUser(interaction)?.username,
        command: trace.command ?? interaction.data?.name
      },
      response: { status: result.statusCode },
      event: trace.event,
      outcome: trace.outcome
    });
  }
}

function createHandler({ publish, isAdmin = () => false, recordTrace = async () => {}, now = () => new Date() }) {
  return async function handler(event) {
    const headers = Object.fromEntries(
      Object.entries(event.headers || {}).map(([key, value]) => [
        key.toLowerCase(),
        value
      ])
    );

    const publicKey = readPublicKey();
    const signature = headers["x-signature-ed25519"];
    const timestamp = headers["x-signature-timestamp"];

    const encodedBody = event.body ?? "";
    let rawBody;

    try {
      rawBody = event.isBase64Encoded
        ? Buffer.from(encodedBody, "base64")
        : Buffer.from(encodedBody, "utf8");
    } catch {
      log.warn("invalid request body encoding");
      return { statusCode: 400, body: "Invalid request body" };
    }

    if (!publicKey) {
      log.error("DISCORD_PUBLIC_KEY is not configured");
    }

    if (!verifyDiscordRequest(publicKey, signature, timestamp, rawBody)) {
      log.warn("discord signature rejected", {
        has_signature: Boolean(signature),
        has_timestamp: Boolean(timestamp)
      });
      return {
        statusCode: 401,
        headers: { "content-type": "text/plain" },
        body: "Invalid or missing Discord signature"
      };
    }

    let interaction;

    try {
      interaction = JSON.parse(rawBody.toString("utf8"));
    } catch {
      log.warn("signed body is not valid JSON");
      return { statusCode: 400, body: "Invalid JSON" };
    }

    if (interaction.type === 1) {
      return {
        statusCode: 200,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ type: 1 })
      };
    }

    if (interaction.type === 2) return tracedCommand(interaction, { publish, isAdmin, recordTrace, now });

    log.warn("unsupported interaction type", { interaction_type: interaction.type });
    return { statusCode: 400, body: "Unsupported interaction type" };
  };
}

const handler = createHandler({
  publish: publishCommand,
  isAdmin: createAuthorizer(readAdmins()).isAdmin,
  recordTrace: createTraceRecorder({ service: "discord-proxy" })
});

module.exports = { createHandler, handler, verifyDiscordRequest };
