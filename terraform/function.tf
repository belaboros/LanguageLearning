data "archive_file" "code" {
  type        = "zip"
  output_path = "${path.module}/.terraform/code.zip"

  dynamic "source" {
    for_each = setunion(
      ["package.json"],
      fileset(local.root, "server/*.js"),
      fileset(local.root, "aws/*.js"),
      fileset(local.root, "public/shared/*.js"),
      fileset(local.root, "node_modules/ws/**/*.{js,mjs,json}"),
    )
    content {
      filename = source.value
      content  = file("${local.root}/${source.value}")
    }
  }

  lifecycle {
    precondition {
      condition     = fileexists("${local.root}/node_modules/ws/package.json")
      error_message = "Run \"npm ci\" in the main folder first."
    }
  }
}

# Encrypted, and free of charge. Only the app's role and the deploy user may read it.
resource "aws_ssm_parameter" "google_client_secret" {
  name  = "/wordmates-app/google-client-secret"
  type  = "SecureString"
  value = var.google_client_secret == "" ? "not set" : var.google_client_secret # can't be empty
}

resource "aws_lambda_function" "app" {
  function_name    = local.name
  description      = "The Wordmates app"
  filename         = data.archive_file.code.output_path
  source_code_hash = data.archive_file.code.output_base64sha256
  handler          = "aws/lambda.handler"
  runtime          = "nodejs24.x"
  architectures    = ["arm64"]
  memory_size      = 512
  timeout          = 300 # a timer stays with one live game, which takes at most about 190 seconds
  role             = aws_iam_role.app.arn
  depends_on       = [aws_iam_role_policy.app, aws_cloudwatch_log_group.app]

  # How many copies may run at once. See the variable.
  reserved_concurrent_executions = var.max_parallel_runs

  environment {
    variables = {
      PUBLIC_URL       = "https://${aws_cloudfront_distribution.app.domain_name}"
      ADMIN_EMAILS     = join(",", var.admin_emails)
      GOOGLE_CLIENT_ID = var.google_client_id

      # Where the secret is. The version makes the function read it again after a change.
      GOOGLE_CLIENT_SECRET_PARAMETER = aws_ssm_parameter.google_client_secret.name
      GOOGLE_CLIENT_SECRET_VERSION   = aws_ssm_parameter.google_client_secret.version

      MAX_REQUESTS_PER_MINUTE = var.max_requests_per_minute

      TIME_ZONE       = var.time_zone
      DATA_BUCKET     = aws_s3_bucket.data.id
      LIVE_BUCKET     = aws_s3_bucket.live.id
      SOCKET_ENDPOINT = "${replace(aws_apigatewayv2_api.live.api_endpoint, "wss://", "https://")}/live"
    }
  }
}

resource "aws_cloudwatch_log_group" "app" {
  name              = "/aws/lambda/${local.name}"
  retention_in_days = 60 # so that the monthly security review sees everything since the last one
}

resource "aws_iam_role" "app" {
  name                 = local.name
  permissions_boundary = local.boundary
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "lambda.amazonaws.com" }
      Action    = "sts:AssumeRole"
      # Only for functions of this account
      Condition = { StringEquals = { "aws:SourceAccount" = local.account } }
    }]
  })
}

resource "aws_iam_role_policy" "app" {
  name = local.name
  role = aws_iam_role.app.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["s3:GetObject", "s3:PutObject"]
        Resource = "${aws_s3_bucket.data.arn}/*"
      },
      {
        Effect   = "Allow"
        Action   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
        Resource = "${aws_s3_bucket.live.arn}/*"
      },
      {
        # Without this, S3 answers "forbidden" instead of "not found".
        Effect   = "Allow"
        Action   = "s3:ListBucket"
        Resource = [aws_s3_bucket.data.arn, aws_s3_bucket.live.arn]
      },
      {
        Effect   = "Allow"
        Action   = "execute-api:ManageConnections"
        Resource = "${aws_apigatewayv2_api.live.execution_arn}/live/*"
      },
      {
        # The function starts itself for timers.
        Effect   = "Allow"
        Action   = "lambda:InvokeFunction"
        Resource = "arn:aws:lambda:${var.region}:${local.account}:function:${local.name}"
      },
      {
        Effect   = "Allow"
        Action   = "ssm:GetParameter"
        Resource = aws_ssm_parameter.google_client_secret.arn
      },
      {
        # Only through the line above, to decrypt the secret
        Effect    = "Allow"
        Action    = "kms:Decrypt"
        Resource  = "arn:aws:kms:${var.region}:${local.account}:key/*"
        Condition = { StringEquals = { "kms:ViaService" = "ssm.${var.region}.amazonaws.com" } }
      },
      {
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "${aws_cloudwatch_log_group.app.arn}:*"
      },
    ]
  })
}

# HTTP. The request limits here and below keep misuse from running up costs.

resource "aws_apigatewayv2_api" "http" {
  name          = "wordmates-http"
  protocol_type = "HTTP"
}

resource "aws_apigatewayv2_integration" "http" {
  api_id                 = aws_apigatewayv2_api.http.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.app.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "http" {
  api_id    = aws_apigatewayv2_api.http.id
  route_key = "$default"
  target    = "integrations/${aws_apigatewayv2_integration.http.id}"
}

resource "aws_apigatewayv2_stage" "http" {
  api_id      = aws_apigatewayv2_api.http.id
  name        = "$default"
  auto_deploy = true
  default_route_settings {
    # The app itself counts the requests per minute, see aws/limit.js. This only turns a flood away
    # before it reaches the app and costs more. It lets through all that the app would answer.
    throttling_rate_limit  = ceil(var.max_requests_per_minute / 60)
    throttling_burst_limit = var.max_requests_per_minute
  }
}

# Live connections

resource "aws_apigatewayv2_api" "live" {
  name                       = "wordmates-live"
  protocol_type              = "WEBSOCKET"
  route_selection_expression = "$request.body.t"
}

resource "aws_apigatewayv2_integration" "live" {
  api_id           = aws_apigatewayv2_api.live.id
  integration_type = "AWS_PROXY"
  integration_uri  = aws_lambda_function.app.invoke_arn
}

resource "aws_apigatewayv2_route" "live" {
  for_each  = toset(["$connect", "$disconnect", "$default"])
  api_id    = aws_apigatewayv2_api.live.id
  route_key = each.value
  target    = "integrations/${aws_apigatewayv2_integration.live.id}"
}

resource "aws_apigatewayv2_deployment" "live" {
  api_id     = aws_apigatewayv2_api.live.id
  depends_on = [aws_apigatewayv2_route.live]
  triggers = {
    integration = aws_apigatewayv2_integration.live.id
  }
  lifecycle {
    create_before_destroy = true
  }
}

# CloudFront passes the path on, so the stage has to be called "live" like the path.
resource "aws_apigatewayv2_stage" "live" {
  api_id        = aws_apigatewayv2_api.live.id
  name          = "live"
  deployment_id = aws_apigatewayv2_deployment.live.id
  default_route_settings {
    throttling_rate_limit  = 20
    throttling_burst_limit = 100
  }
}

resource "aws_lambda_permission" "api" {
  for_each = {
    http = aws_apigatewayv2_api.http.execution_arn
    live = aws_apigatewayv2_api.live.execution_arn
  }
  statement_id  = "api-gateway-${each.key}"
  function_name = aws_lambda_function.app.function_name
  action        = "lambda:InvokeFunction"
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${each.value}/*"
}
