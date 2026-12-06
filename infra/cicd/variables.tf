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

variable "github_subject_prefix" {
  description = "Start of the OIDC subject GitHub puts in this repo's tokens. Public, not a secret: the account and repository names with their numeric IDs."
  type        = string
  # GitHub uses "immutable subjects" for this repo: the owner and repository carry their
  # numeric IDs, so a renamed or re-registered name can never match. Read it with:
  #   gh api repos/Rithun-C/tethrix/actions/oidc/customization/sub
  default = "repo:Rithun-C@141650774/tethrix@1458684613"

  validation {
    condition     = can(regex("^repo:[A-Za-z0-9-]+@[0-9]+/[A-Za-z0-9._-]+@[0-9]+$", var.github_subject_prefix))
    error_message = "Use repo:<owner>@<owner id>/<repo>@<repo id>, with no wildcards."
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
