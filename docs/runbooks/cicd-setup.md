# CI/CD setup (once)

- Tasks: B6-01, B6-02
- Design: `docs/bolts/B6-cicd.md`; ADR-0008
- Who: the owner, on the laptop. Claude has no AWS access.

## Purpose

Create what the pipeline needs before any workflow can use it: GitHub as a trusted
identity provider in AWS, the plan and deploy roles, the permissions boundary, and the
GitHub environment and secret. After this, B6 pull request 2 adds the workflows.

```mermaid
flowchart LR
  s1[1. Apply infra/cicd] --> s2[2. Apply infra/app<br/>boundary on the Lambda role]
  s2 --> s3[3. Access Analyzer<br/>on the new policies]
  s3 --> s4[4. make ci-role-checks]
  s4 --> s5[5. GitHub: environment<br/>and secret]
  s5 --> s6[6. Record it]
```

## Cost

0 USD. IAM roles, policies and the OIDC provider are free, and nothing runs. Nothing to
destroy at the end of the session.

## Prerequisites

- B6 pull request 1 is merged: `git switch main && git pull`.
- `export AWS_PROFILE=admin` and `aws login` in this terminal.
- `gh auth status` shows you signed in to GitHub.

## Steps

### Step 1: create the CI roles (`infra/cicd`)

```sh
cp infra/cicd/backend.hcl.example infra/cicd/backend.hcl
# edit infra/cicd/backend.hcl: replace ACCOUNT_ID (git ignores this file)
terraform -chdir=infra/cicd init -backend-config=backend.hcl
terraform -chdir=infra/cicd plan -out=tfplan
```

Expected in the plan: 11 to add, 0 to change, 0 to destroy:

- `aws_iam_openid_connect_provider.github`
- `aws_iam_policy.workload_boundary`, `.read`, `.deploy_write`, `.deploy_deny`
- `aws_iam_role.plan`, `aws_iam_role.deploy` (both with path `/ci/`)
- `aws_iam_role_policy_attachment.plan_read` and three `aws_iam_role_policy_attachment.deploy[...]`

If anything else appears, stop and ask Claude. Then:

```sh
terraform -chdir=infra/cicd apply tfplan
```

If AWS answers `EntityAlreadyExists` for the OIDC provider, an earlier experiment left
one behind. Do not delete it by hand; tell Claude, who will write an `import` block.

### Step 2: put the boundary on the Lambda role (`infra/app`)

This apply must be yours, not the pipeline's: the deploy role may only change roles that
already carry the boundary.

Use the image that is running now, so this apply changes nothing else:

```sh
export TF_VAR_backend_image_tag=$(aws lambda get-function --function-name productivity-app-api \
  --query Code.ImageUri --output text | sed 's/.*://')
echo "$TF_VAR_backend_image_tag"        # 40 characters, the commit running now
terraform -chdir=infra/app plan -out=tfplan
```

Expected: 1 to change: `module.backend.aws_iam_role.this`, updated in place, with
`permissions_boundary` going from `null` to the boundary's ARN. Nothing else. Then:

```sh
terraform -chdir=infra/app apply tfplan
make smoke
```

Expected: `Failed: 0`. The boundary allows everything the function uses today (its
logs and its table), so the app behaves exactly as before.

### Step 3: Access Analyzer on the new policies (SR-70)

