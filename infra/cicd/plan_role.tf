# The plan role (B6-02): reads the app's settings and state so `terraform plan` can run.
# It cannot change anything, take the state lock, or read data.
#
# Who may use it: workflow runs of this repo only, either for a pull request or on the
# main branch. GitHub gives forks and Dependabot runs no token, and the workflows skip
# them as well (T-044).

data "aws_iam_policy_document" "plan_trust" {
  #checkov:skip=CKV_AWS_358:The check predates GitHub immutable subjects (repo:owner@id/repo@id) and rejects the @IDs. The values are exact, with no wildcards, and make test-infra asserts them (F-032).
  statement {
    sid     = "GitHubPullRequestsAndMain"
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

    # Exact values, no wildcards. Either one is enough.
    condition {
      test     = "StringEquals"
      variable = "${local.github_oidc_host}:sub"
      values = [
        "${var.github_subject_prefix}:pull_request",
        "${var.github_subject_prefix}:ref:refs/heads/main",
      ]
    }
  }
}

resource "aws_iam_role" "plan" {
  name                 = "${var.project}-ci-plan"
  path                 = "/ci/"
  description          = "GitHub Actions: terraform plan for infra/app. Read only (B6, ADR-0008)."
  assume_role_policy   = data.aws_iam_policy_document.plan_trust.json
  max_session_duration = 3600

  # The trust policy names the provider by its ARN (locals.tf); IAM refuses a trust
  # policy whose provider does not exist yet.
  depends_on = [aws_iam_openid_connect_provider.github]
}

# Managed policies, not inline ones: a role's inline policies share one 10,240-character
# limit, and the deploy role would be close to it. A managed policy has its own 6,144
# limit, keeps old versions, and can be attached to both roles. Under the path /ci/ so
# the deploy role's deny on /ci/ covers them.
resource "aws_iam_policy" "read" {
  name        = "${var.project}-ci-read"
  path        = "/ci/"
  description = "Read the app's settings and state for terraform plan; never data (B6, ADR-0008)."
  policy      = data.aws_iam_policy_document.plan.json
}

data "aws_iam_policy_document" "plan" {
  source_policy_documents = [
    data.aws_iam_policy_document.read.json,
    data.aws_iam_policy_document.deny_data.json,
  ]
}

resource "aws_iam_role_policy_attachment" "plan_read" {
  role       = aws_iam_role.plan.name
  policy_arn = aws_iam_policy.read.arn
}
