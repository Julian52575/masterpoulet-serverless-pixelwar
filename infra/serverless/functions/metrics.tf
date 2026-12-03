# Log-based metrics behind the dashboards (dashboards.tf). They count from their creation on, not backwards.
# Labels stay low-cardinality: user ids and request ids belong in the saved queries, not in metrics.
locals {
  function_scope = "resource.type=\"cloud_run_revision\" AND resource.labels.service_name=(${join(" OR ", [for s in keys(local.function_specs) : "\"${s}\""])})"
}

resource "google_logging_metric" "requests" {
  name        = "pixelwar/requests"
  description = "Requests entering Pixelwar (the request part of a trace record), by entry service, source, route and command"
  filter      = "${local.trace_record_filter} AND jsonPayload.request:*"

  metric_descriptor {
    metric_kind = "DELTA"
    value_type  = "INT64"
    unit        = "1"

    labels {
      key         = "service"
      description = "Function that received the request: discord-proxy, web-proxy, web-auth or snapshot-worker"
    }
    labels {
      key         = "source"
      description = "discord, web or scheduler"
    }
    labels {
      key         = "route"
      description = "Website route (pixel, callback) or snapshot.scheduled"
    }
    labels {
      key         = "command"
      description = "Discord command (draw, get, snapshot, admin.*)"
    }
  }

  label_extractors = {
    service = "EXTRACT(jsonPayload.service)"
    source  = "EXTRACT(jsonPayload.source)"
    route   = "EXTRACT(jsonPayload.request.route)"
    command = "EXTRACT(jsonPayload.request.command)"
  }
}

resource "google_logging_metric" "request_outcomes" {
  name        = "pixelwar/request_outcomes"
  description = "Outcomes of Pixelwar requests (successes and failures), by the service that ended them"
  filter      = "${local.trace_record_filter} AND jsonPayload.outcome:*"

  metric_descriptor {
    metric_kind = "DELTA"
    value_type  = "INT64"
    unit        = "1"

    labels {
      key         = "service"
      description = "Function that ended the request"
    }
    labels {
      key         = "ok"
      description = "true or false"
    }
    labels {
      key         = "reason"
      description = "Failure reason, empty on success"
    }
  }

  label_extractors = {
    service = "EXTRACT(jsonPayload.service)"
    ok      = "EXTRACT(jsonPayload.outcome.ok)"
    reason  = "EXTRACT(jsonPayload.outcome.reason)"
  }
}

# Every function logs duration_ms on the line that closes a unit of work.
resource "google_logging_metric" "work_durations" {
  name        = "pixelwar/work_durations"
  description = "Time the workers spend on a command, a canvas render or a snapshot, by service, command and step"
  filter      = "${local.function_scope} AND jsonPayload.duration_ms:*"

  metric_descriptor {
    metric_kind = "DELTA"
    value_type  = "DISTRIBUTION"
    unit        = "ms"

    labels {
      key         = "service"
      description = "Function that did the work"
    }
    labels {
      key         = "command"
      description = "Command type, when there is one"
    }
    labels {
      key         = "step"
      description = "The log message: command processed, command failed, canvas rendered, snapshot stored..."
    }
  }

  value_extractor = "EXTRACT(jsonPayload.duration_ms)"
  label_extractors = {
    service = "EXTRACT(resource.labels.service_name)"
    command = "EXTRACT(jsonPayload.command)"
    step    = "EXTRACT(jsonPayload.message)"
  }

  # 10 ms to about 70 min.
  bucket_options {
    exponential_buckets {
      num_finite_buckets = 40
      growth_factor      = 1.5
      scale              = 10
    }
  }
}

# The first line of each delivery: a repeat means the previous attempt failed or timed out.
resource "google_logging_metric" "pubsub_redeliveries" {
  name        = "pixelwar/pubsub_redeliveries"
  description = "Pub/Sub messages delivered again to a worker (delivery_attempt above 1), by service"
  filter      = "${local.function_scope} AND jsonPayload.delivery_attempt>1 AND jsonPayload.message=(\"command received\" OR \"snapshot requested\")"

  metric_descriptor {
    metric_kind = "DELTA"
    value_type  = "INT64"
    unit        = "1"

    labels {
      key         = "service"
      description = "Worker that received the message again"
    }
  }

  label_extractors = {
    service = "EXTRACT(resource.labels.service_name)"
  }
}

resource "google_logging_metric" "web_draws" {
  name        = "pixelwar/web_draws"
  description = "Website draws by web-proxy's decision: published, refused (paused, rate limited) or invalid"
  filter      = "resource.type=\"cloud_run_revision\" AND resource.labels.service_name=\"web-proxy\" AND jsonPayload.message=(\"web draw published\" OR \"web draw refused: paused\" OR \"web draw refused: rate limited\" OR \"invalid web draw\" OR \"failed to publish web draw\")"

  metric_descriptor {
    metric_kind = "DELTA"
    value_type  = "INT64"
    unit        = "1"

    labels {
      key         = "decision"
      description = "The log message, e.g. web draw published"
    }
  }

  label_extractors = {
    decision = "EXTRACT(jsonPayload.message)"
  }
}

resource "google_logging_metric" "web_logins" {
  name        = "pixelwar/web_logins"
  description = "Steps of the website's Discord login: started, completed, cancelled, refused or failed"
  filter      = "resource.type=\"cloud_run_revision\" AND resource.labels.service_name=\"web-auth\" AND jsonPayload.message=~\"^(discord login|discord refused the login|oauth )\""

  metric_descriptor {
    metric_kind = "DELTA"
    value_type  = "INT64"
    unit        = "1"

    labels {
      key         = "step"
      description = "The log message, e.g. discord login started, discord login, oauth state mismatch"
    }
  }

  label_extractors = {
    step = "EXTRACT(jsonPayload.message)"
  }
}

resource "google_logging_metric" "snapshots" {
  name        = "pixelwar/snapshots"
  description = "Snapshots taken by snapshot-worker, by result and mode (full or incremental)"
  filter      = "resource.type=\"cloud_run_revision\" AND resource.labels.service_name=\"snapshot-worker\" AND jsonPayload.message=(\"snapshot stored\" OR \"snapshot skipped: nothing changed\" OR \"snapshot failed\" OR \"invalid snapshot request\")"

  metric_descriptor {
    metric_kind = "DELTA"
    value_type  = "INT64"
    unit        = "1"

    labels {
      key         = "result"
      description = "The log message, e.g. snapshot stored"
    }
    labels {
      key         = "mode"
      description = "How a stored snapshot was built"
    }
  }

  label_extractors = {
    result = "EXTRACT(jsonPayload.message)"
    mode   = "EXTRACT(jsonPayload.mode)"
  }
}

# The user saw no answer, or a stale "thinking..." message.
resource "google_logging_metric" "discord_reply_failures" {
  name        = "pixelwar/discord_reply_failures"
  description = "Answers Discord refused (reply, snapshot link, scheduled post), by service and HTTP status"
  filter      = "${local.function_scope} AND jsonPayload.message=(\"could not reply to the user\" OR \"could not tell the user the command was refused\" OR \"could not send the snapshot link to Discord\" OR \"could not post the scheduled snapshot\")"

  metric_descriptor {
    metric_kind = "DELTA"
    value_type  = "INT64"
    unit        = "1"

    labels {
      key         = "service"
      description = "Function that tried to answer"
    }
    labels {
      key         = "status"
      description = "HTTP status Discord answered"
    }
  }

  label_extractors = {
    service = "EXTRACT(resource.labels.service_name)"
    status  = "EXTRACT(jsonPayload.status)"
  }
}
