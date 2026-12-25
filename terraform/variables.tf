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

variable "budget_email" {
  description = "Gets the cost warnings. By default the first administrator."
  type        = string
  default     = ""
}

variable "budget_warnings" {
  description = "Send an email when a month's costs pass each of these amounts, in US dollars"
  type        = list(number)
  default     = [1, 5, 10]
}
