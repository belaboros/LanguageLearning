variable "admin_emails" {
  description = "Google accounts that may invite people"
  type        = list(string)
  validation {
    condition     = length(var.admin_emails) > 0 && alltrue([for e in var.admin_emails : can(regex("^[^@\\s,]+@[^@\\s,]+$", e))])
    error_message = "Give at least one administrator's email address, or nobody could invite anyone."
  }
}

variable "google_client_id" {
  description = "From https://console.cloud.google.com/auth/clients. Nobody can sign in without it."
  type        = string
  default     = ""
}

variable "google_client_secret" {
  type      = string
  default   = ""
  sensitive = true
}

variable "region" {
  description = "Where the app and its data are"
  type        = string
  default     = "eu-central-1" # Frankfurt
}

variable "time_zone" {
  description = "A new day, with a new daily challenge, starts at midnight here"
  type        = string
  default     = "Europe/Budapest"
}

variable "budget_emails" {
  description = "Get the cost warnings and alarms. By default the first administrator."
  type        = list(string)
  default     = []
  nullable    = false
  validation {
    condition     = length(var.budget_emails) <= 10 && alltrue([for e in var.budget_emails : can(regex("^[^@\\s,]+@[^@\\s,]+$", e))])
    error_message = "Give at most 10 email addresses, each in its own quotes. AWS allows no more."
  }
}

variable "budget_email" {
  description = "The older setting for a single address. It still works and is added to budget_emails."
  type        = string
  default     = ""
}

variable "monthly_cost_limit" {
  description = "The app is switched off when a month's costs pass this amount, in US dollars"
  type        = number
  default     = 5
  validation {
    condition     = var.monthly_cost_limit > 0
    error_message = "The limit must be more than 0."
  }
}

variable "budget_warnings" {
  description = "Send an email when a month's costs pass each of these amounts, in US dollars"
  type        = list(number)
  default     = [1, 5, 10]
}

variable "max_requests_per_minute" {
  description = <<-EOT
    The most requests that the app answers in a minute, for everyone together. Opening a screen
    takes 2 or 3, signing in about 6, and a daily challenge 16. Messages in live games don't count.
  EOT
  type        = number
  default     = 20
  validation {
    condition     = var.max_requests_per_minute >= 10 && var.max_requests_per_minute <= 600 && floor(var.max_requests_per_minute) == var.max_requests_per_minute
    error_message = "Use a whole number from 10 to 600. With fewer than 10, people could hardly sign in."
  }
}

variable "max_parallel_runs" {
  description = <<-EOT
    The most copies of the app that may run at once, which limits what misuse can cost. -1 means
    only the limit of the AWS account counts. New accounts often allow 10 in total, and AWS then
    refuses any number here. Each running live game uses one copy.
  EOT
  type        = number
  default     = -1
  validation {
    condition     = var.max_parallel_runs == -1 || var.max_parallel_runs >= 5
    error_message = "Use -1 for no limit of its own, or at least 5. With fewer, a few live games would block the app."
  }
}
