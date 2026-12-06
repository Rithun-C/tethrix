# Names and ARNs of the app's resources (infra/app), so every policy in this stack
# names exactly what it may touch. If a name changes in infra/app, it changes here too.

locals {
  account_id = data.aws_caller_identity.current.account_id
  prefix     = "arn:aws"

  # Terraform state (infra/bootstrap/state_bucket.tf). The CI roles see only the app's
  # state file, never bootstrap's or this stack's.
  state_bucket_arn = "${local.prefix}:s3:::${var.project}-tfstate-${local.account_id}"
  app_state_key    = "app/terraform.tfstate"
  app_state_arn    = "${local.state_bucket_arn}/${local.app_state_key}"
  app_lock_arn     = "${local.app_state_arn}.tflock"

  ecr_repository_arn = "${local.prefix}:ecr:${var.region}:${local.account_id}:repository/${var.project}-backend"
  function_arn       = "${local.prefix}:lambda:${var.region}:${local.account_id}:function:${var.project}-api"
  table_arn          = "${local.prefix}:dynamodb:${var.region}:${local.account_id}:table/${var.project}-data"
  table_index_arn    = "${local.table_arn}/index/*"

  # The app's two log groups, and their streams.
  log_group_arns = [
    "${local.prefix}:logs:${var.region}:${local.account_id}:log-group:/aws/lambda/${var.project}-api",
    "${local.prefix}:logs:${var.region}:${local.account_id}:log-group:/aws/lambda/${var.project}-api:*",
    "${local.prefix}:logs:${var.region}:${local.account_id}:log-group:/aws/apigateway/${var.project}-api",
    "${local.prefix}:logs:${var.region}:${local.account_id}:log-group:/aws/apigateway/${var.project}-api:*",
  ]
  # DescribeLogGroups works on "every log group in this account and region" or nothing.
  all_log_groups_arn = "${local.prefix}:logs:${var.region}:${local.account_id}:log-group:*"

  # Roles the app itself uses (today only productivity-app-api-role). The CI roles live
  # under the path /ci/, so this pattern never matches them.
  app_roles_arn   = "${local.prefix}:iam::${local.account_id}:role/${var.project}-*"
  ci_roles_arn    = "${local.prefix}:iam::${local.account_id}:role/ci/*"
  ci_policies_arn = "${local.prefix}:iam::${local.account_id}:policy/ci/*"
  lambda_role_arn = "${local.prefix}:iam::${local.account_id}:role/${var.project}-api-role"

  # IDs that AWS picks when the resource is created (user pool, certificate, zone, API)
  # cannot be written here in advance, so these are "any of that type in this account
  # and region". ADR-0008 lists each one.
  user_pools_arn   = "${local.prefix}:cognito-idp:${var.region}:${local.account_id}:userpool/*"
  certificates_arn = "${local.prefix}:acm:${var.region}:${local.account_id}:certificate/*"
  # Route 53 and API Gateway ARNs have no account ID in them; they still only match this
  # account's resources, because a role can only act in its own account.
  hosted_zones_arn = "${local.prefix}:route53:::hostedzone/*"
  apis_arns = [
    "${local.prefix}:apigateway:${var.region}::/apis",
    "${local.prefix}:apigateway:${var.region}::/apis/*",
    "${local.prefix}:apigateway:${var.region}::/tags/*",
  ]
  domain_arns = [
    "${local.prefix}:apigateway:${var.region}::/domainnames/${var.domain_name}",
    "${local.prefix}:apigateway:${var.region}::/domainnames/${var.domain_name}/*",
  ]

  github_oidc_host = "token.actions.githubusercontent.com"

  # ARNs of resources in this stack, built from their names instead of read from the
  # resources. A policy that reads aws_iam_policy.x.arn waits until x's pending changes
  # are applied, so every plan that changes x also shows that policy as changing, with
  # "known after apply" (seen 2026-12-06). Names are fixed, so the ARNs are known in
  # advance. The resources below use exactly these names; depends_on keeps the order.
  workload_boundary_arn = "${local.prefix}:iam::${local.account_id}:policy/${var.project}-workload-boundary"
  github_provider_arn   = "${local.prefix}:iam::${local.account_id}:oidc-provider/${local.github_oidc_host}"
}
