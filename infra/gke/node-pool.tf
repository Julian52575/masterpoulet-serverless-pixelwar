locals {
  # Let managed components use the retained worker while Small is unqualified.
  # Their existing toleration matches this taint; their pod specs stay untouched.
  worker_pool_taints = (
    var.system_machine_type == "e2-small" &&
    !var.e2_small_capacity_verified && var.node_autoscaling.min >= 1
    ? [{ key = "components.gke.io/gke-managed-components", value = "true", effect = "NO_SCHEDULE" }]
    : var.worker_node_taints
  )
}

resource "google_container_node_pool" "runners" {
  version            = var.node_version
  project            = var.project_id
  name               = var.node_pool_name
  location           = var.zone
  node_locations     = [var.zone]
  cluster            = google_container_cluster.gke.name
  initial_node_count = var.node_autoscaling.min
  max_pods_per_node  = 32

  autoscaling {
    total_min_node_count = var.node_autoscaling.min
    total_max_node_count = var.node_autoscaling.max
  }

  management {
    auto_repair  = true
    auto_upgrade = true
  }

  # Demo budget: replace one node at a time without extra upgrade nodes.
  upgrade_settings {
    max_surge       = 0
    max_unavailable = 1
  }

  network_config {
    enable_private_nodes = true
  }

  node_config {
    machine_type    = var.machine_type
    disk_size_gb    = var.disk_size_gb
    disk_type       = var.disk_type
    image_type      = "COS_CONTAINERD"
    service_account = google_service_account.nodes.email
    oauth_scopes    = ["https://www.googleapis.com/auth/cloud-platform"]
    labels          = var.worker_node_labels

    dynamic "taint" {
      for_each = local.worker_pool_taints
      content {
        key    = taint.value.key
        value  = taint.value.value
        effect = taint.value.effect
      }
    }

    shielded_instance_config {
      enable_secure_boot          = true
      enable_integrity_monitoring = true
    }

    workload_metadata_config {
      mode = "GKE_METADATA"
    }
  }

  lifecycle {
    ignore_changes = [initial_node_count]

    precondition {
      condition = (
        var.system_machine_type != "e2-small" ||
        var.node_autoscaling.min >= 1 ||
        var.e2_small_capacity_verified
      )
      error_message = "e2-small is not qualified for scale-to-zero. Keep workers at min=1 during the capacity probe, or use the e2-medium fallback. Real allocatable capacity, peaks and rollouts must pass before e2_small_capacity_verified can be true; the current audited DNS rollout does not fit."
    }
  }
}

resource "google_container_node_pool" "system" {
  version           = var.node_version
  project           = var.project_id
  name              = var.system_node_pool_name
  location          = var.zone
  node_locations    = [var.zone]
  cluster           = google_container_cluster.gke.name
  node_count        = var.system_node_count
  max_pods_per_node = 32

  management {
    auto_repair  = true
    auto_upgrade = true
  }

  # A single permanent node is economical, but upgrades interrupt ARC briefly.
  upgrade_settings {
    max_surge       = 0
    max_unavailable = 1
  }

  network_config {
    enable_private_nodes = true
  }

  node_config {
    machine_type    = var.system_machine_type
    disk_size_gb    = var.system_disk_size_gb
    disk_type       = var.disk_type
    image_type      = "COS_CONTAINERD"
    service_account = google_service_account.nodes.email
    oauth_scopes    = ["https://www.googleapis.com/auth/cloud-platform"]
    labels          = var.system_node_labels

    shielded_instance_config {
      enable_secure_boot          = true
      enable_integrity_monitoring = true
    }

    workload_metadata_config {
      mode = "GKE_METADATA"
    }
  }

  lifecycle {
    precondition {
      condition     = var.system_node_pool_name != var.node_pool_name
      error_message = "System and worker pools must have distinct names."
    }
  }
}
