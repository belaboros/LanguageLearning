# The pages

resource "aws_s3_bucket" "site" {
  bucket_prefix = "wordmates-site-"
}

locals {
  content_types = {
    html = "text/html; charset=utf-8"
    js   = "text/javascript; charset=utf-8"
    css  = "text/css; charset=utf-8"
    svg  = "image/svg+xml"
  }
}

resource "aws_s3_object" "site" {
  for_each      = fileset("${local.root}/public", "**/*.{html,js,css,svg}")
  bucket        = aws_s3_bucket.site.id
  key           = each.value
  source        = "${local.root}/public/${each.value}"
  source_hash   = filemd5("${local.root}/public/${each.value}")
  content_type  = local.content_types[reverse(split(".", each.value))[0]]
  cache_control = "no-cache"
}

# Players, word lists and points. Without force_destroy, AWS refuses to delete a bucket that holds
# anything, so "terraform destroy" can't delete these.

resource "aws_s3_bucket" "data" {
  bucket_prefix = "wordmates-data-"
}

resource "aws_s3_bucket_versioning" "data" {
  bucket = aws_s3_bucket.data.id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "data" {
  bucket     = aws_s3_bucket.data.id
  depends_on = [aws_s3_bucket_versioning.data]
  rule {
    id     = "keep-old-versions-for-a-month"
    status = "Enabled"
    filter {}
    noncurrent_version_expiration {
      noncurrent_days = 30
    }
  }
}

# Open rooms and connections

resource "aws_s3_bucket" "live" {
  bucket_prefix = "wordmates-live-"
  force_destroy = true
}

resource "aws_s3_bucket_lifecycle_configuration" "live" {
  bucket = aws_s3_bucket.live.id
  rule {
    id     = "delete-after-a-day"
    status = "Enabled"
    filter {}
    expiration {
      days = 1
    }
  }
}

# Who read or changed the players' data. Amazon writes the lines, usually within a few hours.

resource "aws_s3_bucket" "logs" {
  bucket_prefix = "wordmates-logs-"
  force_destroy = true
}

resource "aws_s3_bucket_lifecycle_configuration" "logs" {
  bucket = aws_s3_bucket.logs.id
  rule {
    id     = "delete-after-two-months"
    status = "Enabled"
    filter {}
    expiration {
      days = 60
    }
  }
}

resource "aws_s3_bucket_logging" "data" {
  bucket        = aws_s3_bucket.data.id
  target_bucket = aws_s3_bucket.logs.id
  target_prefix = "data/"
  depends_on    = [aws_s3_bucket_policy.private]
}

# Rules for all buckets

locals {
  buckets = {
    site = aws_s3_bucket.site
    data = aws_s3_bucket.data
    live = aws_s3_bucket.live
    logs = aws_s3_bucket.logs
  }
  bucket_readers = {
    site = [{
      Effect    = "Allow"
      Principal = { Service = "cloudfront.amazonaws.com" }
      Action    = "s3:GetObject"
      Resource  = "${aws_s3_bucket.site.arn}/*"
      Condition = { StringEquals = { "AWS:SourceArn" = aws_cloudfront_distribution.app.arn } }
    }]
    logs = [{
      Effect    = "Allow"
      Principal = { Service = "logging.s3.amazonaws.com" }
      Action    = "s3:PutObject"
      Resource  = "${aws_s3_bucket.logs.arn}/data/*"
      Condition = { StringEquals = { "aws:SourceAccount" = local.account } }
    }]
  }
}

moved {
  from = aws_s3_bucket_policy.site
  to   = aws_s3_bucket_policy.private["site"]
}

resource "aws_s3_bucket_policy" "private" {
  for_each = local.buckets
  bucket   = each.value.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = concat(lookup(local.bucket_readers, each.key, []), [{
      Sid       = "OnlyEncryptedConnections"
      Effect    = "Deny"
      Principal = "*"
      Action    = "s3:*"
      Resource  = [each.value.arn, "${each.value.arn}/*"]
      Condition = { Bool = { "aws:SecureTransport" = "false" } }
    }])
  })
  # AWS refuses two changes of one bucket's access at the same moment.
  depends_on = [aws_s3_bucket_public_access_block.private]
}

resource "aws_s3_bucket_public_access_block" "private" {
  for_each                = local.buckets
  bucket                  = each.value.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}
