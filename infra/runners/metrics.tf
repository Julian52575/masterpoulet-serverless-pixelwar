locals {
  metrics_port = 8080
}

# PodMonitorings let GKE Managed Prometheus (enabled in gke/cluster.tf) scrape ARC's metrics. Their CRD only
# exists once managed collection is on, so apply infra/gke first. Dashboard and alerts: serverless/functions/cluster.tf.
resource "helm_release" "arc_metrics" {
  name             = "arc-metrics"
  namespace        = helm_release.arc_controller.namespace
  create_namespace = false
  chart            = "${path.module}/charts/arc-metrics"

  atomic      = true
  wait        = true
  timeout     = 120
  max_history = 3
  lint        = true

  values = [yamlencode({ port = local.metrics_port, interval = "30s" })]

  depends_on = [helm_release.arc_runner_scale_set]
}
