# These contain the account ID: never paste them into docs, issues or pull requests.
# The workflows build the same ARNs from the secret AWS_ACCOUNT_ID instead.

output "plan_role_arn" {
  description = "Role for terraform plan in GitHub Actions."
  value       = aws_iam_role.plan.arn
}

output "deploy_role_arn" {
  description = "Role for push and apply in GitHub Actions (environment production)."
  value       = aws_iam_role.deploy.arn
}

output "workload_boundary_arn" {
  description = "Permissions boundary for the app's own roles; infra/app attaches it to the Lambda role."
  value       = aws_iam_policy.workload_boundary.arn
}
