locals {
  metrics_port = 8080
}

# Preserve deployed ARC metric collection. GKE managed collection supplies the
# PodMonitoring CRDs, so it must be enabled before this chart is installed.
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

  values = [yamlencode({ port = local.metrics_port, interval = var.arc_metrics_interval })]

  depends_on = [helm_release.arc_runner_scale_set]
}
