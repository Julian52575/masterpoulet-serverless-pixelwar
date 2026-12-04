# GKE supports tuning this ConfigMap; do not replace its Deployment or Service.
data "kubernetes_config_map_v1" "dns_autoscaler" {
  count = var.manage_legacy_dns ? 1 : 0
  metadata {
    name      = "kube-dns-autoscaler"
    namespace = "kube-system"
  }
}

# Google documents scaling these Deployments; own replicas only, not their pod specs.
# Keep both resources during rollback: restore replicas before changing node DNS.
resource "kubectl_manifest" "legacy_dns_scale" {
  for_each   = toset(var.manage_legacy_dns ? ["kube-dns"] : [])
  depends_on = [kubectl_manifest.legacy_dns_autoscaler_scale]
  manifest = {
    apiVersion = "apps/v1"
    kind       = "Deployment"
    metadata   = { name = each.key, namespace = "kube-system" }
    spec       = { replicas = var.retire_kube_dns ? 0 : 1 }
  }
  field_manager = {
    name            = "terraform-dns-scaling"
    force_conflicts = true
  }
  # GKE owns the Deployment: destroying this stack must leave it untouched.
  delete = { skip = true }
  lifecycle {
    precondition {
      condition     = !var.retire_kube_dns || var.cloud_dns_nodes_verified
      error_message = "Keep kube-dns until Cloud DNS is proven on every node and a newly started worker. Updating the cluster alone does not migrate existing nodes."
    }
  }
}

# Stop the autoscaler before scaling DNS, so it cannot restore a DNS replica.
resource "kubectl_manifest" "legacy_dns_autoscaler_scale" {
  count = var.manage_legacy_dns ? 1 : 0
  manifest = {
    apiVersion = "apps/v1"
    kind       = "Deployment"
    metadata   = { name = "kube-dns-autoscaler", namespace = "kube-system" }
    spec       = { replicas = var.retire_kube_dns ? 0 : 1 }
  }
  field_manager = {
    name            = "terraform-dns-scaling"
    force_conflicts = true
  }
  wait = {
    rollout = true
  }
  delete = { skip = true }
  lifecycle {
    precondition {
      condition     = !var.retire_kube_dns || var.cloud_dns_nodes_verified
      error_message = "Verify Cloud DNS on all nodes before stopping the legacy DNS autoscaler."
    }
  }
}

removed {
  from = kubernetes_config_map_v1_data.dns_autoscaler
  lifecycle {
    # Transfer tracking without deleting the protected ConfigMap key.
    destroy = false
  }
}

resource "kubectl_manifest" "dns_autoscaler_policy" {
  count = var.manage_legacy_dns ? 1 : 0
  # Only take ownership of linear, previously written by the GKE autoscaler.
  field_manager = { name = "terraform-node-pools", force_conflicts = true }
  delete        = { skip = true }
  manifest = {
    apiVersion = "v1"
    kind       = "ConfigMap"
    metadata = {
      name      = data.kubernetes_config_map_v1.dns_autoscaler[0].metadata[0].name
      namespace = data.kubernetes_config_map_v1.dns_autoscaler[0].metadata[0].namespace
    }
    data = {
      linear = var.dns_autoscaler_linear_override != null ? var.dns_autoscaler_linear_override : jsonencode(merge(
        jsondecode(data.kubernetes_config_map_v1.dns_autoscaler[0].data["linear"]),
        {
          min                       = 1
          max                       = 1
          preventSinglePointFailure = false
        }
      ))
    }
  }
}


moved {
  from = kubectl_manifest.legacy_dns_autoscaler_scale
  to   = kubectl_manifest.legacy_dns_autoscaler_scale[0]
}

moved {
  from = kubectl_manifest.dns_autoscaler_policy
  to   = kubectl_manifest.dns_autoscaler_policy[0]
}