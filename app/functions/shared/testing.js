// Lets function tests capture spans without depending on OpenTelemetry themselves.
const { InMemorySpanExporter } = require("@opentelemetry/sdk-trace-base");
const { SpanKind, SpanStatusCode } = require("@opentelemetry/api");

module.exports = { InMemorySpanExporter, SpanKind, SpanStatusCode };
