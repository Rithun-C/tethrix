# Where this stack keeps its state: the S3 bucket created by infra/bootstrap.
#
# The block is empty on purpose. The bucket name contains the account ID, so it is
# passed in at init time from backend.hcl, which git ignores:
#   terraform init -backend-config=backend.hcl
#
# Own state file (key cicd/terraform.tfstate). Neither CI role can read or write it, so
# the pipeline can never change its own permissions (B6 decision 1, T-046).

terraform {
  backend "s3" {}
}
