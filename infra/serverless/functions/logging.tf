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
    "pixelwar-request-durations"    = { display_name = "Pixelwar: end-to-end time of each request of the last day, slowest first", file = "request-durations.sql" }
    "pixelwar-latency-percentiles"  = { display_name = "Pixelwar: end-to-end p50/p95/p99 per hour and action", file = "latency-percentiles.sql" }
    "pixelwar-unfinished-requests"  = { display_name = "Pixelwar: requests no service ended (lost or crashed)", file = "unfinished-requests.sql" }
    "pixelwar-retries"              = { display_name = "Pixelwar: requests a worker handled more than once (Pub/Sub retries)", file = "retries.sql" }
    "pixelwar-traffic-by-hour"      = { display_name = "Pixelwar: requests per hour by source and action", file = "traffic-by-hour.sql" }
    "pixelwar-daily-summary"        = { display_name = "Pixelwar: daily requests, users and failure rate", file = "daily-summary.sql" }
    "pixelwar-top-users"            = { display_name = "Pixelwar: 50 most active users of the week", file = "top-users.sql" }
    "pixelwar-refusals"             = { display_name = "Pixelwar: rate-limited and paused draws per user and day", file = "refusals.sql" }
    "pixelwar-web-logins"           = { display_name = "Pixelwar web: logins per day and result", file = "logins.sql" }
    "pixelwar-snapshots"            = { display_name = "Pixelwar: snapshots of the last day, scheduled and /snapshot", file = "snapshots.sql" }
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
    "pixelwar-discord-reply-failures" = {
      display_name = "Pixelwar Discord: answers Discord refused (the user saw no reply)"
      filter       = "${local.discord_scope} AND jsonPayload.message=(\"could not reply to the user\" OR \"could not tell the user the command was refused\" OR \"could not send the snapshot link to Discord\" OR \"could not post the scheduled snapshot\")"
      summary      = ["resource.labels.service_name", "jsonPayload.status", "jsonPayload.error"]
    }
    "pixelwar-discord-commands" = {
      display_name = "Pixelwar Discord: commands received, refused and published by discord-proxy"
      filter       = "resource.type=\"cloud_run_revision\" AND resource.labels.service_name=\"discord-proxy\" AND jsonPayload.message=(\"discord command received\" OR \"discord command published\" OR \"admin command refused\" OR \"unknown discord command\" OR \"failed to publish discord command\")"
      summary      = ["jsonPayload.message", "jsonPayload.command", "jsonPayload.user_id"]
    }
    "pixelwar-discord-signatures" = {
      display_name = "Pixelwar Discord: interactions refused before reading them (bad signature or body)"
      filter       = "resource.type=\"cloud_run_revision\" AND resource.labels.service_name=\"discord-proxy\" AND jsonPayload.message=(\"discord signature rejected\" OR \"invalid request body encoding\" OR \"signed body is not valid JSON\" OR \"unsupported interaction type\" OR \"DISCORD_PUBLIC_KEY is not configured\")"
      summary      = ["jsonPayload.message"]
    }
  }

  # Their own logs, in _Default: the default scope of Logs Explorer.
  web_scope = "resource.type=\"cloud_run_revision\" AND resource.labels.service_name=(\"web-proxy\" OR \"web-auth\")"

  filter_queries = {
    # Issue #25's check: one /draw or web draw, filtered on its correlation_id, shows the proxy and every worker.
    "pixelwar-correlation" = {
      display_name = "Pixelwar: lines carrying a correlation id (add jsonPayload.correlation_id=\"<id>\" to follow one)"
      filter       = "${local.function_scope} AND jsonPayload.correlation_id:*"
      summary      = ["jsonPayload.correlation_id", "resource.labels.service_name", "jsonPayload.message", "jsonPayload.command"]
    }
    "pixelwar-errors" = {
      display_name = "Pixelwar: errors of every function"
      filter       = "${local.function_scope} AND severity>=ERROR"
      summary      = ["resource.labels.service_name", "jsonPayload.message", "jsonPayload.error"]
    }
    "pixelwar-http-5xx" = {
      display_name = "Pixelwar: requests the functions answered with a 5xx"
      filter       = "${local.function_scope} AND log_id(\"run.googleapis.com/requests\") AND httpRequest.status>=500"
      summary      = ["resource.labels.service_name", "httpRequest.status", "httpRequest.latency"]
    }
    "pixelwar-slow-requests" = {
      display_name = "Pixelwar: HTTP requests slower than 1 s (discord-proxy, web-proxy, web-auth)"
      filter       = "resource.type=\"cloud_run_revision\" AND resource.labels.service_name=(\"discord-proxy\" OR \"web-proxy\" OR \"web-auth\") AND log_id(\"run.googleapis.com/requests\") AND httpRequest.latency>=\"1s\""
      summary      = ["resource.labels.service_name", "httpRequest.requestUrl", "httpRequest.latency"]
    }
    "pixelwar-instance-starts" = {
      display_name = "Pixelwar: instance starts of every function"
      filter       = "${local.function_scope} AND log_id(\"run.googleapis.com/varlog/system\") AND textPayload:\"Starting new instance\""
      summary      = ["resource.labels.service_name", "resource.labels.revision_name"]
    }
    "pixelwar-pubsub-redeliveries" = {
      display_name = "Pixelwar: Pub/Sub messages delivered again to a worker"
      filter       = "${local.function_scope} AND jsonPayload.delivery_attempt>1"
      summary      = ["resource.labels.service_name", "jsonPayload.delivery_attempt", "jsonPayload.message"]
    }
    "pixelwar-config-problems" = {
      display_name = "Pixelwar: configuration and tracing problems at startup"
      filter       = "${local.function_scope} AND jsonPayload.message=(\"invalid configuration\" OR \"configuration warning\" OR \"tracing disabled: GOOGLE_CLOUD_PROJECT is not set\" OR \"could not export traces\" OR \"BYPASS_DISCORD enabled: unauthenticated draws accepted\")"
      summary      = ["resource.labels.service_name", "jsonPayload.message", "jsonPayload.problem"]
    }
    "pixelwar-web-draws" = {
      display_name = "Pixelwar web: draws published, refused or invalid, and applied by draw-pixel"
      filter       = "resource.type=\"cloud_run_revision\" AND ((resource.labels.service_name=\"web-proxy\" AND jsonPayload.message=~\"web draw\") OR (resource.labels.service_name=\"draw-pixel\" AND jsonPayload.message=\"web draw applied\"))"
      summary      = ["jsonPayload.message", "jsonPayload.user_id", "jsonPayload.status"]
    }
    "pixelwar-web-login-steps" = {
      display_name = "Pixelwar web: Discord login steps (started, completed, refused)"
      filter       = "resource.type=\"cloud_run_revision\" AND resource.labels.service_name=\"web-auth\" AND jsonPayload.message=~\"^(discord login|discord refused the login|oauth )\""
      summary      = ["jsonPayload.message", "jsonPayload.user_id"]
    }
    "pixelwar-web-problems" = {
      display_name = "Pixelwar web: warnings and errors of web-proxy and web-auth"
      filter       = "${local.web_scope} AND severity>=WARNING"
      summary      = ["resource.labels.service_name", "jsonPayload.message", "jsonPayload.error"]
    }
    "pixelwar-snapshot-pipeline" = {
      display_name = "Pixelwar: snapshot-worker and snapshot-notifier steps"
      filter       = "resource.type=\"cloud_run_revision\" AND resource.labels.service_name=(\"snapshot-worker\" OR \"snapshot-notifier\") AND jsonPayload.message:*"
      summary      = ["resource.labels.service_name", "jsonPayload.message", "jsonPayload.snapshot_id"]
    }
    "pixelwar-scheduler" = {
      display_name = "Pixelwar: Cloud Scheduler snapshot job runs"
      filter       = "resource.type=\"cloud_scheduler_job\" AND resource.labels.job_id=\"${google_cloud_scheduler_job.snapshot.name}\""
      summary      = ["severity", "jsonPayload.status"]
    }
    "pixelwar-gateway" = {
      display_name = "Pixelwar: API Gateway requests"
      filter       = "resource.type=\"apigateway.googleapis.com/Gateway\""
      summary      = ["httpRequest.requestUrl", "httpRequest.status", "httpRequest.latency"]
    }
    "pixelwar-builds" = {
      display_name = "Pixelwar: failed function builds (Cloud Build)"
      filter       = "resource.type=\"build\" AND severity>=ERROR"
      summary      = ["resource.labels.build_id"]
    }
    "pixelwar-changes" = {
      display_name = "Pixelwar: deployments and configuration changes (admin activity audit logs)"
      filter       = "log_id(\"cloudaudit.googleapis.com/activity\") AND protoPayload.serviceName=(\"cloudfunctions.googleapis.com\" OR \"run.googleapis.com\" OR \"pubsub.googleapis.com\" OR \"apigateway.googleapis.com\" OR \"secretmanager.googleapis.com\" OR \"cloudscheduler.googleapis.com\" OR \"logging.googleapis.com\" OR \"monitoring.googleapis.com\")"
      summary      = ["protoPayload.methodName", "protoPayload.resourceName", "protoPayload.authenticationInfo.principalEmail"]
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

resource "google_logging_saved_query" "filter" {
  for_each     = local.filter_queries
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
