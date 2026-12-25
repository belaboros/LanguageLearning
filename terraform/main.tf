# Wordmates on AWS. The README explains how to use this.
#
# CloudFront is the one address people open. It sends
#   /api/*, /auth/*  to the HTTP API       -> Lambda
#   /live            to the WebSocket API  -> Lambda
#   everything else  to the site bucket

terraform {
  required_version = ">= 1.9"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.75"
    }
    archive = {
      source  = "hashicorp/archive"
      version = "~> 2.8"
    }
  }
}

provider "aws" {
  region = var.region
}

data "aws_caller_identity" "current" {
  lifecycle {
    postcondition {
      condition     = !endswith(self.arn, ":root")
      error_message = "You are signed in as the root user, which should not be used for this. Create a separate user as the README describes, then run \"aws logout\" and \"aws login\"."
    }
  }
}

locals {
  # deploy-policy.json in aws/ allows only names that start with "wordmates-".
  name    = "wordmates-app"
  root    = "${path.module}/.."
  account = data.aws_caller_identity.current.account_id

  # The most that the app's roles can ever do. The deploy user may only create roles with this limit.
  boundary = "arn:aws:iam::${local.account}:policy/wordmates-boundary"

  # Who gets the cost warnings and alarms. budget_email is the older setting for a single address.
  chosen_emails = distinct(concat(compact([var.budget_email]), var.budget_emails))
  alert_emails  = length(local.chosen_emails) > 0 ? local.chosen_emails : [var.admin_emails[0]]
}
