# Switching the app off when it gets too expensive. aws/stop.js does it, and "terraform apply"
# switches the app on again.
#
# AWS knows the costs only about a day late. Therefore unusual amounts of page traffic, which
# nothing else limits, stop the app as well.

resource "aws_lambda_function" "stop" {
  function_name    = "wordmates-stop"
  description      = "Switches Wordmates off when it gets too expensive"
  filename         = data.archive_file.code.output_path
  source_code_hash = data.archive_file.code.output_base64sha256
  handler          = "aws/stop.handler"
  runtime          = "nodejs24.x"
  architectures    = ["arm64"]
  timeout          = 60
  role             = aws_iam_role.stop.arn
  depends_on       = [aws_iam_role_policy.stop, aws_cloudwatch_log_group.stop]

  environment {
    variables = {
      APP_FUNCTION = local.name
      HTTP_API     = aws_apigatewayv2_api.http.id
      LIVE_API     = aws_apigatewayv2_api.live.id
      DISTRIBUTION = aws_cloudfront_distribution.app.id
      ALERT_TOPIC  = aws_sns_topic.alerts.arn
      LIMIT        = var.monthly_cost_limit
    }
  }
}

resource "aws_cloudwatch_log_group" "stop" {
  name              = "/aws/lambda/wordmates-stop"
  retention_in_days = 60
}

resource "aws_iam_role" "stop" {
  name                 = "wordmates-stop"
  permissions_boundary = local.boundary
  assume_role_policy   = aws_iam_role.app.assume_role_policy
}

resource "aws_iam_role_policy" "stop" {
  name = "wordmates-stop"
  role = aws_iam_role.stop.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = "lambda:PutFunctionConcurrency"
        Resource = "arn:aws:lambda:${var.region}:${local.account}:function:${local.name}"
      },
      {
        Effect = "Allow"
        Action = "apigateway:PATCH"
        Resource = [
          "arn:aws:apigateway:${var.region}::/apis/${aws_apigatewayv2_api.http.id}/stages/*",
          "arn:aws:apigateway:${var.region}::/apis/${aws_apigatewayv2_api.live.id}/stages/*",
        ]
      },
      {
        Effect   = "Allow"
        Action   = ["cloudfront:GetDistributionConfig", "cloudfront:UpdateDistribution"]
        Resource = aws_cloudfront_distribution.app.arn
      },
      {
        Effect   = "Allow"
        Action   = "sns:Publish"
        Resource = aws_sns_topic.alerts.arn
      },
      {
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "${aws_cloudwatch_log_group.stop.arn}:*"
      },
    ]
  })
}

# Whatever is sent to this topic stops the app. It is in the region where AWS measures the pages.
resource "aws_sns_topic" "stop" {
  region = "us-east-1"
  name   = "wordmates-stop"
}

resource "aws_sns_topic_policy" "stop" {
  region = "us-east-1"
  arn    = aws_sns_topic.stop.arn
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = ["budgets.amazonaws.com", "cloudwatch.amazonaws.com"] }
      Action    = "sns:Publish"
      Resource  = aws_sns_topic.stop.arn
      Condition = { StringEquals = { "aws:SourceAccount" = local.account } }
    }]
  })
}

resource "aws_sns_topic_subscription" "stop" {
  region     = "us-east-1"
  topic_arn  = aws_sns_topic.stop.arn
  protocol   = "lambda"
  endpoint   = aws_lambda_function.stop.arn
  depends_on = [aws_lambda_permission.stop]
}

resource "aws_lambda_permission" "stop" {
  statement_id  = "stop-topic"
  function_name = aws_lambda_function.stop.function_name
  action        = "lambda:InvokeFunction"
  principal     = "sns.amazonaws.com"
  source_arn    = aws_sns_topic.stop.arn
}

# A class of 30 loads a few megabytes an hour with a few thousand requests.
resource "aws_cloudwatch_metric_alarm" "pages" {
  for_each = {
    BytesDownloaded = { limit = 10 * 1024 * 1024 * 1024, text = "The pages sent more than 10 GB in an hour." }
    Requests        = { limit = 500000, text = "The pages were requested more than 500,000 times in an hour." }
  }
  region              = "us-east-1"
  alarm_name          = "wordmates-pages-${each.key}"
  alarm_description   = each.value.text
  namespace           = "AWS/CloudFront"
  metric_name         = each.key
  dimensions          = { DistributionId = aws_cloudfront_distribution.app.id, Region = "Global" }
  statistic           = "Sum"
  period              = 3600
  evaluation_periods  = 1
  threshold           = each.value.limit
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.stop.arn]
}
