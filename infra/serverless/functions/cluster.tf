# Monitoring of the project's GKE runner cluster (infra/gke, infra/runners), kept here with the other dashboards
# and alerts: this root owns the alert channel and is the one CI applies. Without a cluster the charts stay empty.
# Runner and pod metrics need Managed Prometheus with kube-state-metrics (gke/cluster.tf) and ARC's metrics
# scraped by a PodMonitoring (runners/metrics.tf).
locals {
  autoscaler_log = "resource.type=\"k8s_cluster\" AND log_id(\"container.googleapis.com/cluster-autoscaler-visibility\")"

  autoscaler_events = {
    scale_ups    = { filter = "jsonPayload.decision.scaleUp:*", description = "Cluster autoscaler decisions to add nodes" }
    scale_downs  = { filter = "jsonPayload.decision.scaleDown:*", description = "Cluster autoscaler decisions to remove nodes" }
    no_scale_ups = { filter = "jsonPayload.noDecisionStatus.noScaleUp:*", description = "Pods left unschedulable because no node could be added (node pool at its maximum)" }
  }

  autoscaler_metric = { for k, m in google_logging_metric.autoscaler : k => "metric.type=\"logging.googleapis.com/user/${m.name}\"" }

  node      = "resource.type=\"k8s_node\""
  runner_ns = "resource.type=\"k8s_container\" AND resource.label.namespace_name=\"arc-runners\""

  cluster_dashboard = {
    name = "Pixelwar: GKE cluster and runners"
    rows = [
      {
        height = 8
        widgets = [
          { kind = "score", title = "Nodes", filter = "metric.type=\"kubernetes.io/node/cpu/allocatable_cores\" AND ${local.node}", aligner = "ALIGN_MEAN", reducer = "REDUCE_COUNT", period = "60s" },
          { kind = "score", title = "Pods running", promql = "sum(kube_pod_status_phase{phase=\"Running\"})" },
          { kind = "score", title = "Runner jobs running", promql = "sum(gha_running_jobs)" },
          { kind = "score", title = "Jobs waiting for a runner", promql = "sum(gha_assigned_jobs) - sum(gha_running_jobs)", thresholds = [{ value = 0.5, color = "YELLOW" }] },
        ]
      },
      {
        height = 16
        widgets = [
          { kind = "xy", title = "Node count (autoscaling)", y = "nodes", sets = [{ filter = "metric.type=\"kubernetes.io/node/cpu/allocatable_cores\" AND ${local.node}", aligner = "ALIGN_MEAN", reducer = "REDUCE_COUNT", by = ["resource.label.cluster_name"] }] },
          { kind = "xy", title = "Autoscaler events (per 5 min)", y = "events", plot = "STACKED_BAR", sets = [for k, f in local.autoscaler_metric : { filter = f, aligner = "ALIGN_DELTA", reducer = "REDUCE_SUM", period = "300s", legend = replace(k, "_", " ") }] },
        ]
      },
      {
        height = 16
        widgets = [
          { kind = "xy", title = "CPU per node (share of allocatable)", y = "ratio", thresholds = [{ value = 0.9, color = "RED", label = "90 %" }], sets = [{ filter = "metric.type=\"kubernetes.io/node/cpu/allocatable_utilization\" AND ${local.node}", aligner = "ALIGN_MEAN", reducer = "REDUCE_MEAN", by = ["resource.label.node_name"] }] },
          { kind = "xy", title = "Memory per node (share of allocatable)", y = "ratio", thresholds = [{ value = 0.9, color = "RED", label = "90 %" }], sets = [{ filter = "metric.type=\"kubernetes.io/node/memory/allocatable_utilization\" AND metric.label.memory_type=\"non-evictable\" AND ${local.node}", aligner = "ALIGN_MEAN", reducer = "REDUCE_SUM", by = ["resource.label.node_name"] }] },
        ]
      },
      {
        height = 16
        widgets = [
          { kind = "xy", title = "Pods by namespace and phase", y = "pods", plot = "STACKED_AREA", sets = [{ promql = "sum by (namespace, phase) (kube_pod_status_phase{phase=~\"Pending|Running\"})" }] },
          {
            kind  = "xy"
            title = "Runner jobs: assigned to the scale set and running"
            y     = "jobs"
            sets = [
              { promql = "sum(gha_assigned_jobs)", legend = "assigned" },
              { promql = "sum(gha_running_jobs)", legend = "running" },
            ]
          },
        ]
      },
      {
        height = 16
        widgets = [
          {
            kind  = "xy"
            title = "Runners: desired, registered, busy and idle"
            y     = "runners"
            sets = [for name in ["desired", "registered", "busy", "idle"] : {
              promql = "sum(gha_${name}_runners)"
              legend = name
            }]
          },
          {
            kind  = "xy"
            title = "Jobs started and completed (per 5 min)"
            y     = "jobs"
            plot  = "STACKED_BAR"
            sets = [for name in ["started", "completed"] : {
              promql = "sum(increase(gha_${name}_jobs_total[5m]))"
              legend = name
            }]
          },
        ]
      },
      {
        height = 16
        widgets = [
          { kind = "xy", title = "Time a job waits for its runner, p95", y = "s", sets = [{ promql = "histogram_quantile(0.95, sum by (le) (rate(gha_job_startup_duration_seconds_bucket[10m])))" }] },
          { kind = "xy", title = "CPU of the runner pods", y = "cores", plot = "STACKED_AREA", sets = [{ filter = "metric.type=\"kubernetes.io/container/cpu/core_usage_time\" AND ${local.runner_ns}", aligner = "ALIGN_RATE", reducer = "REDUCE_SUM", by = ["resource.label.pod_name"] }] },
        ]
      },
      {
        height = 20
        widgets = [
          { kind = "logs", title = "Cluster autoscaler decisions", filter = local.autoscaler_log },
          { kind = "logs", title = "Warnings and errors of ARC and the runners", filter = "resource.type=\"k8s_container\" AND resource.labels.namespace_name=(\"arc-systems\" OR \"arc-runners\") AND severity>=WARNING" },
        ]
      },
    ]
  }

  cluster_threshold_alerts = {
    node_cpu = {
      name     = "Pixelwar GKE: node CPU above 90 %"
      kind     = "resource"
      severity = "WARNING"
      filter   = "metric.type=\"kubernetes.io/node/cpu/allocatable_utilization\" AND ${local.node}"
      aligner  = "ALIGN_MEAN"
      reducer  = "REDUCE_MAX"
      by       = ["resource.label.node_name"]
      period   = "300s"
      above    = 0.9
      duration = "900s"
      doc      = <<-EOT
        A runner node has used over 90 % of its allocatable CPU for 15 minutes: jobs slow down, and new runner pods may not fit.

        Dashboard **Pixelwar: GKE cluster and runners**. If the node pool is at its maximum, raise `node_autoscaling.max` in `infra/gke/<env>.tfvars`.
      EOT
    }
    node_memory = {
      name     = "Pixelwar GKE: node memory above 90 %"
      kind     = "resource"
      severity = "WARNING"
      filter   = "metric.type=\"kubernetes.io/node/memory/allocatable_utilization\" AND metric.label.memory_type=\"non-evictable\" AND ${local.node}"
      aligner  = "ALIGN_MEAN"
      reducer  = "REDUCE_SUM"
      by       = ["resource.label.node_name"]
      period   = "300s"
      above    = 0.9
      duration = "600s"
      doc      = <<-EOT
        A runner node has used over 90 % of its allocatable memory for 10 minutes: the kubelet will evict pods, failing their jobs.

        Dashboard **Pixelwar: GKE cluster and runners** (memory per node, pods by namespace).
      EOT
    }
    no_scale_up = {
      name     = "Pixelwar GKE: pods waiting, node pool at its maximum"
      kind     = "resource"
      severity = "WARNING"
      filter   = "metric.type=\"logging.googleapis.com/user/${google_logging_metric.autoscaler["no_scale_ups"].name}\" AND resource.type=\"k8s_cluster\""
      aligner  = "ALIGN_DELTA"
      reducer  = "REDUCE_SUM"
      by       = []
      period   = "600s"
      above    = 0
      duration = "60s"
      doc      = <<-EOT
        The cluster autoscaler could not add a node for pending pods (usually: the pool is at `node_autoscaling.max`, or a quota is reached).

        Logs panel **Cluster autoscaler decisions** on the **Pixelwar: GKE cluster and runners** dashboard gives the reason.
      EOT
    }
  }

  promql_alerts = {
    jobs_waiting = {
      name     = "Pixelwar GKE: runner jobs waiting over 15 minutes"
      kind     = "application"
      query    = "sum(gha_assigned_jobs) - sum(gha_running_jobs) > 0"
      duration = "900s"
      doc      = <<-EOT
        GitHub assigned jobs to the scale set but no runner has picked them up for 15 minutes: CI is stuck.

        Check the runner pods (`kubectl -n arc-runners get pods`), the listener (`kubectl -n arc-systems logs -l app.kubernetes.io/component=runner-scale-set-listener`) and the node count on **Pixelwar: GKE cluster and runners**.
      EOT
    }
    pods_pending = {
      name     = "Pixelwar GKE: pods pending over 15 minutes"
      kind     = "resource"
      query    = "sum(kube_pod_status_phase{phase=\"Pending\"}) > 0"
      duration = "900s"
      doc      = <<-EOT
        Pods have been Pending for 15 minutes: the cluster cannot place them (CPU or memory pressure, node pool at its maximum, image pull).

        `kubectl get pods -A --field-selector=status.phase=Pending`, then `kubectl describe pod` for its events.
      EOT
    }
  }
}

resource "google_logging_metric" "autoscaler" {
  for_each    = local.autoscaler_events
  name        = "pixelwar/cluster_${each.key}"
  description = each.value.description
  filter      = "${local.autoscaler_log} AND ${each.value.filter}"

  metric_descriptor {
    metric_kind = "DELTA"
    value_type  = "INT64"
    unit        = "1"
  }
}

module "cluster_dashboard" {
  source = "../../modules/dashboard"

  name          = local.cluster_dashboard.name
  rows          = local.cluster_dashboard.rows
  logs_resource = local.project_logs

  depends_on = [google_project_service.api]
}

resource "google_monitoring_alert_policy" "promql" {
  for_each              = { for k, v in local.promql_alerts : k => v if var.runner_metrics || !startswith(v.query, "sum(gha_") }
  display_name          = each.value.name
  combiner              = "OR"
  severity              = "WARNING"
  notification_channels = [google_monitoring_notification_channel.discord.id]
  user_labels           = { app = "pixelwar", kind = each.value.kind }

  conditions {
    display_name = each.value.name

    condition_prometheus_query_language {
      query               = each.value.query
      duration            = each.value.duration
      evaluation_interval = "60s"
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
