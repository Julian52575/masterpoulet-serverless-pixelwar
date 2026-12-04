locals {
  attribute_condition = join(" && ", compact([
    "assertion.repository == \"${var.github_repository}\"",
    var.github_environment == null ? "" : "assertion.environment == \"${var.github_environment}\"",
  ]))

  apis = [
    "iam", "iamcredentials", "sts", "cloudresourcemanager", "serviceusage", "storage", "billingbudgets",
  ]

  # What the other stacks create: network, GKE, functions, gateway, Firestore, IAM.
  deployer_roles = [
    "roles/compute.networkAdmin",
    "roles/container.admin",
    "roles/cloudfunctions.admin",
    "roles/run.admin",
    "roles/cloudbuild.builds.editor",
    "roles/artifactregistry.admin",
    "roles/eventarc.admin",
    "roles/pubsub.admin",
    "roles/datastore.owner",
    "roles/firebase.admin",
    "roles/firebaserules.admin",
    "roles/secretmanager.admin",
    "roles/cloudscheduler.admin",
    "roles/apigateway.admin",
    "roles/servicemanagement.admin",
    "roles/storage.admin",
    "roles/serviceusage.serviceUsageAdmin",
    "roles/iam.serviceAccountAdmin",
    "roles/iam.serviceAccountUser",
    "roles/resourcemanager.projectIamAdmin",
    "roles/logging.configWriter",                 # trace record bucket, sink, exclusion and metric (serverless/functions/logging.tf)
    "roles/monitoring.dashboardEditor",           # dashboards (serverless/functions/dashboards.tf, gke/monitoring.tf)
    "roles/monitoring.alertPolicyEditor",         # alert policies (serverless/functions/alerts.tf, gke/monitoring.tf)
    "roles/monitoring.notificationChannelEditor", # the Discord alert channel (serverless/functions/alerts.tf)
  ]
}

resource "google_project_service" "api" {
  for_each           = toset(local.apis)
  service            = "${each.key}.googleapis.com"
  disable_on_destroy = false
}

resource "google_storage_bucket" "state" {
  name                        = var.state_bucket_name
  location                    = var.region
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"
  force_destroy               = var.state_bucket_force_destroy

  versioning {
    enabled = true
  }

  # An adopted bucket may carry hand-set hardening (lifecycle, encryption rules) this stack does not model.
  lifecycle {
    ignore_changes = [lifecycle_rule, encryption]
  }

  depends_on = [google_project_service.api]
}

resource "google_service_account" "deployer" {
  account_id   = var.deployer_account_id
  display_name = "Terraform deployer (GitHub Actions)"

  depends_on = [google_project_service.api]
}

# Shared saved queries (serverless/functions/logging.tf): among the predefined logging roles, only logging.admin can share them.
resource "google_project_iam_custom_role" "saved_queries" {
  role_id     = "pixelwarSavedQueryWriter"
  title       = "Pixelwar shared saved query writer"
  description = "Create, update and delete shared Cloud Logging saved queries"
  permissions = [
    "logging.queries.share",
    "logging.queries.getShared",
    "logging.queries.listShared",
    "logging.queries.updateShared",
    "logging.queries.deleteShared",
    "logging.queries.usePrivate",
  ]
}

resource "google_project_iam_member" "deployer_saved_queries" {
  project = var.project_id
  role    = google_project_iam_custom_role.saved_queries.id
  member  = google_service_account.deployer.member
}

resource "google_project_iam_member" "deployer" {
  for_each = toset(local.deployer_roles)
  project  = var.project_id
  role     = each.key
  member   = google_service_account.deployer.member
}

resource "google_iam_workload_identity_pool" "github" {
  workload_identity_pool_id = var.pool_id
  display_name              = "GitHub Actions"

  depends_on = [google_project_service.api]
}

resource "google_iam_workload_identity_pool_provider" "github" {
  workload_identity_pool_id          = google_iam_workload_identity_pool.github.workload_identity_pool_id
  workload_identity_pool_provider_id = var.provider_id
  display_name                       = "GitHub OIDC"

  attribute_mapping = {
    "google.subject"       = "assertion.sub"
    "attribute.repository" = "assertion.repository"
    "attribute.ref"        = "assertion.ref"
    "attribute.actor"      = "assertion.actor"
  }

  # Without a condition any GitHub repository could use the provider.
  attribute_condition = local.attribute_condition

  oidc {
    issuer_uri = "https://token.actions.githubusercontent.com"
  }
}

resource "google_service_account_iam_member" "github_impersonation" {
  service_account_id = google_service_account.deployer.name
  role               = "roles/iam.workloadIdentityUser"
  member             = "principalSet://iam.googleapis.com/${google_iam_workload_identity_pool.github.name}/attribute.repository/${var.github_repository}"
}
