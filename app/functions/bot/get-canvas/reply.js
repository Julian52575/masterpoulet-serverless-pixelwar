const { log } = require("./logger");

// Resolves to { reason: "discord_error" } when Discord refused the reply, so the trace record shows it.
function createReplier({ discord }) {
  return async function reply(event, content, files = []) {
    try {
      await discord.editOriginal(event, { content }, files);
    } catch (error) {
      if (error.retryable) throw error;
      log.warn("could not reply to the user", {
        correlation_id: event.correlation_id,
        command: event.type,
        error: error.message,
        status: error.status
      });
      return { reason: "discord_error" };
    }
    return undefined;
  };
}

module.exports = { createReplier };
