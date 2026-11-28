# Trace records: one structured log line per service per request (@pixelwar/shared/trace-record),
# kept 7 days in their own bucket, where Log Analytics queries only scan trace records.
locals {
  # Matches the MESSAGE of app/functions/shared/trace-record.js: change both together.
  trace_record_filter = "jsonPayload.message=\"trace record\""
}

resource "google_logging_project_bucket_config" "traces" {
  project          = var.project_id
  location         = "global"
  bucket_id        = "pixelwar-traces"
  retention_days   = 7
  enable_analytics = true
  description      = "Per-request trace records of the Pixelwar functions, joined on request_id"

  depends_on = [google_project_service.api]
}

# A same-project bucket needs no grant for the sink's writer identity.
resource "google_logging_project_sink" "traces" {
  name                   = "pixelwar-traces"
  destination            = "logging.googleapis.com/${google_logging_project_bucket_config.traces.id}"
  filter                 = local.trace_record_filter
  unique_writer_identity = true
}

# Without it, _Default would keep a second copy for 30 days, past the 7 days asked for.
resource "google_logging_project_exclusion" "traces_from_default" {
  name        = "pixelwar-traces-not-in-default"
  description = "Trace records are kept only in the pixelwar-traces bucket"
  filter      = local.trace_record_filter
}

# Log-based metrics see every entry, excluded ones included, so this counts all failures.
resource "google_logging_metric" "request_failures" {
  name        = "pixelwar/request_failures"
  description = "Requests that ended in a failure, by service and reason (e.g. web-auth + discord_error: logins Discord broke)"
  filter      = "${local.trace_record_filter} AND jsonPayload.outcome.ok=false"

  metric_descriptor {
    metric_kind = "DELTA"
    value_type  = "INT64"
    unit        = "1"

    labels {
      key         = "service"
      value_type  = "STRING"
      description = "Function that ended the request"
    }
    labels {
      key         = "reason"
      value_type  = "STRING"
      description = "invalid_request, unauthorized, paused, rate_limited, discord_error or internal_error"
    }
  }

  label_extractors = {
    service = "EXTRACT(jsonPayload.service)"
    reason  = "EXTRACT(jsonPayload.outcome.reason)"
  }
}
