# Offline tests of the CI policies (B6-02, ADR-0008). Run by `make test-infra`, on the
# laptop and in CI. Nothing here talks to AWS: `make test-infra` gives the provider
# placeholder keys through the environment (never written in a file), and every
# resource and the account lookup are replaced by fixed values. aws_iam_policy_document
# is worked out by Terraform itself, so the JSON checked here is the real JSON.

provider "aws" {
  region                      = "us-east-1"
  skip_credentials_validation = true
  skip_requesting_account_id  = true
  skip_metadata_api_check     = true
}

override_data {
  target = data.aws_caller_identity.current
  values = { account_id = "111122223333" }
}

override_resource {
  target = aws_iam_openid_connect_provider.github
  values = { arn = "arn:aws:iam::111122223333:oidc-provider/token.actions.githubusercontent.com" }
}

override_resource {
  target = aws_iam_policy.workload_boundary
  values = { arn = "arn:aws:iam::111122223333:policy/productivity-app-workload-boundary" }
}

override_resource {
  target = aws_iam_policy.read
  values = { arn = "arn:aws:iam::111122223333:policy/ci/productivity-app-ci-read" }
}

override_resource {
  target = aws_iam_policy.deploy_write
  values = { arn = "arn:aws:iam::111122223333:policy/ci/productivity-app-ci-deploy-write" }
}

override_resource {
  target = aws_iam_policy.deploy_deny
  values = { arn = "arn:aws:iam::111122223333:policy/ci/productivity-app-ci-deploy-guardrails" }
}

override_resource {
  target = aws_iam_role.plan
  values = { arn = "arn:aws:iam::111122223333:role/ci/productivity-app-ci-plan" }
}

override_resource {
  target = aws_iam_role.deploy
  values = { arn = "arn:aws:iam::111122223333:role/ci/productivity-app-ci-deploy" }
}

override_resource {
  target = aws_iam_role_policy_attachment.plan_read
}

override_resource {
  target = aws_iam_role_policy_attachment.deploy
}

