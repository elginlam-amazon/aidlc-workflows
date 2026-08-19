variable "environment" {
  description = "Environment name: production, staging, development"
  type        = string
  default     = "production"

  validation {
    condition     = contains(["production", "staging", "development"], var.environment)
    error_message = "Environment must be one of: production, staging, development."
  }
}

variable "notification_email" {
  description = "Email address for quality gate block notifications"
  type        = string
}

variable "gitlab_project_path" {
  description = "GitLab project path for OIDC trust (e.g., \"your-group/your-project\")"
  type        = string
}

variable "aws_region" {
  description = "AWS region for all resources"
  type        = string
  default     = "ap-southeast-2"
}
