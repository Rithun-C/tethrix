# The deploy role (B6-02): pushes the image and applies infra/app.
#
# Who may use it: only a job in the GitHub environment "production" of this repo. That
# environment accepts only the main branch and waits for the owner's approval
# (docs/runbooks/cicd-setup.md). So a run needs all three: this repo, main, approved
# (T-005).
#
# What it may do: update the app's resources, and create or delete only the parts that
# hold no data (API routes, the function, log settings, bounded roles). It cannot delete
# the table, the image repository, the user pool, the zone or the certificate, read or
# change items, manage user accounts, or touch its own permissions (T-025, T-046).
# Creating those stores, or a new kind of resource in a later bolt, is the owner's job:
# either a local apply as admin, or widening this policy here first.
#
# What no policy can stop: the deploy role ships the code that runs in Lambda, and that
# code reads the table. The guard there is review and the owner's approval of each
# deploy, not IAM.

data "aws_iam_policy_document" "deploy_trust" {
  #checkov:skip=CKV_AWS_358:The check predates GitHub immutable subjects (repo:owner@id/repo@id) and rejects the @IDs. The values are exact, with no wildcards, and make test-infra asserts them (F-032).
  statement {
    sid     = "GitHubProductionEnvironment"
    actions = ["sts:AssumeRoleWithWebIdentity"]

    principals {
      type        = "Federated"
      identifiers = [local.github_provider_arn]
    }

    condition {
      test     = "StringEquals"
      variable = "${local.github_oidc_host}:aud"
      values   = ["sts.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "${local.github_oidc_host}:sub"
      values   = ["${var.github_subject_prefix}:environment:${var.deploy_environment}"]
    }
  }
}

resource "aws_iam_role" "deploy" {
  name                 = "${var.project}-ci-deploy"
  path                 = "/ci/"
  description          = "GitHub Actions: push the image and apply infra/app, environment production only (B6, ADR-0008)."
  assume_role_policy   = data.aws_iam_policy_document.deploy_trust.json
  max_session_duration = 3600

  depends_on = [aws_iam_openid_connect_provider.github]
}

data "aws_iam_policy_document" "deploy_write" {
  # ---- State: the app's state file and its lock file, nothing else ----
  statement {
    sid       = "WriteAppState"
    actions   = ["s3:GetObject", "s3:PutObject"]
    resources = [local.app_state_arn, local.app_lock_arn]
  }

  statement {
    sid       = "ReleaseStateLock"
    actions   = ["s3:DeleteObject"]
    resources = [local.app_lock_arn]
  }

  # ---- Image ----
  # AWS does not let this action name a resource (ADR-0008). It only returns a login
  # for the registry; what can be pushed is limited by the next statement.
  statement {
    sid       = "RegistryLogin"
    actions   = ["ecr:GetAuthorizationToken"]
    resources = ["*"]
  }

  # Push, and let Lambda pull the image for the function (Lambda checks that the caller
  # may read the image). Not DeleteRepository or BatchDeleteImage: the lifecycle rule
  # removes old images by itself, and rollback needs the ones it keeps.
  statement {
    sid = "PushImage"
    actions = [
      "ecr:BatchCheckLayerAvailability",
      "ecr:InitiateLayerUpload",
      "ecr:UploadLayerPart",
      "ecr:CompleteLayerUpload",
      "ecr:PutImage",
      "ecr:BatchGetImage",
      "ecr:GetDownloadUrlForLayer",
      "ecr:PutLifecyclePolicy",
      "ecr:PutImageScanningConfiguration",
      "ecr:PutImageTagMutability",
      "ecr:TagResource",
      "ecr:UntagResource",
    ]
    resources = [local.ecr_repository_arn]
  }

  # ---- Function ----
  statement {
    sid = "ManageFunction"
    actions = [
      "lambda:CreateFunction",
      "lambda:DeleteFunction",
      "lambda:UpdateFunctionCode",
      "lambda:UpdateFunctionConfiguration",
      "lambda:PutFunctionConcurrency",
      "lambda:DeleteFunctionConcurrency",
      "lambda:AddPermission",
      "lambda:RemovePermission",
      "lambda:TagResource",
      "lambda:UntagResource",
    ]
    resources = [local.function_arn]
  }

  # The function may run as its own role, and that role may be handed only to Lambda.
  statement {
    sid       = "HandRoleToLambda"
    actions   = ["iam:PassRole"]
    resources = [local.lambda_role_arn]

    condition {
      test     = "StringEquals"
      variable = "iam:PassedToService"
      values   = ["lambda.amazonaws.com"]
    }
  }

  # ---- App roles, only under the boundary (B6 decision 5) ----
  # Creating a role, or changing what it may do, is allowed only if the role carries
  # the boundary. Attaching managed policies is not allowed at all: the app uses inline
  # policies only. Trust policies cannot be changed: who may use a role is decided when
  # it is created.
  statement {
    sid = "ChangeRolesUnderBoundary"
    actions = [
      "iam:CreateRole",
      "iam:PutRolePolicy",
      "iam:DeleteRolePolicy",
      "iam:PutRolePermissionsBoundary",
    ]
    resources = [local.app_roles_arn]

    condition {
      test     = "StringEquals"
      variable = "iam:PermissionsBoundary"
      values   = [local.workload_boundary_arn]
    }
  }

  # Housekeeping that cannot give a role more rights.
  statement {
    sid = "TidyAppRoles"
    actions = [
      "iam:DeleteRole",
      "iam:TagRole",
      "iam:UntagRole",
      "iam:UpdateRoleDescription",
      "iam:ListInstanceProfilesForRole",
    ]
    resources = [local.app_roles_arn]
  }

  # ---- Logs ----
  statement {
    sid = "ManageLogGroups"
    actions = [
      "logs:CreateLogGroup",
      "logs:DeleteLogGroup",
      "logs:PutRetentionPolicy",
      "logs:TagResource",
      "logs:UntagResource",
      "logs:TagLogGroup",
      "logs:UntagLogGroup",
    ]
    resources = local.log_group_arns
  }

  # API Gateway's access logs are set up through CloudWatch "log deliveries", which
  # AWS does not let you limit to a resource (ADR-0008).
  statement {
    sid = "ApiAccessLogDelivery"
    actions = [
      "logs:CreateLogDelivery",
      "logs:GetLogDelivery",
      "logs:UpdateLogDelivery",
      "logs:DeleteLogDelivery",
      "logs:ListLogDeliveries",
      "logs:PutResourcePolicy",
      "logs:DescribeResourcePolicies",
    ]
    resources = ["*"]
  }

  # ---- Table settings (never items, never delete) ----
  statement {
    sid = "ChangeTableSettings"
    actions = [
      "dynamodb:UpdateTable",
      "dynamodb:UpdateContinuousBackups",
      "dynamodb:UpdateTimeToLive",
      "dynamodb:TagResource",
      "dynamodb:UntagResource",
    ]
    resources = [local.table_arn]
  }

  # ---- Sign-in settings (never users, never delete the pool) ----
  statement {
    sid = "ChangeUserPoolSettings"
    actions = [
      "cognito-idp:UpdateUserPool",
      "cognito-idp:SetUserPoolMfaConfig",
      "cognito-idp:UpdateUserPoolClient",
      "cognito-idp:UpdateUserPoolDomain",
      "cognito-idp:TagResource",
      "cognito-idp:UntagResource",
    ]
    resources = [local.user_pools_arn]
  }

  # ---- API ----
  # The API, its routes, integration, authorizer and stage. The API holds no data and
  # can be recreated.
  statement {
    sid = "ManageApi"
    actions = [
      "apigateway:GET",
      "apigateway:POST",
      "apigateway:PUT",
      "apigateway:PATCH",
      "apigateway:DELETE",
    ]
    resources = local.apis_arns
  }

  # The app's domain name on API Gateway: change its settings and its mapping to the
  # API, but not create or delete the name itself.
  statement {
    sid       = "ChangeApiDomain"
    actions   = ["apigateway:GET", "apigateway:PATCH"]
    resources = [local.domain_arns[0]]
  }

  statement {
    sid = "ManageApiMapping"
    actions = [
      "apigateway:GET",
      "apigateway:POST",
      "apigateway:PATCH",
      "apigateway:DELETE",
    ]
    resources = [local.domain_arns[1]]
  }

  # ---- DNS records, only for the app's name and names under it ----
  statement {
    sid       = "ChangeAppRecords"
    actions   = ["route53:ChangeResourceRecordSets"]
    resources = [local.hosted_zones_arn]

    condition {
      test     = "ForAllValues:StringLike"
      variable = "route53:ChangeResourceRecordSetsNormalizedRecordNames"
      values   = [var.domain_name, "*.${var.domain_name}"]
    }
  }

  statement {
    sid       = "TagZone"
    actions   = ["route53:ChangeTagsForResource"]
    resources = [local.hosted_zones_arn]
  }

  # Terraform waits until a DNS change has reached every Route 53 server.
  statement {
    sid       = "WaitForDnsChange"
    actions   = ["route53:GetChange"]
    resources = ["${local.prefix}:route53:::change/*"]
  }

  statement {
    sid       = "TagCertificate"
    actions   = ["acm:AddTagsToCertificate", "acm:RemoveTagsFromCertificate"]
    resources = [local.certificates_arn]
  }
}

# Explicit denies win over every allow. They repeat what the allows above already leave
# out, so that a later change to an allow cannot open them by accident.
data "aws_iam_policy_document" "deploy_deny" {
  statement {
    sid    = "NeverDeleteStores"
    effect = "Deny"
    actions = [
      "dynamodb:DeleteTable",
      "ecr:DeleteRepository",
      "ecr:BatchDeleteImage",
      "cognito-idp:DeleteUserPool",
      "route53:DeleteHostedZone",
      "acm:DeleteCertificate",
    ]
    resources = [
      local.table_arn,
      local.ecr_repository_arn,
      local.user_pools_arn,
      local.hosted_zones_arn,
      local.certificates_arn,
    ]
  }

  # The pipeline may never change the CI roles or their policies, the boundary or the
  # GitHub trust, and never take a boundary off a role (T-046).
  statement {
    sid     = "NeverChangeOwnPermissions"
    effect  = "Deny"
    actions = ["iam:*"]
    resources = [
      local.ci_roles_arn,
      local.ci_policies_arn,
      local.workload_boundary_arn,
      local.github_provider_arn,
    ]
  }

  statement {
    sid       = "NeverRemoveBoundary"
    effect    = "Deny"
    actions   = ["iam:DeleteRolePermissionsBoundary"]
    resources = ["*"]
  }
}

# Three managed policies (see plan_role.tf for why not inline): the shared read policy,
# the writes, and the denies.
resource "aws_iam_policy" "deploy_write" {
  name        = "${var.project}-ci-deploy-write"
  path        = "/ci/"
  description = "Push the image and change the app's resources; no data, no deleting stores (B6, ADR-0008)."
  policy      = data.aws_iam_policy_document.deploy_write.json
}

resource "aws_iam_policy" "deploy_deny" {
  name        = "${var.project}-ci-deploy-guardrails"
  path        = "/ci/"
  description = "Explicit denies for the deploy role: stores, its own permissions, boundaries (B6, ADR-0008)."
  policy      = data.aws_iam_policy_document.deploy_deny.json
}

resource "aws_iam_role_policy_attachment" "deploy" {
  for_each = {
    read       = aws_iam_policy.read.arn
    write      = aws_iam_policy.deploy_write.arn
    guardrails = aws_iam_policy.deploy_deny.arn
  }

  role       = aws_iam_role.deploy.name
  policy_arn = each.value
}
