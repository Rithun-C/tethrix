# Module: lambda_container_api

A Lambda function that runs a container image with the Lambda Web Adapter, plus:

- its own IAM role: write to its own log group, and only the DynamoDB actions and ARNs
  passed in (none in B3)
- its own log group with a retention period (SR-43)
- a permissions boundary on the role (B6): the role can never do more than the boundary
  allows

It has no function URL: nothing can call it until the caller adds an
`aws_lambda_permission`. The app stack gives that permission to its API Gateway only
(ADR-0007).

| Input | Default | Meaning |
|---|---|---|
| `name` | | Function, role and log group name |
| `image_uri` | null | `repository_url:tag`; apply fails with a clear message while null |
| `memory_mb`, `timeout_seconds` | 512, 10 | ADR-0004 |
| `reserved_concurrency` | -1 | -1 = no reservation (SR-72) |
| `environment` | {} | Never secrets |
| `log_retention_days` | 14 | SR-43 |
| `dynamodb_actions`, `dynamodb_resource_arns` | [] | Item actions on the table. Exact actions only, no wildcards (SR-70) |
| `dynamodb_index_actions`, `dynamodb_index_arns` | [] | Actions on indexes, usually only `dynamodb:Query`. Own statement, so item actions never reach an index |
| `permissions_boundary_arn` | (required) | Ceiling on the role (B6, ADR-0008). The deploy pipeline may change the role only while it carries this boundary |

Outputs: `function_name`, `function_arn`, `invoke_arn`, `role_name`, `log_group_name`.