```sh
acct=$(aws sts get-caller-identity --query Account --output text)
for p in ci/productivity-app-ci-read ci/productivity-app-ci-deploy-write \
         ci/productivity-app-ci-deploy-guardrails productivity-app-workload-boundary; do
  arn="arn:aws:iam::${acct}:policy/${p}"
  v=$(aws iam get-policy --policy-arn "$arn" --query Policy.DefaultVersionId --output text)
  aws iam get-policy-version --policy-arn "$arn" --version-id "$v" \
    --query PolicyVersion.Document --output json > /tmp/policy.json
  echo "== ${p}"
  aws accessanalyzer validate-policy --policy-type IDENTITY_POLICY \
    --policy-document file:///tmp/policy.json --query 'findings[].[findingType,issueCode]'
done
for r in productivity-app-ci-plan productivity-app-ci-deploy; do
  aws iam get-role --role-name "$r" --query Role.AssumeRolePolicyDocument --output json > /tmp/policy.json
  echo "== trust ${r}"
  aws accessanalyzer validate-policy --policy-type RESOURCE_POLICY \
    --validate-policy-resource-type AWS::IAM::AssumeRolePolicyDocument \
    --policy-document file:///tmp/policy.json --query 'findings[].[findingType,issueCode]'
done
rm /tmp/policy.json
```

Expected: `[]` for the four policies. For each of the two trust policies, exactly these
two lines, which are known and accepted (F-031):

- `WARNING SPECIFIC_GITHUB_REPO_AND_BRANCH_RECOMMENDED`: Access Analyzer would like a
  branch in the `sub` value. GitHub's `sub` has no branch in two cases, and we use both
  on purpose: pull requests (`...:pull_request`, plan role, read only) and jobs in an
  environment (`...:environment:production`, deploy role). The branch rule for the
  deploy role is the environment's own "main only" setting (step 5).
- `SUGGESTION CONFIRM_AUDIENCE_CLAIM_TYPE`: asks us to confirm that `aud` is checked
  as a single value. GitHub sends one audience, `sts.amazonaws.com`, and the policy
  checks exactly that.

Anything else, especially `ERROR` or `SECURITY_WARNING`: copy the issue code (not the
policy) to Claude.

First run (2026-12-06): two `ERROR INVALID_ACTION` each in the read policy and the
boundary: `dynamodb:TransactGetItems` and `dynamodb:TransactWriteItems` are not IAM
actions (F-030). Fixed in `b6/fix-actions`; apply `infra/cicd` again (2 policies
updated in place) and rerun this step.

The external access analyzer (G-10) may now list the two CI roles, because something
outside the account (GitHub) can assume them. That is expected; look at the findings
and check that each names `token.actions.githubusercontent.com`:

```sh
aws accessanalyzer list-findings-v2 --analyzer-arn \
  "$(aws accessanalyzer list-analyzers --query 'analyzers[0].arn' --output text)" \
  --filter '{"status": {"eq": ["ACTIVE"]}}' --query 'findings[].[resource,id]' --output text
```

### Step 4: what the roles may and may not do

```sh
make ci-role-checks
```

Expected: every line `PASS`, `Failed: 0`. The script asks IAM's policy simulator about
40 cases: the plan role can read the app's state and settings but not write, take the
lock, read items, or read logs; the deploy role can deploy, but cannot read items,
manage users, delete the stores, change its own policies, remove a boundary, or create
a role without the boundary. It prints no account ID.

### Step 5: GitHub environment and secret

The environment `production`: only the `main` branch, and you must approve each deploy.

```sh
me=$(gh api user --jq .id)
gh api -X PUT repos/Rithun-C/tethrix/environments/production --input - <<EOF
{
  "wait_timer": 0,
  "prevent_self_review": false,
  "reviewers": [{"type": "User", "id": ${me}}],
  "deployment_branch_policy": {"protected_branches": false, "custom_branch_policies": true}
}
EOF
gh api -X POST repos/Rithun-C/tethrix/environments/production/deployment-branch-policies \
  -f name=main -f type=branch
```

`prevent_self_review` stays `false`: you are the only reviewer, so with `true` nobody
could approve.

The account ID, as a repository secret. GitHub replaces its value with `***` in every
log line, and does not give it to runs from forks or Dependabot:

```sh
aws sts get-caller-identity --query Account --output text | gh secret set AWS_ACCOUNT_ID
```

Check:

```sh
gh api repos/Rithun-C/tethrix/environments/production \
  --jq '{reviewers: [.protection_rules[] | select(.type=="required_reviewers") | .reviewers[].reviewer.login], branches: .deployment_branch_policy}'
gh api repos/Rithun-C/tethrix/environments/production/deployment-branch-policies --jq '[.branch_policies[].name]'
gh secret list
```

