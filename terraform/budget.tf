# Emails when the month's costs pass certain amounts. Passing var.monthly_cost_limit also stops
# the app, see stop.tf.
resource "aws_budgets_budget" "monthly" {
  name         = "wordmates-monthly"
  budget_type  = "COST"
  time_unit    = "MONTHLY"
  limit_amount = var.monthly_cost_limit
  limit_unit   = "USD"

  # Count what the use costs, even while credits or a free plan pay for it. Otherwise nothing
  # would stop an attack before the credits are gone.
  cost_types {
    include_credit = false
    include_refund = false
  }

  dynamic "notification" {
    for_each = toset(concat(var.budget_warnings, [var.monthly_cost_limit]))
    content {
      notification_type          = "ACTUAL"
      comparison_operator        = "GREATER_THAN"
      threshold_type             = "ABSOLUTE_VALUE"
      threshold                  = notification.value
      subscriber_email_addresses = [local.alert_email]
      subscriber_sns_topic_arns  = notification.value == var.monthly_cost_limit ? [aws_sns_topic.stop.arn] : []
    }
  }

  depends_on = [aws_sns_topic_policy.stop]
}