run "policies" {
  command = apply

  # B7: check the actual app module inputs against the evaluated permissions
  # boundary. This catches a later expansion to Scan or a wildcard at the call site.
  assert {
    condition = anytrue([
      for st in jsondecode(data.aws_iam_policy_document.workload_boundary.json).Statement :
      st.Sid == "UseAppTable" && contains(flatten([st.Resource]), local.table_arn) && length(setsubtract(
        toset(regexall("dynamodb:[A-Za-z*]+", regex("dynamodb_actions\\s*=\\s*\\[[^]]*\\]", file("../app/lambda.tf")))),
        toset(flatten([st.Action])),
      )) == 0
      ]) && toset(regexall("dynamodb:[A-Za-z*]+", regex("dynamodb_actions\\s*=\\s*\\[[^]]*\\]", file("../app/lambda.tf")))) == toset([
      "dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:DeleteItem", "dynamodb:Query", "dynamodb:ConditionCheckItem",
    ]) && can(regex("dynamodb_resource_arns\\s*=\\s*\\[module\\.table\\.arn\\]", file("../app/lambda.tf"))) && can(regex("dynamodb_index_actions\\s*=\\s*\\[\"dynamodb:Query\"\\]", file("../app/lambda.tf"))) && can(regex("dynamodb_index_arns\\s*=\\s*module\\.table\\.index_arns", file("../app/lambda.tf")))
    error_message = "B7 must grant only its five required table actions on the app table, Query on its indexes, all within the boundary."
  }

  # A managed policy may hold 6,144 characters, not counting spaces. The margin warns
  # early, before AWS refuses an apply.
  assert {
    condition = alltrue([
      for doc in [
        data.aws_iam_policy_document.plan.json,
        data.aws_iam_policy_document.deploy_write.json,
        data.aws_iam_policy_document.deploy_deny.json,
        data.aws_iam_policy_document.workload_boundary.json,
      ] : length(jsonencode(jsondecode(doc))) < 5800
    ])
    error_message = "A CI policy is close to IAM's 6,144-character limit. Split it into another managed policy."
  }

  # T-044: the plan role trusts exactly pull requests and main of this repo.
  assert {
    condition = toset(jsondecode(data.aws_iam_policy_document.plan_trust.json).Statement[0].Condition.StringEquals["token.actions.githubusercontent.com:sub"]) == toset([
      "repo:Rithun-C@141650774/tethrix@1458684613:pull_request",
      "repo:Rithun-C@141650774/tethrix@1458684613:ref:refs/heads/main",
    ])
    error_message = "The plan role must trust only pull requests and main of this repo, with exact values."
  }

  # T-005: the deploy role trusts exactly the production environment of this repo.
  assert {
    condition     = jsondecode(data.aws_iam_policy_document.deploy_trust.json).Statement[0].Condition.StringEquals["token.actions.githubusercontent.com:sub"] == "repo:Rithun-C@141650774/tethrix@1458684613:environment:production"
    error_message = "The deploy role must trust only the production environment of this repo."
  }

  # Both trust policies pin the audience, and neither uses StringLike (wildcards).
  assert {
    condition = alltrue([
      for doc in [data.aws_iam_policy_document.plan_trust.json, data.aws_iam_policy_document.deploy_trust.json] :
      jsondecode(doc).Statement[0].Condition.StringEquals["token.actions.githubusercontent.com:aud"] == "sts.amazonaws.com"
      && !contains(keys(jsondecode(doc).Statement[0].Condition), "StringLike")
    ])
    error_message = "Trust policies must pin the audience and must not use StringLike."
  }

  # No allow statement may read or write items (journal entries are personal data).
  assert {
    condition = alltrue(flatten([
      for doc in [data.aws_iam_policy_document.plan.json, data.aws_iam_policy_document.deploy_write.json] : [
        for st in jsondecode(doc).Statement : st.Effect != "Allow" || length(setintersection(
          toset(flatten([st.Action])),
          toset(["dynamodb:*", "dynamodb:Get*", "dynamodb:GetItem", "dynamodb:BatchGetItem", "dynamodb:Query", "dynamodb:Scan", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem", "dynamodb:BatchWriteItem", "dynamodb:PartiQLSelect"]),
        )) == 0
      ]
    ]))
    error_message = "A CI policy allows reading or writing DynamoDB items."
  }

  # "Resource": "*" in an allow only for the actions ADR-0008 lists.
  assert {
    condition = alltrue(flatten([
      for doc in [data.aws_iam_policy_document.plan.json, data.aws_iam_policy_document.deploy_write.json] : [
        for st in jsondecode(doc).Statement : st.Effect != "Allow" || !contains(flatten([st.Resource]), "*") || length(setsubtract(
          toset(flatten([st.Action])),
          toset([
            "ecr:GetAuthorizationToken",
            "cognito-idp:DescribeUserPoolDomain",
            "logs:CreateLogDelivery",
            "logs:GetLogDelivery",
            "logs:UpdateLogDelivery",
            "logs:DeleteLogDelivery",
            "logs:ListLogDeliveries",
            "logs:PutResourcePolicy",
            "logs:DescribeResourcePolicies",
          ]),
        )) == 0
      ]
    ]))
    error_message = "An allow statement uses \"Resource\": \"*\" for an action that ADR-0008 does not list."
  }

  # No action wildcards in allows except the read prefixes on the named function.
  assert {
    condition = alltrue(flatten([
      for doc in [data.aws_iam_policy_document.plan.json, data.aws_iam_policy_document.deploy_write.json] : [
        for st in jsondecode(doc).Statement : st.Effect != "Allow" || alltrue([
          for a in flatten([st.Action]) : !endswith(a, ":*") && (!strcontains(a, "*") || contains(["lambda:Get*", "lambda:List*", "dynamodb:Describe*"], a))
        ])
      ]
    ]))
    error_message = "An allow statement uses an action wildcard that ADR-0008 does not list."
  }

  # Names that look like IAM actions but are not. IAM ignores them, so they silently do
  # nothing (Access Analyzer INVALID_ACTION, F-030). Add a name here when Access
  # Analyzer finds another one.
  assert {
    condition = alltrue(flatten([
      for doc in [
        data.aws_iam_policy_document.plan.json,
        data.aws_iam_policy_document.deploy_write.json,
        data.aws_iam_policy_document.deploy_deny.json,
        data.aws_iam_policy_document.workload_boundary.json,
        ] : [
        for st in jsondecode(doc).Statement : length(setintersection(
          toset(flatten([st.Action])),
          toset(["dynamodb:TransactGetItems", "dynamodb:TransactWriteItems"]),
        )) == 0
      ]
    ]))
    error_message = "A policy names an action that IAM does not have (see F-030 in the findings log)."
  }

  # Changing roles is allowed only together with the boundary condition.
  assert {
    condition = alltrue([
      for st in jsondecode(data.aws_iam_policy_document.deploy_write.json).Statement :
      length(setintersection(toset(flatten([st.Action])), toset(["iam:CreateRole", "iam:PutRolePolicy", "iam:PutRolePermissionsBoundary"]))) == 0
      || try(st.Condition.StringEquals["iam:PermissionsBoundary"], "") == "arn:aws:iam::111122223333:policy/productivity-app-workload-boundary"
    ])
    error_message = "iam:CreateRole, PutRolePolicy and PutRolePermissionsBoundary need the boundary condition."
  }

  # The deploy role can never change its own permissions or remove a boundary.
  assert {
    condition = anytrue([
      for st in jsondecode(data.aws_iam_policy_document.deploy_deny.json).Statement :
      st.Effect == "Deny" && contains(flatten([st.Action]), "iam:*") && contains(flatten([st.Resource]), "arn:aws:iam::111122223333:role/ci/*") && contains(flatten([st.Resource]), "arn:aws:iam::111122223333:policy/ci/*")
    ])
    error_message = "The guardrails must deny every IAM action on the CI roles and policies."
  }
}
