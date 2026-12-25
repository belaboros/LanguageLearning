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

resource "aws_s3_bucket_policy" "site" {
  bucket = aws_s3_bucket.site.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "cloudfront.amazonaws.com" }
      Action    = "s3:GetObject"
      Resource  = "${aws_s3_bucket.site.arn}/*"
      Condition = { StringEquals = { "AWS:SourceArn" = aws_cloudfront_distribution.app.arn } }
    }]
  })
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

resource "aws_s3_bucket_public_access_block" "private" {
  for_each = {
    site = aws_s3_bucket.site.id
    data = aws_s3_bucket.data.id
    live = aws_s3_bucket.live.id
  }
  bucket                  = each.value
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}
