# Alert policies, posted to Discord: Monitoring publishes each incident to the alerts topic, alert-notifier posts it.
# Every environment applies this root, so dev and prod alert alike; the message names the project.
locals {
  dashboards_link = "https://console.cloud.google.com/monitoring/dashboards?project=${var.project_id}"
  logs_link       = "https://console.cloud.google.com/logs/query?project=${var.project_id}"

  # Thresholds on a metric, each read through its aggregation. kind: application or resource (issue #25 asks for both).
  threshold_alerts = {
    dlq = {
      name     = "Pixelwar: messages in a dead-letter queue"
      kind     = "application"
      severity = "ERROR"
      filter   = "metric.type=\"pubsub.googleapis.com/subscription/num_undelivered_messages\" AND ${local.pubsub}${local.one_of.dlq}"
      aligner  = "ALIGN_MAX"
      reducer  = "REDUCE_SUM"
      by       = ["resource.label.subscription_id"]
      period   = "60s"
      above    = 0
      duration = "60s"
      doc      = <<-EOT
        A message failed 5 deliveries and was set aside in a `-dlq-sub` subscription: a draw, a command, a snapshot or an alert was lost for its user.

        1. Find why: Logs Explorer saved query **Pixelwar: errors of every function**, and Log Analytics **Pixelwar: requests a worker handled more than once**.
        2. Fix the cause, then replay or drop the messages: `gcloud pubsub subscriptions pull <topic>-dlq-sub --limit 10`.
        3. The incident closes once the DLQ is empty.
      EOT
    }
    backlog_age = {
      name     = "Pixelwar: Pub/Sub messages waiting over 10 minutes"
      kind     = "application"
      severity = "ERROR"
      filter   = "metric.type=\"pubsub.googleapis.com/subscription/oldest_unacked_message_age\" AND ${local.pubsub}${local.one_of.subscriptions}"
      aligner  = "ALIGN_MAX"
      reducer  = "REDUCE_MAX"
      by       = ["resource.label.subscription_id"]
      period   = "60s"
      above    = 600
      duration = "300s"
      doc      = <<-EOT
        A worker is not keeping up with its subscription (or keeps failing): users wait for their draws, commands or snapshots.

        Look at the **Pixelwar: snapshots and Pub/Sub** dashboard (push results, waiting messages) and at the worker's errors and instances on **Pixelwar: app overview**.
      EOT
    }
    failures = {
      name     = "Pixelwar: requests failing on our side or Discord's"
      kind     = "application"
      severity = "ERROR"
      filter   = "${local.log_metric.failures} AND resource.type=\"cloud_run_revision\" AND metric.label.reason=one_of(\"internal_error\",\"discord_error\")"
      aligner  = "ALIGN_DELTA"
      reducer  = "REDUCE_SUM"
      by       = ["metric.label.service", "metric.label.reason"]
      period   = "300s"
      above    = 3
      duration = "60s"
      doc      = <<-EOT
        More than 3 requests in 5 minutes ended in `internal_error` or `discord_error` (user refusals such as `rate_limited` are not counted).

        Log Analytics: **Pixelwar: failures by service and reason**, then **Pixelwar: 20 latest requests, step by step across services** to follow one. Each trace record links to its trace.
      EOT
    }
    http_5xx = {
      name     = "Pixelwar: functions answering 5xx"
      kind     = "application"
      severity = "ERROR"
      filter   = "metric.type=\"run.googleapis.com/request_count\" AND metric.label.response_code_class=\"5xx\" AND ${local.run}${local.one_of.all_functions}"
      aligner  = "ALIGN_DELTA"
      reducer  = "REDUCE_SUM"
      by       = ["resource.label.service_name"]
      period   = "300s"
      above    = 5
      duration = "60s"
      doc      = <<-EOT
        A function answered more than 5 errors (5xx) in 5 minutes. For Pub/Sub workers a 500 asks for a retry, so this also shows as redeliveries.

        Logs Explorer: **Pixelwar: requests the functions answered with a 5xx** and **Pixelwar: errors of every function**.
      EOT
    }
    discord_latency = {
      name     = "Pixelwar: discord-proxy close to Discord's 3 s deadline"
      kind     = "application"
      severity = "WARNING"
      filter   = "metric.type=\"run.googleapis.com/request_latencies\" AND ${local.run}\"discord-proxy\""
      aligner  = "ALIGN_DELTA"
      reducer  = "REDUCE_PERCENTILE_99"
      by       = []
      period   = "300s"
      above    = 2500
      duration = "60s"
      doc      = <<-EOT
        discord-proxy's p99 latency went over 2.5 s: Discord gives up after 3 s and shows "The application did not respond".

        Log Analytics: **Pixelwar Discord: command response times against the 3 s deadline**; Logs Explorer: **Pixelwar Discord: instance starts (cold starts)**.
      EOT
    }
    reply_failures = {
      name     = "Pixelwar: Discord refused our answers"
      kind     = "application"
      severity = "WARNING"
      filter   = "${local.log_metric.reply_failures} AND resource.type=\"cloud_run_revision\""
      aligner  = "ALIGN_DELTA"
      reducer  = "REDUCE_SUM"
      by       = ["metric.label.service", "metric.label.status"]
      period   = "300s"
      above    = 0
      duration = "60s"
      doc      = <<-EOT
        Discord refused a reply, a snapshot link or a scheduled post: a user saw no answer. A 401/404 often means the interaction expired (15 min) or a webhook was deleted.

        Logs Explorer: **Pixelwar Discord: answers Discord refused**.
      EOT
    }
    memory = {
      name     = "Pixelwar: function memory above 90 %"
      kind     = "resource"
      severity = "WARNING"
      filter   = "metric.type=\"run.googleapis.com/container/memory/utilizations\" AND ${local.run}${local.one_of.all_functions}"
      aligner  = "ALIGN_PERCENTILE_99"
      reducer  = "REDUCE_MAX"
      by       = ["resource.label.service_name"]
      period   = "300s"
      above    = 0.9
      duration = "600s"
      doc      = <<-EOT
        A function has used over 90 % of its memory for 10 minutes; out of memory, its instances crash and requests fail.

        Check **Pixelwar: Cloud Run resources**, then raise its `memory` in `infra/serverless/functions/functions.tf` or find the leak.
      EOT
    }
    cpu = {
      name     = "Pixelwar: function CPU above 90 %"
      kind     = "resource"
      severity = "WARNING"
      filter   = "metric.type=\"run.googleapis.com/container/cpu/utilizations\" AND ${local.run}${local.one_of.all_functions}"
      aligner  = "ALIGN_PERCENTILE_99"
      reducer  = "REDUCE_MAX"
      by       = ["resource.label.service_name"]
      period   = "300s"
      above    = 0.9
      duration = "900s"
      doc      = <<-EOT
        A function has used over 90 % of its CPU for 15 minutes: requests slow down and queue.

        Check **Pixelwar: Cloud Run resources** (CPU, concurrency, instances).
      EOT
    }
  }
}

