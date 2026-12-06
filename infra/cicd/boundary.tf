# The permissions boundary for the app's own roles (B6 decision 5, T-046).
#
# A boundary is a ceiling: a role that carries it can never do more than this, whatever
# policies are put on it later. The deploy role may create or change app roles only if
# they carry this boundary, and it can never change the boundary itself. So even a
# broken or malicious pipeline run cannot make a role with IAM or admin rights.
#
# What the app may ever do: write its own logs and use its own table. Transactions need no
# actions of their own: IAM checks TransactGetItems and TransactWriteItems against the
# item actions inside them (GetItem, PutItem, UpdateItem, DeleteItem, ConditionCheckItem). When a later bolt
# needs more (S3 attachments, reminders), the owner widens this here, on purpose.

data "aws_iam_policy_document" "workload_boundary" {
  statement {
    sid       = "WriteAppLogs"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${local.prefix}:logs:${var.region}:${local.account_id}:log-group:/aws/lambda/${var.project}-*:*"]
  }

  statement {
    sid = "UseAppTable"
    actions = [
      "dynamodb:GetItem",
      "dynamodb:PutItem",
      "dynamodb:UpdateItem",
      "dynamodb:DeleteItem",
      "dynamodb:Query",
      "dynamodb:BatchGetItem",
      "dynamodb:BatchWriteItem",
      "dynamodb:ConditionCheckItem",
    ]
    resources = [local.table_arn, local.table_index_arn]
  }
}

resource "aws_iam_policy" "workload_boundary" {
  name        = "${var.project}-workload-boundary"
  description = "Ceiling for the app's own roles (B6, ADR-0008). Changed only by the owner."
  policy      = data.aws_iam_policy_document.workload_boundary.json
}
