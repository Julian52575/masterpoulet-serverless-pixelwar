# GKE supports tuning this ConfigMap; do not replace its Deployment or Service.
data "kubernetes_config_map_v1" "dns_autoscaler" {
  metadata {
    name      = "kube-dns-autoscaler"
    namespace = "kube-system"
  }
}

# Google documents scaling these Deployments; own replicas only, not their pod specs.
# Keep both resources during rollback: restore replicas before changing node DNS.
resource "kubernetes_manifest" "legacy_dns_scale" {
  for_each   = toset(["kube-dns"])
  depends_on = [kubernetes_manifest.legacy_dns_autoscaler_scale]
  manifest = {
    apiVersion = "apps/v1"
    kind       = "Deployment"
    metadata   = { name = each.key, namespace = "kube-system" }
    spec       = { replicas = var.retire_kube_dns ? 0 : 1 }
  }
  field_manager {
    name            = "terraform-dns-scaling"
    force_conflicts = true
  }
  lifecycle {
    prevent_destroy = true
    precondition {
      condition     = !var.retire_kube_dns || var.cloud_dns_nodes_verified
      error_message = "Keep kube-dns until Cloud DNS is proven on every node and a newly started worker. Updating the cluster alone does not migrate existing nodes."
    }
  }
}

# Stop the autoscaler before scaling DNS, so it cannot restore a DNS replica.
resource "kubernetes_manifest" "legacy_dns_autoscaler_scale" {
  manifest = {
    apiVersion = "apps/v1"
    kind       = "Deployment"
    metadata   = { name = "kube-dns-autoscaler", namespace = "kube-system" }
    spec       = { replicas = var.retire_kube_dns ? 0 : 1 }
  }
  field_manager {
    name            = "terraform-dns-scaling"
    force_conflicts = true
  }
  wait {
    rollout = true
  }
  lifecycle {
    prevent_destroy = true
    precondition {
      condition     = !var.retire_kube_dns || var.cloud_dns_nodes_verified
      error_message = "Verify Cloud DNS on all nodes before stopping the legacy DNS autoscaler."
    }
  }
}

resource "kubernetes_config_map_v1_data" "dns_autoscaler" {
  metadata {
    name      = data.kubernetes_config_map_v1.dns_autoscaler.metadata[0].name
    namespace = data.kubernetes_config_map_v1.dns_autoscaler.metadata[0].namespace
  }

  # Only take ownership of linear, previously written by the GKE autoscaler.
  field_manager = "terraform-node-pools"
  force         = true
  data = {
    linear = var.dns_autoscaler_linear_override != null ? var.dns_autoscaler_linear_override : jsonencode(merge(
      jsondecode(data.kubernetes_config_map_v1.dns_autoscaler.data["linear"]),
      {
        min                       = 1
        max                       = 1
        preventSinglePointFailure = false
      }
    ))
  }

  lifecycle {
    # Removing owned data can reset DNS scaling; rollback must restore it first.
    prevent_destroy = true
  }
}
