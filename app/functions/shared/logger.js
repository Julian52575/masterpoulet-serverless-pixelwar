const { traceFields } = require("./tracing");

function createLogger(defaultService, env = process.env) {
  const service = env.K_SERVICE || defaultService;

  function write(severity, message, fields = {}) {
    const entry = {
      ...fields,
      ...traceFields(),
      severity,
      message,
      function: service,
      timestamp: new Date().toISOString()
    };
    const line = JSON.stringify(entry);
    if (severity === "ERROR") console.error(line);
    else console.log(line);
  }

  return {
    info: (message, fields) => write("INFO", message, fields),
    warn: (message, fields) => write("WARNING", message, fields),
    error: (message, fields) => write("ERROR", message, fields)
  };
}

module.exports = { createLogger };
