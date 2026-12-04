# A budget only alerts (by email to the billing account's admins); it never stops spending.
# Credits are excluded so the alert tracks what the project burns, not what is left to pay.
data "google_project" "this" {
  project_id = var.project_id
}

resource "google_billing_budget" "project" {
  count    = var.budget_amount == null ? 0 : 1
  provider = google.billing

  billing_account = data.google_project.this.billing_account
  display_name    = "${var.project_id} monthly spend"

  budget_filter {
    projects               = ["projects/${data.google_project.this.number}"]
    credit_types_treatment = "EXCLUDE_ALL_CREDITS"
    calendar_period        = "MONTH"
  }

  # No currency: the billing account's own.
  amount {
    specified_amount {
      units = tostring(var.budget_amount)
    }
  }

  dynamic "threshold_rules" {
    for_each = var.budget_thresholds
    content {
      threshold_percent = threshold_rules.value
    }
  }

  threshold_rules {
    threshold_percent = 1.0
    spend_basis       = "FORECASTED_SPEND"
  }

  depends_on = [google_project_service.api]
}
