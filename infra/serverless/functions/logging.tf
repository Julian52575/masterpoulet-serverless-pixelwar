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

# Shared saved queries, listed under "Saved" in Logs Explorer and Log Analytics.
locals {
  traces_view = "${var.project_id}.global.${google_logging_project_bucket_config.traces.bucket_id}._AllLogs"

  # Logs Explorer queries do not keep their scope: pick the pixelwar-traces/_AllLogs log view before running them.
  trace_filter_queries = {
    "pixelwar-trace-records" = {
      display_name = "Pixelwar: trace records (scope: pixelwar-traces log view)"
      filter       = local.trace_record_filter
    }
    "pixelwar-trace-failures" = {
      display_name = "Pixelwar: failed requests (scope: pixelwar-traces log view)"
      filter       = "${local.trace_record_filter} AND jsonPayload.outcome.ok=false"
    }
  }

  trace_sql_queries = {
    "pixelwar-trace-requests"       = { display_name = "Pixelwar: requests of the last day", file = "requests.sql" }
    "pixelwar-trace-request-lines"  = { display_name = "Pixelwar: 20 latest requests, step by step across services", file = "request-lines.sql" }
    "pixelwar-trace-admin-commands" = { display_name = "Pixelwar: admin commands (/admin, /snapshot)", file = "admin-commands.sql" }
    "pixelwar-trace-failure-count"  = { display_name = "Pixelwar: failures by service and reason", file = "failures.sql" }
    "pixelwar-discord-latency"      = { display_name = "Pixelwar Discord: command response times against the 3 s deadline", file = "discord-latency.sql" }
  }

  # The functions behind the Discord bot. Their own logs stay in _Default, the default scope.
  discord_services = ["discord-proxy", "admin-cmd", "draw-pixel", "get-canvas", "snapshot-worker", "snapshot-notifier"]
  discord_scope    = "resource.type=\"cloud_run_revision\" AND resource.labels.service_name=(${join(" OR ", [for s in local.discord_services : "\"${s}\""])})"

  discord_filter_queries = {
    "pixelwar-discord-instance-starts" = {
      display_name = "Pixelwar Discord: instance starts (cold starts) and their startup probes"
      filter       = "${local.discord_scope} AND log_id(\"run.googleapis.com/varlog/system\") AND (textPayload:\"Starting new instance\" OR textPayload:\"STARTUP\")"
      summary      = ["resource.labels.service_name", "resource.labels.revision_name"]
    }
    "pixelwar-discord-proxy-requests" = {
      display_name = "Pixelwar Discord: interactions reaching discord-proxy, with latency"
      filter       = "resource.type=\"cloud_run_revision\" AND resource.labels.service_name=\"discord-proxy\" AND log_id(\"run.googleapis.com/requests\")"
      summary      = ["httpRequest.status", "httpRequest.latency"]
    }
    "pixelwar-discord-problems" = {
      display_name = "Pixelwar Discord: warnings and errors of the bot functions"
      filter       = "${local.discord_scope} AND severity>=WARNING"
      summary      = ["resource.labels.service_name", "jsonPayload.message"]
    }
  }
}

resource "google_logging_saved_query" "trace_filter" {
  for_each     = local.trace_filter_queries
  parent       = "projects/${var.project_id}"
  location     = "global"
  name         = each.key
  display_name = each.value.display_name
  visibility   = "SHARED"

  logging_query {
    filter = each.value.filter
    summary_fields { field = "jsonPayload.service" }
    summary_fields { field = "jsonPayload.request_id" }
    summary_fields { field = "jsonPayload.outcome.reason" }
  }
}

resource "google_logging_saved_query" "trace_sql" {
  for_each     = local.trace_sql_queries
  parent       = "projects/${var.project_id}"
  location     = "global"
  name         = each.key
  display_name = each.value.display_name
  visibility   = "SHARED"

  ops_analytics_query {
    sql_query_text = templatefile("${path.module}/queries/${each.value.file}", { view = local.traces_view })
  }
}

resource "google_logging_saved_query" "discord_filter" {
  for_each     = local.discord_filter_queries
  parent       = "projects/${var.project_id}"
  location     = "global"
  name         = each.key
  display_name = each.value.display_name
  visibility   = "SHARED"

  logging_query {
    filter = each.value.filter
    dynamic "summary_fields" {
      for_each = each.value.summary
      content {
        field = summary_fields.value
      }
    }
  }
}
