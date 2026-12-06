variable "project" {
  description = "Project name, used in resource names and tags. Must match infra/app."
  type        = string
  default     = "productivity-app"
}

variable "region" {
  description = "The only region this project uses."
  type        = string
  default     = "us-east-1"

  validation {
    condition     = var.region == "us-east-1"
    error_message = "This project uses one region only: us-east-1."
  }
}

variable "github_repository" {
  description = "The GitHub repository, as owner/name, whose workflows may use the CI roles. Public already, not a secret."
  type        = string
  default     = "Rithun-C/tethrix"

  validation {
    condition     = can(regex("^[A-Za-z0-9-]+/[A-Za-z0-9._-]+$", var.github_repository))
    error_message = "Use owner/name, with no wildcards."
  }
}

variable "deploy_environment" {
  description = "The GitHub environment whose jobs may use the deploy role. It allows only main and needs the owner's approval (docs/runbooks/cicd-setup.md)."
  type        = string
  default     = "production"
}

variable "domain_name" {
  description = "The app's domain. The deploy role may change DNS records only for this name and names under it."
  type        = string
  default     = "tethrix.satrix.in"
}