Expected: your login as the reviewer, `custom_branch_policies: true`, `["main"]`, and
`AWS_ACCOUNT_ID` in the secret list.

Allow the AWS credentials action. The repo runs only actions on an allow-list (B1,
`docs/runbooks/repo-and-ci.md` step 8), and anything else stops the workflow before it
starts. Pinning to a full commit SHA stays required, so only the exact commit named in
the workflows can run:

```sh
gh api -X PUT repos/Rithun-C/tethrix/actions/permissions/selected-actions --input - <<'EOF'
{
  "github_owned_allowed": true,
  "verified_allowed": false,
  "patterns_allowed": ["hashicorp/setup-terraform@*", "aws-actions/configure-aws-credentials@*"]
}
EOF
gh api repos/Rithun-C/tethrix/actions/permissions/selected-actions
```

Expected: both patterns in `patterns_allowed`, `verified_allowed: false`. (Added
2026-12-06, after the first `plan.yml` run on #49 stopped with a startup failure.)

Also check that runs from forks still need approval (set in B1, T-028): Settings,
Actions, General, "Fork pull request workflows from outside collaborators": "Require
approval for all external contributors". This is a read-only look.

### Step 6: record it

- "Record" below: date and results of steps 2 to 5.
- `make sweep`: two new roles, four policies and the OIDC provider are IAM, which the
  sweep does not list; nothing new should appear there.
- Tell Claude the results, so pull request 2 (the workflows) can start.

Never paste role ARNs or Terraform outputs into docs: they contain the account ID.

## Problems

| Problem | What to do |
|---|---|
| Step 2 plan wants to change the Lambda image | `TF_VAR_backend_image_tag` is not the running commit. Check the `echo` line |
| Step 2 apply: `NoSuchEntity` for the boundary | Step 1 was not applied, or in another account. Run step 1 first |
| `make ci-role-checks` FAIL lines | Copy the FAIL lines (they show no account ID) to Claude. Do not change the policies by hand |
| `gh api` answers 404 for the environment | `gh auth status`: the token needs the `repo` scope (`gh auth refresh -s repo`) |

## Undo

Only at the very end (O-11), after `infra/app` is destroyed: the boundary cannot be
deleted while the Lambda role still uses it.

1. `terraform -chdir=infra/cicd destroy`
2. `gh api -X DELETE repos/Rithun-C/tethrix/environments/production`
3. `gh secret delete AWS_ACCOUNT_ID`

## Record

| Date | Step | Result |
|---|---|---|
| 2026-12-06 | 1 | `infra/cicd` applied (owner) |
| 2026-12-06 | 2 | Boundary on the Lambda role applied (owner) |
| 2026-12-06 | 3 | First run: 4 `ERROR INVALID_ACTION` (F-030), fixed in #48 and applied again (2 policies really changed; the deploy policies showed as changing only because they read the boundary's ARN, fixed in B6 PR 2). Trust policies: the known warning and suggestion (F-031) |
| 2026-12-06 | 3, 4 | Rerun after #48; `make ci-role-checks`: owner, "all looks good" |
| 2026-12-06 | 5 | Environment `production`: reviewer Rithun-C, custom branch policies, branches `["main"]`; secret `AWS_ACCOUNT_ID` set |
| 2026-12-07 | 5 | `aws-actions/configure-aws-credentials@*` added to the allowed actions (first `plan.yml` run had a startup failure) |
| 2026-12-07 | - | Trust policies changed to GitHub's immutable subjects and applied (F-032); `plan.yml` on #49 then passed with no `AccessDenied` |
| 2026-12-07 | 6 | `oidc-checks` on `main`: deploy role refused outside the environment, plan role allowed, environment waits for approval. On `test/oidc`: deploy role refused, plan role refused, environment refused ("not allowed to deploy to production"). Branch deleted |
