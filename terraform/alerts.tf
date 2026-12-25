# Emails about unusual activity. These don't stop anything.

resource "aws_sns_topic" "alerts" {
  name = "wordmates-alerts"
}

resource "aws_sns_topic_policy" "alerts" {
  arn = aws_sns_topic.alerts.arn
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "cloudwatch.amazonaws.com" }
      Action    = "sns:Publish"
      Resource  = aws_sns_topic.alerts.arn
      Condition = { StringEquals = { "aws:SourceAccount" = local.account } }
    }]
  })
}

# AWS sends a message to each address first, with a link to confirm it. The first address has its
# own resource, so that one confirmed before there could be several stays confirmed.
resource "aws_sns_topic_subscription" "alerts" {
  topic_arn = aws_sns_topic.alerts.arn
  protocol  = "email"
  endpoint  = local.alert_emails[0]
}

resource "aws_sns_topic_subscription" "more_alerts" {
  for_each  = toset(slice(local.alert_emails, 1, length(local.alert_emails)))
  topic_arn = aws_sns_topic.alerts.arn
  protocol  = "email"
  endpoint  = each.value

  # When the order changes, an address moves between the two resources. AWS keeps only one
  # subscription per address, so the old one must be gone before the new one is made.
  depends_on = [aws_sns_topic_subscription.alerts]
}

# The function writes a line for each refused request, see aws/app.js.
resource "aws_cloudwatch_log_metric_filter" "refused" {
  name           = "wordmates-refused"
  log_group_name = aws_cloudwatch_log_group.app.name
  pattern        = "{ $.event = \"refused\" }"
  metric_transformation {
    namespace = "Wordmates"
    name      = "Refused"
    value     = "1"
  }
}

resource "aws_cloudwatch_metric_alarm" "alerts" {
  for_each = {
    traffic = { space = "AWS/Lambda", metric = "Invocations", limit = 5000, text = "The app was used more than 5,000 times in 15 minutes. A whole class playing needs less." }
    errors  = { space = "AWS/Lambda", metric = "Errors", limit = 10, text = "The app failed more than 10 times in 15 minutes." }
    refused = { space = "Wordmates", metric = "Refused", limit = 100, text = "More than 100 requests or sign-ins were refused in 15 minutes. Someone may be trying to get in." }
  }
  alarm_name          = "wordmates-${each.key}"
  alarm_description   = "${each.value.text} See \"If you get an alarm\" in docs/install/00_deployment.md."
  namespace           = each.value.space
  metric_name         = each.value.metric
  dimensions          = each.value.space == "AWS/Lambda" ? { FunctionName = aws_lambda_function.app.function_name } : {}
  statistic           = "Sum"
  period              = 900
  evaluation_periods  = 1
  threshold           = each.value.limit
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alerts.arn]
}
