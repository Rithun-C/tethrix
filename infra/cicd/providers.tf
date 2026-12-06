# Credentials come from the environment (AWS_PROFILE=admin with `aws login`).
# Only the owner applies this stack, never the pipeline.

provider "aws" {
  region = var.region

  default_tags {
    tags = {
      Project   = var.project
      ManagedBy = "terraform"
      Stack     = "cicd"
    }
  }
}

# The account ID is read at run time, so it is never written in this public repo.
data "aws_caller_identity" "current" {}
