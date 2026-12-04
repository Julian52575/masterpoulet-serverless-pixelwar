terraform {
  required_version = ">= 1.7.0, < 2.0.0"

  required_providers {
    helm = {
      source  = "hashicorp/helm"
      version = "~> 3.0"
    }
    kubernetes = {
      source  = "hashicorp/kubernetes"
      version = "~> 3.0"
    }
    kubectl = {
      source  = "hashicorp-oss/kubectl"
      version = "0.1.14"
    }
  }
}

provider "kubernetes" {
  config_path    = pathexpand(var.kubeconfig_path)
  config_context = local.kube_context
}

provider "kubectl" {
  config_path    = pathexpand(var.kubeconfig_path)
  config_context = local.kube_context
}

locals {
  kube_context = "gke_${var.project_id}_${var.zone}_${var.cluster_name}"
}

# The kubeconfig exec plugin obtains short-lived credentials outside Terraform.
provider "helm" {
  kubernetes = {
    config_path    = pathexpand(var.kubeconfig_path)
    config_context = local.kube_context
  }
}
