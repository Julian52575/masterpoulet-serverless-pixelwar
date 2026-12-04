mock_provider "helm" {}
mock_provider "kubectl" {}
mock_provider "kubernetes" {
  mock_data "kubernetes_config_map_v1" {
    defaults = {
      data = {
        linear = "{\"coresPerReplica\":256,\"nodesPerReplica\":16,\"includeUnschedulableNodes\":true,\"preventSinglePointFailure\":true}"
      }
    }
  }
}

run "dns_retirement_requires_node_verification" {
  command = plan
  variables {
    retire_kube_dns          = true
    cloud_dns_nodes_verified = false
  }
  expect_failures = [kubectl_manifest.legacy_dns_autoscaler_scale]
}

run "verified_dns_retirement_only_scales_replicas" {
  command = plan
  variables {
    retire_kube_dns          = true
    cloud_dns_nodes_verified = true
  }
  assert {
    condition     = alltrue([for deployment in kubectl_manifest.legacy_dns_scale : deployment.manifest.spec.replicas == 0 && length(keys(deployment.manifest.spec)) == 1 && deployment.delete.skip])
    error_message = "Retire legacy DNS only through replica scaling, without modifying managed pod resources."
  }
  assert {
    condition     = kubectl_manifest.legacy_dns_autoscaler_scale[0].manifest.spec.replicas == 0 && length(keys(kubectl_manifest.legacy_dns_autoscaler_scale[0].manifest.spec)) == 1 && kubectl_manifest.legacy_dns_autoscaler_scale[0].delete.skip
    error_message = "The DNS autoscaler must also retain its managed pod spec and survive Terraform destroy."
  }
}

run "restore_recorded_dns_policy" {
  command = plan

  variables {
    dns_autoscaler_linear_override = "{\"coresPerReplica\":256,\"nodesPerReplica\":16,\"includeUnschedulableNodes\":true,\"preventSinglePointFailure\":true}"
  }

  assert {
    condition     = kubectl_manifest.dns_autoscaler_policy[0].manifest.data["linear"] == var.dns_autoscaler_linear_override && kubectl_manifest.dns_autoscaler_policy[0].delete.skip
    error_message = "Rollback must restore the captured DNS policy exactly without destroying the ConfigMap data resource."
  }
}

run "zero_worker_control_path" {
  command = plan

  assert {
    condition = (
      jsondecode(kubectl_manifest.dns_autoscaler_policy[0].manifest.data["linear"]).min == 1 &&
      jsondecode(kubectl_manifest.dns_autoscaler_policy[0].manifest.data["linear"]).max == 1 &&
      !jsondecode(kubectl_manifest.dns_autoscaler_policy[0].manifest.data["linear"]).preventSinglePointFailure &&
      jsondecode(kubectl_manifest.dns_autoscaler_policy[0].manifest.data["linear"]).includeUnschedulableNodes
    )
    error_message = "Workers must not add redundant DNS replicas on the single system node; preserve the other autoscaler settings."
  }

  assert {
    condition = (
      yamldecode(helm_release.arc_controller.values[0]).nodeSelector.workload == "system" &&
      yamldecode(helm_release.arc_runner_scale_set.values[0]).listenerTemplate.spec.nodeSelector.workload == "system"
    )
    error_message = "Controller and listener must be schedulable independently of workers."
  }

  assert {
    condition = (
      yamldecode(helm_release.arc_runner_scale_set.values[0]).template.spec.nodeSelector.workload == "worker" &&
      yamldecode(helm_release.arc_runner_scale_set.values[0]).template.spec.nodeSelector["cloud.google.com/gke-nodepool"] == "github-runners" &&
      yamldecode(helm_release.arc_runner_scale_set.values[0]).template.spec.tolerations[0].effect == "NoSchedule" &&
      anytrue([for t in yamldecode(helm_release.arc_runner_scale_set.values[0]).template.spec.tolerations : t.key == "components.gke.io/gke-managed-components" && t.operator == "Exists" && t.effect == "NoSchedule"]) &&
      yamldecode(helm_release.arc_runner_scale_set.values[0]).minRunners == 0 &&
      yamldecode(helm_release.arc_runner_scale_set.values[0]).maxRunners == 3
    )
    error_message = "Only ephemeral runners tolerate workers, with zero idle runners and at most three active runners."
  }

  assert {
    condition = (
      yamldecode(helm_release.arc_controller.values[0]).resources.requests.memory == "64Mi" &&
      yamldecode(helm_release.arc_controller.values[0]).resources.requests.cpu == "25m" &&
      yamldecode(helm_release.arc_controller.values[0]).resources.limits.memory == "256Mi" &&
      yamldecode(helm_release.arc_runner_scale_set.values[0]).listenerTemplate.spec.containers[0].resources.requests.memory == "32Mi" &&
      yamldecode(helm_release.arc_runner_scale_set.values[0]).listenerTemplate.spec.containers[0].resources.requests.cpu == "10m" &&
      yamldecode(helm_release.arc_runner_scale_set.values[0]).listenerTemplate.spec.containers[0].resources.limits.memory == "256Mi"
    )
    error_message = "ARC requests must fit the audited budget while retaining the existing burst limits."
  }

  assert {
    condition = (
      yamldecode(helm_release.arc_controller.values[0]).metrics.controllerManagerAddr == ":8080" &&
      yamldecode(helm_release.arc_controller.values[0]).metrics.listenerAddr == ":8080" &&
      helm_release.arc_metrics.name == "arc-metrics" &&
      helm_release.arc_metrics.namespace == "arc-systems" &&
      yamldecode(helm_release.arc_metrics.values[0]).interval == "60s" &&
      yamldecode(helm_release.arc_runner_scale_set.values[0]).template.spec.containers[0].resources.requests["ephemeral-storage"] == "2Gi" &&
      yamldecode(helm_release.arc_runner_scale_set.values[0]).template.spec.containers[0].resources.limits["ephemeral-storage"] == "6Gi"
    )
    error_message = "Preserve deployed ARC metrics and the frontend build's disk-eviction fix."
  }

  assert {
    condition = (
      helm_release.arc_runner_scale_set.name == var.runner_scale_set_name &&
      yamldecode(helm_release.arc_runner_scale_set.values[0]).runnerScaleSetName == var.runner_scale_set_name &&
      yamldecode(helm_release.arc_runner_scale_set.values[0]).githubConfigSecret == "arc-rw"
    )
    error_message = "Preserve existing runner routing and authentication."
  }
}

run "restore_previous_scrape_resolution" {
  command = plan

  variables {
    arc_metrics_interval = "30s"
  }

  assert {
    condition     = yamldecode(helm_release.arc_metrics.values[0]).interval == "30s" && helm_release.arc_metrics.name == "arc-metrics"
    error_message = "Restore the original resolution without renaming or removing the metrics release."
  }
}


run "native_cloud_dns" {
  command = plan

  variables {
    manage_legacy_dns        = false
    retire_kube_dns          = false
    cloud_dns_nodes_verified = false
  }

  assert {
    condition = (
      length(kubectl_manifest.legacy_dns_scale) == 0 &&
      length(kubectl_manifest.legacy_dns_autoscaler_scale) == 0 &&
      length(kubectl_manifest.dns_autoscaler_policy) == 0
    )
    error_message = "Native Cloud DNS clusters must not require legacy DNS resources."
  }
}