resource "google_monitoring_notification_channel" "discord" {
  display_name = "Pixelwar Discord alerts"
  type         = "pubsub"
  description  = "Publishes incidents to the alerts topic; alert-notifier posts them to the Discord alert channel"
  labels       = { topic = google_pubsub_topic.main["alerts"].id }

  depends_on = [google_project_service.api]
}

# Monitoring publishes as its notification agent, created on demand.
resource "google_project_service_identity" "monitoring" {
  provider = google-beta
  service  = "monitoring.googleapis.com"

  depends_on = [google_project_service.api]
}

resource "google_pubsub_topic_iam_member" "monitoring_publisher" {
  topic  = google_pubsub_topic.main["alerts"].name
  role   = "roles/pubsub.publisher"
  member = "serviceAccount:service-${data.google_project.this.number}@gcp-sa-monitoring-notification.iam.gserviceaccount.com"

  depends_on = [google_project_service_identity.monitoring, google_monitoring_notification_channel.discord]
}

resource "google_monitoring_alert_policy" "threshold" {
  for_each              = merge(local.threshold_alerts, local.cluster_threshold_alerts)
  display_name          = each.value.name
  combiner              = "OR"
  severity              = each.value.severity
  notification_channels = [google_monitoring_notification_channel.discord.id]
  user_labels           = { app = "pixelwar", kind = each.value.kind }

  conditions {
    display_name = each.value.name

    condition_threshold {
      filter                  = each.value.filter
      comparison              = "COMPARISON_GT"
      threshold_value         = each.value.above
      duration                = each.value.duration
      evaluation_missing_data = "EVALUATION_MISSING_DATA_INACTIVE"

      aggregations {
        alignment_period     = each.value.period
        per_series_aligner   = each.value.aligner
        cross_series_reducer = each.value.reducer
        group_by_fields      = each.value.by
      }

      trigger {
        count = 1
      }
    }
  }

  alert_strategy {
    auto_close = "1800s"
  }

  documentation {
    subject   = each.value.name
    mime_type = "text/markdown"
    content   = "${trimspace(each.value.doc)}\n\nDashboards: ${local.dashboards_link}"
  }

  depends_on = [google_pubsub_topic_iam_member.monitoring_publisher]
}

