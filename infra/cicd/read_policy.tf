# What `terraform plan` needs to read the app's resources (B6-02). Used by both roles:
# on its own by the plan role, and as the first part of the deploy role's policy.
#
# Not AWS's managed ReadOnlyAccess: that can read every item in every table and every
# object in every bucket, which would include journal entries. This lists only
# settings, and only of the app's resources.
#
# Reads use action prefixes (Get*, List*, Describe*) only on resources named exactly
# above, never on "*", and never for DynamoDB or S3, where Get means reading data.

data "aws_iam_policy_document" "read" {
  statement {
    sid       = "ReadAppState"
    actions   = ["s3:GetObject"]
    resources = [local.app_state_arn]
  }

  # Lists key names only (bootstrap/, app/, cicd/); Terraform lists them at init to
  # find workspaces. Reading any object other than the app's state is not allowed.
  statement {
    sid       = "ListStateBucket"
    actions   = ["s3:ListBucket"]
    resources = [local.state_bucket_arn]
  }

  statement {
    sid       = "ReadFunction"
    actions   = ["lambda:Get*", "lambda:List*"]
    resources = [local.function_arn, "${local.function_arn}:*"]
  }

  statement {
    sid = "ReadRepository"
    actions = [
      "ecr:DescribeRepositories",
      "ecr:DescribeImages",
      "ecr:ListImages",
      "ecr:ListTagsForResource",
      "ecr:GetLifecyclePolicy",
      "ecr:GetRepositoryPolicy",
    ]
    resources = [local.ecr_repository_arn]
  }

  # Table settings only. Describe* never returns items.
  statement {
    sid       = "ReadTableSettings"
    actions   = ["dynamodb:Describe*", "dynamodb:ListTagsOfResource"]
    resources = [local.table_arn, local.table_index_arn]
  }

  statement {
    sid       = "FindLogGroups"
    actions   = ["logs:DescribeLogGroups"]
    resources = [local.all_log_groups_arn]
  }

  # Settings and tags of the two log groups. Not GetLogEvents: the logs themselves are
  # not needed to plan.
  statement {
    sid       = "ReadLogGroupTags"
    actions   = ["logs:ListTagsForResource", "logs:ListTagsLogGroup"]
    resources = local.log_group_arns
  }

  statement {
    sid = "ReadAppRoles"
    actions = [
      "iam:GetRole",
      "iam:GetRolePolicy",
      "iam:ListRolePolicies",
      "iam:ListAttachedRolePolicies",
    ]
    resources = [local.app_roles_arn]
  }

  # Pool and client settings. Not ListUsers or any Admin* action: those return people.
  statement {
    sid = "ReadUserPoolSettings"
    actions = [
      "cognito-idp:DescribeUserPool",
      "cognito-idp:DescribeUserPoolClient",
      "cognito-idp:GetUserPoolMfaConfig",
      "cognito-idp:ListTagsForResource",
    ]
    resources = [local.user_pools_arn]
  }

  # AWS does not let this action name a resource (ADR-0008).
  statement {
    sid       = "ReadUserPoolDomain"
    actions   = ["cognito-idp:DescribeUserPoolDomain"]
    resources = ["*"]
  }

  statement {
    sid = "ReadZone"
    actions = [
      "route53:GetHostedZone",
      "route53:ListResourceRecordSets",
      "route53:ListTagsForResource",
    ]
    resources = [local.hosted_zones_arn]
  }

  statement {
    sid       = "ReadCertificate"
    actions   = ["acm:DescribeCertificate", "acm:ListTagsForCertificate"]
    resources = [local.certificates_arn]
  }

  statement {
    sid       = "ReadApi"
    actions   = ["apigateway:GET"]
    resources = concat(local.apis_arns, local.domain_arns)
  }
}

# Denied to both roles, whatever else they are given: reading or changing anyone's data,
# and touching state files other than the app's. An explicit deny always wins over an
# allow, so a later mistake in an allow statement cannot open these.
data "aws_iam_policy_document" "deny_data" {
  statement {
    sid    = "NeverTouchItems"
    effect = "Deny"
    actions = [
      "dynamodb:GetItem",
      "dynamodb:BatchGetItem",
      "dynamodb:Query",
      "dynamodb:Scan",
      "dynamodb:PutItem",
      "dynamodb:UpdateItem",
      "dynamodb:DeleteItem",
      "dynamodb:BatchWriteItem",
      "dynamodb:TransactGetItems",
      "dynamodb:TransactWriteItems",
      "dynamodb:PartiQLSelect",
      "dynamodb:PartiQLInsert",
      "dynamodb:PartiQLUpdate",
      "dynamodb:PartiQLDelete",
      "dynamodb:ExportTableToPointInTime",
    ]
    resources = [local.table_arn, local.table_index_arn]
  }

  statement {
    sid    = "NeverTouchUserAccounts"
    effect = "Deny"
    actions = [
      "cognito-idp:Admin*",
      "cognito-idp:ListUsers",
      "cognito-idp:ListUsersInGroup",
    ]
    resources = [local.user_pools_arn]
  }

  statement {
    sid     = "NeverTouchOtherState"
    effect  = "Deny"
    actions = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
    resources = [
      "${local.state_bucket_arn}/bootstrap/*",
      "${local.state_bucket_arn}/cicd/*",
    ]
  }
}
