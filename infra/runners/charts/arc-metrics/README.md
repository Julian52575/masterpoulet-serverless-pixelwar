# arc-metrics chart

Two `PodMonitoring` resources (GKE Managed Prometheus) scraping the metrics the ARC controller and its scale set listeners expose on port 8080 (`metrics` values in `../../controller.tf`). Installed by `../../metrics.tf` in the controller's namespace.