# The scheduler asks for a snapshot every 5 minutes; each one ends stored, skipped or failed.
resource "google_monitoring_alert_policy" "snapshots_stopped" {
  display_name          = "Pixelwar: no snapshot taken for 30 minutes"
  combiner              = "OR"
  severity              = "ERROR"
  notification_channels = [google_monitoring_notification_channel.discord.id]
  user_labels           = { app = "pixelwar", kind = "application" }

  conditions {
    display_name = "No snapshot-worker result for 30 minutes"

    condition_absent {
      filter   = "${local.log_metric.snapshots} AND resource.type=\"cloud_run_revision\""
      duration = "1800s"

      aggregations {
        alignment_period     = "300s"
        per_series_aligner   = "ALIGN_DELTA"
        cross_series_reducer = "REDUCE_SUM"
      }

      trigger {
        count = 1
      }
    }
  }

  alert_strategy {
    auto_close = "1800s"
  }

  documentation {
    subject   = "Pixelwar: no snapshot taken for 30 minutes"
    mime_type = "text/markdown"
    content   = <<-EOT
      snapshot-worker logged no result for 30 minutes although Cloud Scheduler asks every 5: the scheduler job, the snapshot-requested topic or the worker is broken.

      Logs Explorer: **Pixelwar: Cloud Scheduler snapshot job runs** and **Pixelwar: snapshot-worker and snapshot-notifier steps**. Dashboards: ${local.dashboards_link}
    EOT
  }

  depends_on = [google_pubsub_topic_iam_member.monitoring_publisher]
}

# A log line, not a rate: a function that cannot start or crashes on a request.
resource "google_monitoring_alert_policy" "function_crash" {
  display_name          = "Pixelwar: function crashed or misconfigured"
  combiner              = "OR"
  severity              = "ERROR"
  notification_channels = [google_monitoring_notification_channel.discord.id]
  user_labels           = { app = "pixelwar", kind = "application" }

  conditions {
    display_name = "invalid configuration or unhandled error logged"

    condition_matched_log {
      filter = "${local.function_scope} AND jsonPayload.message=~\"^(invalid configuration|unhandled .*error)$\""
      label_extractors = {
        service = "EXTRACT(resource.labels.service_name)"
      }
    }
  }

  alert_strategy {
    auto_close = "1800s"
    notification_rate_limit {
      period = "300s"
    }
  }

  documentation {
    subject   = "Pixelwar: $${log.extracted_label.service} crashed or is misconfigured"
    mime_type = "text/markdown"
    content   = <<-EOT
      A function logged `invalid configuration` (it refuses to start: missing variable or secret) or an unhandled error.

      Logs Explorer: **Pixelwar: configuration and tracing problems at startup** and **Pixelwar: errors of every function**: ${local.logs_link}
    EOT
  }

  depends_on = [google_pubsub_topic_iam_member.monitoring_publisher]
}
