resource "google_firestore_database" "default" {
  name        = "(default)"
  location_id = var.firestore_location
  type        = "FIRESTORE_NATIVE"

  depends_on = [google_project_service.api]
}

resource "google_firestore_field" "ttl" {
  for_each   = toset(["ratelimit", "processed"])
  collection = each.key
  field      = "expires_at"

  ttl_config {}

  depends_on = [google_firestore_database.default]
}

# The frontend's live strip listeners filter on tile == and a range on x.
resource "google_firestore_index" "pixels_tile_x" {
  collection = "pixels"

  fields {
    field_path = "tile"
    order      = "ASCENDING"
  }

  fields {
    field_path = "x"
    order      = "ASCENDING"
  }

  depends_on = [google_firestore_database.default]
}

resource "google_firebase_project" "this" {
  provider   = google-beta
  depends_on = [google_project_service.api]
}

resource "google_firebaserules_ruleset" "firestore" {
  source {
    files {
      name    = "firestore.rules"
      content = file("${path.module}/../../../app/functions/firestore/firestore.rules")
    }
  }

  depends_on = [google_firestore_database.default]
}

resource "google_firebaserules_release" "firestore" {
  name         = "cloud.firestore"
  ruleset_name = google_firebaserules_ruleset.firestore.name
}

resource "google_storage_bucket" "snapshots" {
  name                        = "${var.project_id}-pixelwar-snapshots"
  location                    = var.region
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"

  depends_on = [google_project_service.api]
}

resource "google_storage_bucket" "source" {
  name                        = "${var.project_id}-pixelwar-functions-src"
  location                    = var.region
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"

  depends_on = [google_project_service.api]
}

locals {
  secret_ids = toset(["discord-public-key", "discord-oauth-client-secret", "discord-snapshot-webhook", "discord-bot-token"])
}

resource "google_secret_manager_secret" "secret" {
  for_each  = local.secret_ids
  secret_id = each.key

  replication {
    auto {}
  }

  depends_on = [google_project_service.api]
}

# Write-only: Terraform sends the value to Secret Manager but never keeps it in the plan or state.
resource "google_secret_manager_secret_version" "secret" {
  for_each               = local.secret_ids # static keys: for_each over the resource map is unknown at plan time
  secret                 = google_secret_manager_secret.secret[each.key].id
  secret_data_wo         = local.secret_values[each.key]
  secret_data_wo_version = var.secrets_version
}

data "google_firebase_web_app_config" "site" {
  provider   = google-beta
  web_app_id = google_firebase_web_app.site.app_id
}

resource "google_firebase_web_app" "site" {
  provider     = google-beta
  display_name = "pixelwar-${var.project_id}"

  depends_on = [google_firebase_project.this]
}

# Trace records live in their own database so that writing them never grants access to game data:
# IAM cannot be limited to one collection, but it can be limited to one database (see iam.tf).
resource "google_firestore_database" "traces" {
  name        = "traces"
  location_id = var.firestore_location
  type        = "FIRESTORE_NATIVE"

  depends_on = [google_project_service.api]
}

# Successes expire after 24 h, failures after 7 days: the services set expires_at accordingly.
resource "google_firestore_field" "traces_ttl" {
  database   = google_firestore_database.traces.name
  collection = "traces"
  field      = "expires_at"

  ttl_config {}
}

# TODO(Julian52575): add a google_logging_metric counting `trace record` log lines with ok=false,
# by source and reason, once the deployer has roles/logging.configWriter (infra/bootstrap).

resource "google_firebaserules_ruleset" "traces" {
  source {
    files {
      name    = "traces.rules"
      content = file("${path.module}/../../../app/functions/firestore/traces.rules")
    }
  }

  depends_on = [google_firestore_database.traces]
}

resource "google_firebaserules_release" "traces" {
  name         = "cloud.firestore/${google_firestore_database.traces.name}"
  ruleset_name = google_firebaserules_ruleset.traces.name
}
