output "app_url" {
  description = "The address people open"
  value       = "https://${aws_cloudfront_distribution.app.domain_name}"
}

output "google_redirect_uri" {
  description = "Add this to your Google client"
  value       = "https://${aws_cloudfront_distribution.app.domain_name}/auth/google/callback"
}

output "data_bucket" {
  description = "Holds players, word lists and points"
  value       = aws_s3_bucket.data.id
}
