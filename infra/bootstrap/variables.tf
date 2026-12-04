variable "project_id" {
  description = "Target GCP project."
  type        = string

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{4,28}[a-z0-9]$", var.project_id))
    error_message = "Use a valid GCP project ID."
  }
}

variable "region" {
  description = "Location of the state bucket."
  type        = string
  default     = "europe-west1"
}

variable "github_repository" {
  description = "GitHub repository allowed to impersonate the deployer, as owner/name."
  type        = string

  validation {
    condition     = can(regex("^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$", var.github_repository))
    error_message = "Use owner/name, for example my-org/my-repo."
  }
}

variable "github_environment" {
  description = "Also require this GitHub environment (for example prod) in the OIDC token. null accepts any workflow of the repository."
  type        = string
  default     = null
}

variable "state_bucket_name" {
  description = "Globally unique bucket holding the Terraform state of every other stack."
  type        = string
}

variable "state_bucket_force_destroy" {
  description = "Delete the state bucket with its contents on destroy. Set true (and apply) only when the whole project is disposable."
  type        = bool
  default     = false
}

variable "pool_id" {
  description = "Workload Identity Pool id. Deleted ids stay reserved for 30 days."
  type        = string
  default     = "github"
}

variable "provider_id" {
  description = "Workload Identity Pool provider id. Deleted ids stay reserved for 30 days."
  type        = string
  default     = "github-oidc"
}

variable "deployer_account_id" {
  description = "Account id of the service account GitHub Actions impersonates."
  type        = string
  default     = "terraform-deployer"
}

variable "budget_amount" {
  description = "Monthly budget of the project, in the billing account's currency, before credits. null creates no budget."
  type        = number
  default     = null

  validation {
    condition     = var.budget_amount == null || try(var.budget_amount > 0 && floor(var.budget_amount) == var.budget_amount, false)
    error_message = "Use a whole amount above 0, or null."
  }
}

variable "budget_thresholds" {
  description = "Fractions of budget_amount, of actual spend, that send an alert. A forecast reaching the full amount always does."
  type        = list(number)
  default     = [0.5, 0.9, 1.0]
}
