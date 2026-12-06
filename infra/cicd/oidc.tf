# GitHub as an identity provider (B6-01, ADR-0008).
#
# AWS trusts tokens that GitHub signs for a workflow run. A run asks GitHub for a token
# ("I am repo X, branch Y, environment Z"), gives it to AWS STS, and gets temporary
# credentials for one role. No AWS key is ever stored in GitHub.
#
# No thumbprint: AWS checks GitHub's certificate against its own list of trusted
# authorities for this provider, so a pinned thumbprint is not needed (and broke when
# GitHub changed certificates in the past).

resource "aws_iam_openid_connect_provider" "github" {
  url            = "https://${local.github_oidc_host}"
  client_id_list = ["sts.amazonaws.com"]
}
