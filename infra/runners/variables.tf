variable "project_id" {
  description = "GCP project of the existing GKE cluster; also selects its kubeconfig context."
  type        = string

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{4,28}[a-z0-9]$", var.project_id))
    error_message = "Use a valid GCP project ID."
  }
}

variable "zone" {
  description = "Zone of the existing zonal GKE cluster."
  type        = string
}

variable "cluster_name" {
  description = "Existing GKE cluster name; this stack cannot create or modify it."
  type        = string
}

variable "node_pool_name" {
  description = "Existing worker pool, exclusively for ephemeral runner pods."
  type        = string
  default     = "github-runners"
}

variable "runner_scale_set_name" {
  description = "Existing Helm release and GitHub runner label; preserve each environment's deployed name."
  type        = string
  default     = "masterpoulet-gke-runners"
}

variable "system_node_selector" {
  description = "Controller and listener must remain available with zero workers."
  type        = map(string)
  default     = { workload = "system" }
}

variable "worker_node_selector" {
  description = "Must match GKE worker_node_labels."
  type        = map(string)
  default     = { workload = "worker" }
}

variable "worker_tolerations" {
  description = "Allow isolated workers and the managed-component capacity safeguard; controller/listener stay selected onto system."
  type        = list(object({ key = string, operator = string, value = string, effect = string }))
  default = [
    { key = "workload", operator = "Equal", value = "worker", effect = "NoSchedule" },
    { key = "components.gke.io/gke-managed-components", operator = "Exists", value = "", effect = "NoSchedule" }
  ]
}

variable "kubeconfig_path" {
  description = "Local kubeconfig with the explicit GKE context and exec authentication; never commit its contents."
  type        = string
  default     = "~/.kube/config"
}

variable "controller_chart_version" {
  description = "Exact stable version of the official GitHub controller chart, verified before upgrading."
  type        = string
  default     = "0.15.0"

  validation {
    condition     = can(regex("^[0-9]+\\.[0-9]+\\.[0-9]+$", var.controller_chart_version))
    error_message = "Pin a verified stable chart version, such as 0.15.0; do not use latest or a version range."
  }
}

variable "controller_resources" {
  description = "25m exceeds the seven-day sampled CPU peak across controller incarnations (9.56m); retain 64Mi and burst limits. Validate under two concurrent jobs."
  type = object({
    requests = object({ cpu = string, memory = string })
    limits   = object({ cpu = string, memory = string })
  })
  default = {
    requests = { cpu = "25m", memory = "64Mi" }
    limits   = { cpu = "500m", memory = "256Mi" }
  }
}

variable "listener_resources" {
  description = "Seven-day sampled peaks: 3.45m CPU and 19.70Mi memory. Reserve 10m/32Mi, retain 500m/256Mi burst limits, and verify under two jobs."
  type = object({
    requests = object({ cpu = string, memory = string })
    limits   = object({ cpu = string, memory = string })
  })
  default = {
    requests = { cpu = "10m", memory = "32Mi" }
    limits   = { cpu = "500m", memory = "256Mi" }
  }
}

variable "arc_metrics_interval" {
  description = "Approved 60s ARC collection retains all metrics and targets at half the former sample volume; 30s restores the previous resolution."
  type        = string
  default     = "60s"

  validation {
    condition     = contains(["30s", "60s"], var.arc_metrics_interval)
    error_message = "Use the approved 60s interval or the previous 30s interval."
  }
}

variable "dns_autoscaler_linear_override" {
  description = "Rollback only: exact previously captured linear JSON. Null keeps the single-system-node DNS policy."
  type        = string
  default     = null

  validation {
    condition     = var.dns_autoscaler_linear_override == null || can(jsondecode(var.dns_autoscaler_linear_override).preventSinglePointFailure)
    error_message = "Supply the captured linear JSON object, including preventSinglePointFailure, or leave null."
  }
}

variable "retire_kube_dns" {
  description = "Scale only the two legacy DNS Deployments to zero AFTER every node and pod uses Cloud DNS; keep false during migration."
  type        = bool
  default     = false
}

variable "cloud_dns_nodes_verified" {
  description = "Operator confirmation of DNS resolution on every migrated node, including a newly started worker. Does not certify e2-small capacity."
  type        = bool
  default     = false
}


variable "manage_legacy_dns" {
  type    = bool
  default = true
}
