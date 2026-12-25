# Warnings by email. They do not stop anything.
resource "aws_budgets_budget" "monthly" {
  name         = "wordmates-monthly"
  budget_type  = "COST"
  time_unit    = "MONTHLY"
  limit_amount = max(var.budget_warnings...)
  limit_unit   = "USD"

  dynamic "notification" {
    for_each = toset(var.budget_warnings)
    content {
      notification_type          = "ACTUAL"
      comparison_operator        = "GREATER_THAN"
      threshold_type             = "ABSOLUTE_VALUE"
      threshold                  = notification.value
      subscriber_email_addresses = [coalesce(var.budget_email, var.admin_emails[0])]
    }
  }
}
