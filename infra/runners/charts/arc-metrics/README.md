# arc-metrics chart

Two `PodMonitoring` resources (GKE Managed Prometheus) scraping the metrics the ARC controller and its scale set listeners expose on port 8080 (`metrics` values in `../../controller.tf`). Installed by `../../metrics.tf` in the controller's namespace.

The approved default is 60s, retaining both targets and every metric. Terraform's
arc_metrics_interval can restore the former 30s resolution. This halves ARC's
sample volume at constant cardinality; it does not reserve less collector RAM.
