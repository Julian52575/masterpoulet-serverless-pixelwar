# Cloud Monitoring dashboards. Every environment applies this root, so dev and prod get the same dashboards.
# Each widget is a short spec (kind xy, score, logs or text) turned into the API's JSON at the bottom of this file.
locals {
  log_metric = {
    for key, metric in {
      requests       = google_logging_metric.requests
      outcomes       = google_logging_metric.request_outcomes
      failures       = google_logging_metric.request_failures
      durations      = google_logging_metric.work_durations
      redeliveries   = google_logging_metric.pubsub_redeliveries
      web_draws      = google_logging_metric.web_draws
      web_logins     = google_logging_metric.web_logins
      snapshots      = google_logging_metric.snapshots
      reply_failures = google_logging_metric.discord_reply_failures
    } : key => "metric.type=\"logging.googleapis.com/user/${metric.name}\""
  }

  one_of = {
    all_functions = "one_of(${join(",", [for s in keys(local.function_specs) : "\"${s}\""])})"
    bot           = "one_of(${join(",", [for s in local.discord_services : "\"${s}\""])})"
    web           = "one_of(\"web-proxy\",\"web-auth\")"
    entry         = "one_of(\"discord-proxy\",\"web-proxy\",\"web-auth\")"
    subscriptions = "one_of(${join(",", [for s in keys(local.subscriptions) : "\"${s}\""])})"
    dlq           = "one_of(${join(",", [for t in local.topics : "\"${t}-dlq-sub\""])})"
  }

  run    = "resource.type=\"cloud_run_revision\" AND resource.label.service_name="
  pubsub = "resource.type=\"pubsub_subscription\" AND resource.label.subscription_id="
  errors = "metric.type=\"logging.googleapis.com/log_entry_count\" AND metric.label.severity=one_of(\"ERROR\",\"CRITICAL\",\"ALERT\",\"EMERGENCY\")"

  project_logs = "projects/${data.google_project.this.number}"
  traces_logs  = "projects/${data.google_project.this.number}/locations/global/buckets/${google_logging_project_bucket_config.traces.bucket_id}/views/_AllLogs"

  # Distribution percentiles, one line each.
  percentiles = { p50 = "REDUCE_PERCENTILE_50", p95 = "REDUCE_PERCENTILE_95", p99 = "REDUCE_PERCENTILE_99" }

  dashboards = {
    overview = {
      name = "Pixelwar: app overview"
      rows = [
        {
          height = 8
          widgets = [
            { kind = "score", title = "Requests, last hour", filter = local.log_metric.requests, aligner = "ALIGN_DELTA", reducer = "REDUCE_SUM", period = "3600s" },
            { kind = "score", title = "Failed requests, last hour", filter = local.log_metric.failures, aligner = "ALIGN_DELTA", reducer = "REDUCE_SUM", period = "3600s", thresholds = [{ value = 0.5, color = "YELLOW" }, { value = 20, color = "RED" }] },
            { kind = "score", title = "5xx answers, last hour", filter = "metric.type=\"run.googleapis.com/request_count\" AND metric.label.response_code_class=\"5xx\" AND ${local.run}${local.one_of.all_functions}", aligner = "ALIGN_DELTA", reducer = "REDUCE_SUM", period = "3600s", thresholds = [{ value = 0.5, color = "YELLOW" }, { value = 10, color = "RED" }] },
            { kind = "score", title = "Errors logged, last hour", filter = "${local.errors} AND ${local.run}${local.one_of.all_functions}", aligner = "ALIGN_DELTA", reducer = "REDUCE_SUM", period = "3600s", thresholds = [{ value = 0.5, color = "YELLOW" }, { value = 10, color = "RED" }] },
          ]
        },
        {
          height = 5
          widgets = [{
            kind    = "text"
            title   = "Where to look next"
            content = "Counts come from log-based metrics (`pixelwar/*`) and start when they were created. To follow one request across services, open **Log Analytics → Saved → Pixelwar: …** (requests of the last day, end-to-end time, unfinished requests, retries). Logs Explorer saved queries on the trace records need the scope *Log view → pixelwar-traces/_AllLogs*. Alerts post to the Discord alert channel (see docs/Monitoring.md). More dashboards: **Pixelwar: Discord bot**, **Pixelwar: website**, **Pixelwar: snapshots and Pub/Sub**, **Pixelwar: Cloud Run resources**."
          }]
        },
        {
          height = 16
          widgets = [
            { kind = "xy", title = "Requests by source and entry service (per 5 min)", y = "requests", plot = "STACKED_BAR", sets = [{ filter = local.log_metric.requests, aligner = "ALIGN_DELTA", reducer = "REDUCE_SUM", by = ["metric.label.source", "metric.label.service"], period = "300s" }] },
            { kind = "xy", title = "Failures by service and reason (per 5 min)", y = "requests", plot = "STACKED_BAR", sets = [{ filter = local.log_metric.failures, aligner = "ALIGN_DELTA", reducer = "REDUCE_SUM", by = ["metric.label.service", "metric.label.reason"], period = "300s" }] },
          ]
        },
        {
          height = 16
          widgets = [
            { kind = "xy", title = "Request latency p95 by function", y = "ms", thresholds = [{ value = 3000, color = "RED", label = "Discord deadline" }], sets = [{ filter = "metric.type=\"run.googleapis.com/request_latencies\" AND ${local.run}${local.one_of.all_functions}", aligner = "ALIGN_DELTA", reducer = "REDUCE_PERCENTILE_95", by = ["resource.label.service_name"] }] },
            { kind = "xy", title = "Answers by function and status class (per 5 min)", y = "requests", plot = "STACKED_BAR", sets = [{ filter = "metric.type=\"run.googleapis.com/request_count\" AND ${local.run}${local.one_of.all_functions}", aligner = "ALIGN_DELTA", reducer = "REDUCE_SUM", by = ["resource.label.service_name", "metric.label.response_code_class"], period = "300s" }] },
          ]
        },
        {
          height = 16
          widgets = [
            { kind = "xy", title = "Active instances by function", y = "instances", plot = "STACKED_AREA", sets = [{ filter = "metric.type=\"run.googleapis.com/container/instance_count\" AND metric.label.state=\"active\" AND ${local.run}${local.one_of.all_functions}", aligner = "ALIGN_MAX", reducer = "REDUCE_SUM", by = ["resource.label.service_name"] }] },
            { kind = "xy", title = "Warnings and errors logged by function (per 5 min)", y = "entries", plot = "STACKED_BAR", sets = [{ filter = "metric.type=\"logging.googleapis.com/log_entry_count\" AND metric.label.severity=one_of(\"WARNING\",\"ERROR\",\"CRITICAL\",\"ALERT\",\"EMERGENCY\") AND ${local.run}${local.one_of.all_functions}", aligner = "ALIGN_DELTA", reducer = "REDUCE_SUM", by = ["resource.label.service_name", "metric.label.severity"], period = "300s" }] },
          ]
        },
        {
          height = 16
          widgets = [
            { kind = "xy", title = "Pub/Sub messages waiting, by subscription", y = "messages", sets = [{ filter = "metric.type=\"pubsub.googleapis.com/subscription/num_undelivered_messages\" AND ${local.pubsub}${local.one_of.subscriptions}", aligner = "ALIGN_MAX", reducer = "REDUCE_SUM", by = ["resource.label.subscription_id"] }] },
            { kind = "xy", title = "Messages in the dead-letter queues", y = "messages", thresholds = [{ value = 0.5, color = "RED", label = "any" }], sets = [{ filter = "metric.type=\"pubsub.googleapis.com/subscription/num_undelivered_messages\" AND ${local.pubsub}${local.one_of.dlq}", aligner = "ALIGN_MAX", reducer = "REDUCE_SUM", by = ["resource.label.subscription_id"] }] },
          ]
        },
        {
          height = 16
          widgets = [
            { kind = "xy", title = "Processing latency: push delivery to ack, p95 by subscription", y = "ms", sets = [{ filter = "metric.type=\"pubsub.googleapis.com/subscription/push_request_latencies\" AND ${local.pubsub}${local.one_of.subscriptions}", aligner = "ALIGN_DELTA", reducer = "REDUCE_PERCENTILE_95", by = ["resource.label.subscription_id"], period = "300s" }] },
            { kind = "xy", title = "Concurrent requests per instance, p95", y = "requests", sets = [{ filter = "metric.type=\"run.googleapis.com/container/max_request_concurrencies\" AND ${local.run}${local.one_of.all_functions}", aligner = "ALIGN_DELTA", reducer = "REDUCE_PERCENTILE_95", by = ["resource.label.service_name"] }] },
          ]
        },
        {
          height = 16
          widgets = [
            # Cloud Run answers 429 when no instance can take the request; web-proxy's 429s also include users' own rate limit.
            { kind = "xy", title = "Throttled requests (429) by function (per 5 min)", y = "requests", plot = "STACKED_BAR", sets = [{ filter = "metric.type=\"run.googleapis.com/request_count\" AND metric.label.response_code=\"429\" AND ${local.run}${local.one_of.all_functions}", aligner = "ALIGN_DELTA", reducer = "REDUCE_SUM", by = ["resource.label.service_name"], period = "300s" }] },
            {
              kind  = "xy"
              title = "Storage errors: Firestore and snapshot bucket calls that failed (per 5 min)"
              y     = "calls"
              plot  = "STACKED_BAR"
              sets = [
                { filter = "metric.type=\"firestore.googleapis.com/api/request_count\" AND metric.label.response_code!=\"OK\"", aligner = "ALIGN_DELTA", reducer = "REDUCE_SUM", by = ["metric.label.response_code"], period = "300s", legend = "Firestore $${metric.label.response_code}" },
                { filter = "metric.type=\"storage.googleapis.com/api/request_count\" AND resource.type=\"gcs_bucket\" AND resource.label.bucket_name=\"${google_storage_bucket.snapshots.name}\" AND metric.label.response_code!=\"OK\"", aligner = "ALIGN_DELTA", reducer = "REDUCE_SUM", by = ["metric.label.response_code"], period = "300s", legend = "Storage $${metric.label.response_code}" },
              ]
            },
          ]
        },
        {
          height = 20
          widgets = [
            { kind = "logs", title = "Errors of every function", filter = "${local.function_scope} AND severity>=ERROR" },
            { kind = "logs", title = "Failed requests (trace records)", filter = "${local.trace_record_filter} AND jsonPayload.outcome.ok=false", views = [local.traces_logs] },
          ]
        },
      ]
    }

    discord = {
      name = "Pixelwar: Discord bot"
      rows = [
        {
          height = 8
          widgets = [
            { kind = "score", title = "Commands, last hour", filter = "${local.log_metric.requests} AND metric.label.service=\"discord-proxy\"", aligner = "ALIGN_DELTA", reducer = "REDUCE_SUM", period = "3600s" },
            { kind = "score", title = "Failed commands, last hour", filter = "${local.log_metric.failures} AND metric.label.service=${local.one_of.bot}", aligner = "ALIGN_DELTA", reducer = "REDUCE_SUM", period = "3600s", thresholds = [{ value = 0.5, color = "YELLOW" }, { value = 10, color = "RED" }] },
            { kind = "score", title = "Answers Discord refused, last hour", filter = local.log_metric.reply_failures, aligner = "ALIGN_DELTA", reducer = "REDUCE_SUM", period = "3600s", thresholds = [{ value = 0.5, color = "RED" }] },
            { kind = "score", title = "discord-proxy latency p99, last hour (ms)", filter = "metric.type=\"run.googleapis.com/request_latencies\" AND ${local.run}\"discord-proxy\"", aligner = "ALIGN_DELTA", reducer = "REDUCE_PERCENTILE_99", period = "3600s", thresholds = [{ value = 1500, color = "YELLOW" }, { value = 2500, color = "RED" }] },
          ]
        },
        {
          height = 16
          widgets = [
            { kind = "xy", title = "Commands by name (per 5 min)", y = "commands", plot = "STACKED_BAR", sets = [{ filter = "${local.log_metric.requests} AND metric.label.service=\"discord-proxy\"", aligner = "ALIGN_DELTA", reducer = "REDUCE_SUM", by = ["metric.label.command"], period = "300s" }] },
            { kind = "xy", title = "Outcomes by worker (per 5 min)", y = "requests", plot = "STACKED_BAR", sets = [{ filter = "${local.log_metric.outcomes} AND metric.label.service=${local.one_of.bot}", aligner = "ALIGN_DELTA", reducer = "REDUCE_SUM", by = ["metric.label.service", "metric.label.ok", "metric.label.reason"], period = "300s" }] },
          ]
        },
        {
          height = 16
          widgets = [
            {
              kind       = "xy"
              title      = "discord-proxy latency, against Discord's 3 s deadline"
              y          = "ms"
              thresholds = [{ value = 3000, color = "RED", label = "3 s deadline" }]
              sets       = [for name, reducer in local.percentiles : { filter = "metric.type=\"run.googleapis.com/request_latencies\" AND ${local.run}\"discord-proxy\"", aligner = "ALIGN_DELTA", reducer = reducer, legend = name }]
            },
            { kind = "xy", title = "Instance startup time p95 (cold starts)", y = "ms", plot = "STACKED_BAR", sets = [{ filter = "metric.type=\"run.googleapis.com/container/startup_latencies\" AND ${local.run}${local.one_of.bot}", aligner = "ALIGN_DELTA", reducer = "REDUCE_PERCENTILE_95", by = ["resource.label.service_name"], period = "300s" }] },
          ]
        },
        {
          height = 16
          widgets = [
            { kind = "xy", title = "Worker time per command, p95", y = "ms", sets = [{ filter = "${local.log_metric.durations} AND metric.label.step=one_of(\"command processed\",\"command failed\")", aligner = "ALIGN_DELTA", reducer = "REDUCE_PERCENTILE_95", by = ["metric.label.command"], period = "300s" }] },
            { kind = "xy", title = "Active instances of the bot functions", y = "instances", plot = "STACKED_AREA", sets = [{ filter = "metric.type=\"run.googleapis.com/container/instance_count\" AND metric.label.state=\"active\" AND ${local.run}${local.one_of.bot}", aligner = "ALIGN_MAX", reducer = "REDUCE_SUM", by = ["resource.label.service_name"] }] },
          ]
        },
        {
          height = 16
          widgets = [
            { kind = "xy", title = "Answers Discord refused, by service and HTTP status", y = "answers", plot = "STACKED_BAR", sets = [{ filter = local.log_metric.reply_failures, aligner = "ALIGN_DELTA", reducer = "REDUCE_SUM", by = ["metric.label.service", "metric.label.status"], period = "300s" }] },
            { kind = "xy", title = "Pub/Sub redeliveries by worker", y = "messages", plot = "STACKED_BAR", sets = [{ filter = local.log_metric.redeliveries, aligner = "ALIGN_DELTA", reducer = "REDUCE_SUM", by = ["metric.label.service"], period = "300s" }] },
          ]
        },
        {
          height = 20
          widgets = [
            { kind = "logs", title = "Warnings and errors of the bot functions", filter = "${local.discord_scope} AND severity>=WARNING" },
          ]
        },
      ]
    }

    web = {
      name = "Pixelwar: website"
      rows = [
        {
          height = 8
          widgets = [
            { kind = "score", title = "Draws published, last hour", filter = "${local.log_metric.web_draws} AND metric.label.decision=\"web draw published\"", aligner = "ALIGN_DELTA", reducer = "REDUCE_SUM", period = "3600s" },
            { kind = "score", title = "Draws refused, last hour", filter = "${local.log_metric.web_draws} AND metric.label.decision=starts_with(\"web draw refused\")", aligner = "ALIGN_DELTA", reducer = "REDUCE_SUM", period = "3600s" },
            { kind = "score", title = "Logins completed, last hour", filter = "${local.log_metric.web_logins} AND metric.label.step=\"discord login\"", aligner = "ALIGN_DELTA", reducer = "REDUCE_SUM", period = "3600s" },
            { kind = "score", title = "web-proxy and web-auth 5xx, last hour", filter = "metric.type=\"run.googleapis.com/request_count\" AND metric.label.response_code_class=\"5xx\" AND ${local.run}${local.one_of.web}", aligner = "ALIGN_DELTA", reducer = "REDUCE_SUM", period = "3600s", thresholds = [{ value = 0.5, color = "YELLOW" }, { value = 10, color = "RED" }] },
          ]
        },
        {
          height = 16
          widgets = [
            { kind = "xy", title = "Draws by web-proxy's decision (per 5 min)", y = "draws", plot = "STACKED_BAR", sets = [{ filter = local.log_metric.web_draws, aligner = "ALIGN_DELTA", reducer = "REDUCE_SUM", by = ["metric.label.decision"], period = "300s" }] },
            { kind = "xy", title = "Login steps (per 5 min)", y = "logins", plot = "STACKED_BAR", sets = [{ filter = local.log_metric.web_logins, aligner = "ALIGN_DELTA", reducer = "REDUCE_SUM", by = ["metric.label.step"], period = "300s" }] },
          ]
        },
        {
          height = 16
          widgets = [
            { kind = "xy", title = "Answers by function and status (per 5 min)", y = "requests", plot = "STACKED_BAR", sets = [{ filter = "metric.type=\"run.googleapis.com/request_count\" AND ${local.run}${local.one_of.web}", aligner = "ALIGN_DELTA", reducer = "REDUCE_SUM", by = ["resource.label.service_name", "metric.label.response_code"], period = "300s" }] },
            { kind = "xy", title = "Latency p95 of web-proxy and web-auth", y = "ms", sets = [{ filter = "metric.type=\"run.googleapis.com/request_latencies\" AND ${local.run}${local.one_of.web}", aligner = "ALIGN_DELTA", reducer = "REDUCE_PERCENTILE_95", by = ["resource.label.service_name"] }] },
          ]
        },
        {
          height = 16
          widgets = [
            {
              kind  = "xy"
              title = "Time draw-pixel takes to apply a website draw"
              y     = "ms"
              sets  = [for name, reducer in local.percentiles : { filter = "${local.log_metric.durations} AND metric.label.service=\"draw-pixel\" AND metric.label.command=\"web.draw\"", aligner = "ALIGN_DELTA", reducer = reducer, legend = name, period = "300s" }]
            },
            { kind = "xy", title = "Website failures by service and reason (per 5 min)", y = "requests", plot = "STACKED_BAR", sets = [{ filter = "${local.log_metric.failures} AND metric.label.service=one_of(\"web-proxy\",\"web-auth\",\"draw-pixel\")", aligner = "ALIGN_DELTA", reducer = "REDUCE_SUM", by = ["metric.label.service", "metric.label.reason"], period = "300s" }] },
          ]
        },
        {
          height = 20
          widgets = [
            { kind = "logs", title = "Warnings and errors of web-proxy and web-auth", filter = "${local.web_scope} AND severity>=WARNING" },
          ]
        },
      ]
    }

    pipeline = {
      name = "Pixelwar: snapshots and Pub/Sub"
      rows = [
        {
          height = 8
          widgets = [
            { kind = "score", title = "Snapshots stored, last hour", filter = "${local.log_metric.snapshots} AND metric.label.result=\"snapshot stored\"", aligner = "ALIGN_DELTA", reducer = "REDUCE_SUM", period = "3600s" },
            { kind = "score", title = "Snapshots failed, last hour", filter = "${local.log_metric.snapshots} AND metric.label.result=\"snapshot failed\"", aligner = "ALIGN_DELTA", reducer = "REDUCE_SUM", period = "3600s", thresholds = [{ value = 0.5, color = "RED" }] },
            { kind = "score", title = "Oldest unacked message (s)", filter = "metric.type=\"pubsub.googleapis.com/subscription/oldest_unacked_message_age\" AND ${local.pubsub}${local.one_of.subscriptions}", aligner = "ALIGN_MAX", reducer = "REDUCE_MAX", period = "300s", thresholds = [{ value = 120, color = "YELLOW" }, { value = 600, color = "RED" }] },
            { kind = "score", title = "Messages in dead-letter queues", filter = "metric.type=\"pubsub.googleapis.com/subscription/num_undelivered_messages\" AND ${local.pubsub}${local.one_of.dlq}", aligner = "ALIGN_MAX", reducer = "REDUCE_SUM", period = "300s", thresholds = [{ value = 0.5, color = "RED" }] },
          ]
        },
        {
          height = 16
          widgets = [
            { kind = "xy", title = "Snapshots by result and mode (per 15 min)", y = "snapshots", plot = "STACKED_BAR", sets = [{ filter = local.log_metric.snapshots, aligner = "ALIGN_DELTA", reducer = "REDUCE_SUM", by = ["metric.label.result", "metric.label.mode"], period = "900s" }] },
            {
              kind  = "xy"
              title = "Time to build and store a snapshot"
              y     = "ms"
              sets  = [for name, reducer in local.percentiles : { filter = "${local.log_metric.durations} AND metric.label.service=\"snapshot-worker\" AND metric.label.step=\"snapshot stored\"", aligner = "ALIGN_DELTA", reducer = reducer, legend = name, period = "900s" }]
            },
          ]
        },
        {
          height = 16
          widgets = [
            { kind = "xy", title = "Messages waiting, by subscription", y = "messages", sets = [{ filter = "metric.type=\"pubsub.googleapis.com/subscription/num_undelivered_messages\" AND ${local.pubsub}${local.one_of.subscriptions}", aligner = "ALIGN_MAX", reducer = "REDUCE_SUM", by = ["resource.label.subscription_id"] }] },
            { kind = "xy", title = "Oldest unacked message, by subscription", y = "s", thresholds = [{ value = 600, color = "RED", label = "10 min" }], sets = [{ filter = "metric.type=\"pubsub.googleapis.com/subscription/oldest_unacked_message_age\" AND ${local.pubsub}${local.one_of.subscriptions}", aligner = "ALIGN_MAX", reducer = "REDUCE_MAX", by = ["resource.label.subscription_id"] }] },
          ]
        },
        {
          height = 16
          widgets = [
            { kind = "xy", title = "Push deliveries by subscription and result (per 5 min)", y = "deliveries", plot = "STACKED_BAR", sets = [{ filter = "metric.type=\"pubsub.googleapis.com/subscription/push_request_count\" AND ${local.pubsub}${local.one_of.subscriptions}", aligner = "ALIGN_DELTA", reducer = "REDUCE_SUM", by = ["resource.label.subscription_id", "metric.label.response_class"], period = "300s" }] },
            { kind = "xy", title = "Messages sent to a dead-letter queue (per 5 min)", y = "messages", plot = "STACKED_BAR", sets = [{ filter = "metric.type=\"pubsub.googleapis.com/subscription/dead_letter_message_count\" AND ${local.pubsub}${local.one_of.subscriptions}", aligner = "ALIGN_DELTA", reducer = "REDUCE_SUM", by = ["resource.label.subscription_id"], period = "300s" }] },
          ]
        },
        {
          height = 16
          widgets = [
            { kind = "xy", title = "Canvas render time (get-canvas), p95", y = "ms", sets = [{ filter = "${local.log_metric.durations} AND metric.label.service=\"get-canvas\" AND metric.label.step=\"canvas rendered\"", aligner = "ALIGN_DELTA", reducer = "REDUCE_PERCENTILE_95", period = "300s" }] },
            { kind = "xy", title = "Snapshot bucket size", y = "bytes", sets = [{ filter = "metric.type=\"storage.googleapis.com/storage/total_bytes\" AND resource.type=\"gcs_bucket\" AND resource.label.bucket_name=\"${google_storage_bucket.snapshots.name}\"", aligner = "ALIGN_MEAN", reducer = "REDUCE_SUM", period = "3600s" }] },
          ]
        },
        {
          height = 20
          widgets = [
            { kind = "logs", title = "Snapshot and scheduler problems", filter = "(resource.type=\"cloud_run_revision\" AND resource.labels.service_name=(\"snapshot-worker\" OR \"snapshot-notifier\") AND severity>=WARNING) OR (resource.type=\"cloud_scheduler_job\" AND severity>=ERROR)" },
          ]
        },
      ]
    }

    resources = {
      name = "Pixelwar: Cloud Run resources"
      rows = [
        {
          height = 16
          widgets = [
            { kind = "xy", title = "CPU utilization p95 by function", y = "ratio", thresholds = [{ value = 0.8, color = "YELLOW", label = "80 %" }], sets = [{ filter = "metric.type=\"run.googleapis.com/container/cpu/utilizations\" AND ${local.run}${local.one_of.all_functions}", aligner = "ALIGN_DELTA", reducer = "REDUCE_PERCENTILE_95", by = ["resource.label.service_name"] }] },
            { kind = "xy", title = "Memory utilization p95 by function", y = "ratio", thresholds = [{ value = 0.9, color = "RED", label = "90 %" }], sets = [{ filter = "metric.type=\"run.googleapis.com/container/memory/utilizations\" AND ${local.run}${local.one_of.all_functions}", aligner = "ALIGN_DELTA", reducer = "REDUCE_PERCENTILE_95", by = ["resource.label.service_name"] }] },
          ]
        },
        {
          height = 16
          widgets = [
            { kind = "xy", title = "Billable instance time by function", y = "s/s", plot = "STACKED_AREA", sets = [{ filter = "metric.type=\"run.googleapis.com/container/billable_instance_time\" AND ${local.run}${local.one_of.all_functions}", aligner = "ALIGN_RATE", reducer = "REDUCE_SUM", by = ["resource.label.service_name"], period = "300s" }] },
            { kind = "xy", title = "Concurrent requests per instance, p95", y = "requests", sets = [{ filter = "metric.type=\"run.googleapis.com/container/max_request_concurrencies\" AND ${local.run}${local.one_of.all_functions}", aligner = "ALIGN_DELTA", reducer = "REDUCE_PERCENTILE_95", by = ["resource.label.service_name"] }] },
          ]
        },
        {
          height = 16
          widgets = [
            {
              kind  = "xy"
              title = "Firestore document operations (per 5 min)"
              y     = "documents"
              plot  = "STACKED_BAR"
              sets = [for op in ["read", "write", "delete"] : {
                filter  = "metric.type=\"firestore.googleapis.com/document/${op}_count\""
                aligner = "ALIGN_DELTA"
                reducer = "REDUCE_SUM"
                legend  = "${op}s"
                period  = "300s"
              }]
            },
            { kind = "xy", title = "Log volume by function", y = "bytes/s", plot = "STACKED_AREA", sets = [{ filter = "metric.type=\"logging.googleapis.com/byte_count\" AND ${local.run}${local.one_of.all_functions}", aligner = "ALIGN_RATE", reducer = "REDUCE_SUM", by = ["resource.label.service_name"], period = "300s" }] },
          ]
        },
        {
          height = 16
          widgets = [
            { kind = "xy", title = "Instances by function and state", y = "instances", plot = "STACKED_AREA", sets = [{ filter = "metric.type=\"run.googleapis.com/container/instance_count\" AND ${local.run}${local.one_of.all_functions}", aligner = "ALIGN_MAX", reducer = "REDUCE_SUM", by = ["resource.label.service_name", "metric.label.state"] }] },
            { kind = "xy", title = "Instance startup time p95 by function", y = "ms", plot = "STACKED_BAR", sets = [{ filter = "metric.type=\"run.googleapis.com/container/startup_latencies\" AND ${local.run}${local.one_of.all_functions}", aligner = "ALIGN_DELTA", reducer = "REDUCE_PERCENTILE_95", by = ["resource.label.service_name"], period = "300s" }] },
          ]
        },
      ]
    }
  }
}


module "dashboard" {
  source   = "../../modules/dashboard"
  for_each = local.dashboards

  name          = each.value.name
  rows          = each.value.rows
  logs_resource = local.project_logs

  depends_on = [google_project_service.api]
}
