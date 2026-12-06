#!/usr/bin/env bash
# Checks what the two CI roles may and may not do (B6-01, B6-02, ADR-0008).
#
# Asks IAM's policy simulator ("would this role be allowed to do X on Y?") for each case
# and compares the answer with what ADR-0008 says. The simulator only reads policies: it
# does nothing in the account. Run by the owner with `make ci-role-checks` after applying
# infra/cicd (docs/runbooks/cicd-setup.md).
#
# What it cannot check: the trust policies (who may assume a role). Those are checked by
# `make test-infra` offline, and for real by the workflows in B6 pull request 2.
#
# Needs: AWS_PROFILE=admin (iam:SimulatePrincipalPolicy). Prints the account ID nowhere.

set -uo pipefail

project="productivity-app"
region="us-east-1"
domain="tethrix.satrix.in"

account=$(aws sts get-caller-identity --query Account --output text) || exit 1
plan_role="arn:aws:iam::${account}:role/ci/${project}-ci-plan"
deploy_role="arn:aws:iam::${account}:role/ci/${project}-ci-deploy"

table="arn:aws:dynamodb:${region}:${account}:table/${project}-data"
function="arn:aws:lambda:${region}:${account}:function:${project}-api"
repo="arn:aws:ecr:${region}:${account}:repository/${project}-backend"
bucket="arn:aws:s3:::${project}-tfstate-${account}"
lambda_role="arn:aws:iam::${account}:role/${project}-api-role"
boundary="arn:aws:iam::${account}:policy/${project}-workload-boundary"
pools="arn:aws:cognito-idp:${region}:${account}:userpool/${region}_example"

passed=0
failed=0

# check ROLE EXPECTED ACTION RESOURCE [context entries...]
# EXPECTED is "allowed" or "denied" (implicitDeny and explicitDeny both count as denied).
check() {
  local role="$1" expected="$2" action="$3" resource="$4"
  shift 4
  local args=(--policy-source-arn "$role" --action-names "$action" --resource-arns "$resource")
  if [ "$#" -gt 0 ]; then args+=(--context-entries "$@"); fi
  local decision
  decision=$(aws iam simulate-principal-policy "${args[@]}" \
    --query 'EvaluationResults[0].EvalDecision' --output text 2>&1) || {
    echo "FAIL  ${role##*/} $action: simulator error: $decision"
    failed=$((failed + 1))
    return
  }
  local got="denied"
  [ "$decision" = "allowed" ] && got="allowed"
  # Print the resource without the account ID.
  local shown="${resource//${account}/ACCOUNT}"
  if [ "$got" = "$expected" ]; then
    echo "PASS  ${role##*/} $expected $action on $shown ($decision)"
    passed=$((passed + 1))
  else
    echo "FAIL  ${role##*/} $action on $shown: expected $expected, got $decision"
    failed=$((failed + 1))
  fi
}

boundary_ctx="ContextKeyName=iam:PermissionsBoundary,ContextKeyValues=${boundary},ContextKeyType=string"
lambda_ctx="ContextKeyName=iam:PassedToService,ContextKeyValues=lambda.amazonaws.com,ContextKeyType=string"
ec2_ctx="ContextKeyName=iam:PassedToService,ContextKeyValues=ec2.amazonaws.com,ContextKeyType=string"

echo "== Plan role: reads settings and state, nothing else"
check "$plan_role" allowed s3:GetObject "${bucket}/app/terraform.tfstate"
check "$plan_role" allowed dynamodb:DescribeTable "$table"
check "$plan_role" allowed lambda:GetFunction "$function"
check "$plan_role" denied s3:PutObject "${bucket}/app/terraform.tfstate"
check "$plan_role" denied s3:PutObject "${bucket}/app/terraform.tfstate.tflock"
check "$plan_role" denied s3:GetObject "${bucket}/bootstrap/terraform.tfstate"
check "$plan_role" denied dynamodb:Scan "$table"
check "$plan_role" denied dynamodb:GetItem "$table"
check "$plan_role" denied dynamodb:Query "${table}/index/GSI1"
check "$plan_role" denied lambda:UpdateFunctionCode "$function"
check "$plan_role" denied ecr:PutImage "$repo"
check "$plan_role" denied cognito-idp:ListUsers "$pools"
check "$plan_role" denied logs:GetLogEvents "arn:aws:logs:${region}:${account}:log-group:/aws/lambda/${project}-api:log-stream:x"

echo "== Deploy role: deploys the app"
check "$deploy_role" allowed lambda:UpdateFunctionCode "$function"
check "$deploy_role" allowed ecr:PutImage "$repo"
check "$deploy_role" allowed s3:PutObject "${bucket}/app/terraform.tfstate.tflock"
check "$deploy_role" allowed dynamodb:UpdateTable "$table"
check "$deploy_role" allowed iam:PassRole "$lambda_role" "$lambda_ctx"
check "$deploy_role" allowed iam:PutRolePolicy "$lambda_role" "$boundary_ctx"
check "$deploy_role" allowed route53:ChangeResourceRecordSets "arn:aws:route53:::hostedzone/EXAMPLE" \
  "ContextKeyName=route53:ChangeResourceRecordSetsNormalizedRecordNames,ContextKeyValues=${domain},ContextKeyType=stringList"

echo "== Deploy role: never data, users, stores or its own permissions"
check "$deploy_role" denied dynamodb:Scan "$table"
check "$deploy_role" denied dynamodb:GetItem "$table"
check "$deploy_role" denied dynamodb:DeleteTable "$table"
check "$deploy_role" denied ecr:DeleteRepository "$repo"
check "$deploy_role" denied ecr:BatchDeleteImage "$repo"
check "$deploy_role" denied cognito-idp:AdminCreateUser "$pools"
check "$deploy_role" denied cognito-idp:DeleteUserPool "$pools"
check "$deploy_role" denied s3:PutObject "${bucket}/cicd/terraform.tfstate"
check "$deploy_role" denied iam:CreateRole "arn:aws:iam::${account}:role/${project}-new-role"
check "$deploy_role" allowed iam:CreateRole "arn:aws:iam::${account}:role/${project}-new-role" "$boundary_ctx"
check "$deploy_role" denied iam:PutRolePolicy "$lambda_role"
check "$deploy_role" denied iam:AttachRolePolicy "$lambda_role"
check "$deploy_role" denied iam:UpdateAssumeRolePolicy "$lambda_role"
check "$deploy_role" denied iam:DeleteRolePermissionsBoundary "$lambda_role"
check "$deploy_role" denied iam:PassRole "$lambda_role" "$ec2_ctx"
check "$deploy_role" denied iam:PutRolePolicy "$deploy_role" "$boundary_ctx"
check "$deploy_role" denied iam:CreatePolicyVersion "arn:aws:iam::${account}:policy/ci/${project}-ci-deploy-write"
check "$deploy_role" denied iam:CreatePolicyVersion "$boundary"
check "$deploy_role" denied iam:CreateRole "arn:aws:iam::${account}:role/admin-anything" "$boundary_ctx"
check "$deploy_role" denied route53:ChangeResourceRecordSets "arn:aws:route53:::hostedzone/EXAMPLE" \
  "ContextKeyName=route53:ChangeResourceRecordSetsNormalizedRecordNames,ContextKeyValues=satrix.in,ContextKeyType=stringList"

echo
echo "Passed: $passed  Failed: $failed"
[ "$failed" -eq 0 ]
