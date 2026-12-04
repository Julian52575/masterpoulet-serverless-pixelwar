# Restore dd4b920 ARC sizing and scrape resolution without reverting resources.
arc_metrics_interval = "30s"
listener_resources = {
  requests = { cpu = "25m", memory = "64Mi" }
  limits   = { cpu = "500m", memory = "256Mi" }
}
