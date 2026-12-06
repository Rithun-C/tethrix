# ADR-0008: CI/CD with GitHub OIDC, a plan role, a deploy role and a boundary

- Status: Accepted 2026-12-06 (B6 design approved with all recommendations)
- Date: 2026-12-06
- Tasks: B6-01, B6-02
- Requirements: SR-71, SR-82, SR-83. Threats: T-005, T-025, T-044, T-045, T-046

## Context

Deploys are manual (`docs/runbooks/deploy-manual.md`). B6 lets GitHub Actions deploy
after the owner approves. GitHub needs some way to act in AWS, and the repo is public:
anyone can read the workflows and their logs, and anyone can open a pull request.

Constraints:

- No long-lived AWS keys anywhere (project rule, SR-71).
- No `"Resource": "*"` in an IAM policy unless an ADR names it (project rule).
- The pipeline must not be able to change its own permissions, read users' data, or
  manage user accounts.
- The account ID must never appear in the repo or in public logs.
- Free plan: IAM and STS only, no paid services.

## Options

### How GitHub gets AWS credentials

- A. An IAM user's access key stored as a GitHub secret. For: simple. Against: a key
  that lives forever; if it leaks (log, fork, compromised action) it works until someone
  notices; it would also break the rule of ADR-0005 (no access keys).
- B. OIDC federation. For: no stored key; each run gets credentials for at most one
  hour; the trust policy can say exactly which repo, branch or environment. Against:
  more to set up and understand. Cost: free.

### How many roles

- A. One role for plan and apply. Against: every pull request plan would hold write
  rights.
- B. A read-only plan role and a deploy role that only an approved run on `main` can
  use. For: pull requests can never write. Chosen.

### Where the roles live

- A. In `infra/app/`. Against: the deploy role would apply changes to its own policy.
- B. In `infra/bootstrap/`. For: owner-only already. Against: mixes account settings
  with CI.
- C. A new stack `infra/cicd/`, applied only by the owner. Chosen (B6 decision 1).

### How to stop the deploy role from creating a powerful role

- A. Allow IAM only on roles named `productivity-app-*`. Against: it could still put an
  admin policy on the Lambda role and then deploy code that uses it.
- B. A permissions boundary: the deploy role may create or change app roles only if they
  carry the boundary, and the boundary allows only the app's logs and table. Chosen
  (B6 decision 5).

## Decision

OIDC federation with two roles in `infra/cicd/`, and a permissions boundary on every
role the pipeline may create or change.

Trust (exact `StringEquals`, never `StringLike`):

| Role | `sub` accepted |
|---|---|
| `ci/productivity-app-ci-plan` | `repo:Rithun-C@141650774/tethrix@1458684613:pull_request`, `repo:Rithun-C@141650774/tethrix@1458684613:ref:refs/heads/main` |
| `ci/productivity-app-ci-deploy` | `repo:Rithun-C@141650774/tethrix@1458684613:environment:production` |

Both pin `aud = sts.amazonaws.com` and allow sessions of at most one hour. The GitHub
environment `production` accepts only `main` and needs the owner's approval.

Permissions, as three managed policies under the path `/ci/`:

| Policy | Attached to | What it allows |
|---|---|---|
| `productivity-app-ci-read` | both | Read the app's state file and the settings of the app's resources; explicit denies on items, user accounts and other state files |
| `productivity-app-ci-deploy-write` | deploy | Push the image; update the function, API, logs, table settings, pool settings, records for the app's name; create or change app roles only with the boundary |
| `productivity-app-ci-deploy-guardrails` | deploy | Explicit denies: deleting the table, repository, pool, zone or certificate; any IAM action on `/ci/` roles and policies, the boundary or the OIDC provider; removing any boundary |

Managed rather than inline: a role's inline policies share one 10,240-character limit,
and the deploy permissions measured 9,673. Managed policies have 6,144 each, can be
shared, and keep versions.

What the deploy role deliberately cannot do: create or delete the table, image
repository, user pool, zone or certificate; attach managed policies; change a role's
trust policy. Those are the owner's job, as a local apply with admin, or by widening the
policy here first. A later bolt that adds a new kind of resource (S3 attachments,
EventBridge Scheduler) also widens the policies here, reviewed like any change.

### Every `"Resource": "*"` and action wildcard

AWS does not support naming a resource for these actions, so `*` is the only option:

| Action | Role | Why it is acceptable |
|---|---|---|
| `ecr:GetAuthorizationToken` | deploy | Returns a registry login only; what may be pushed is limited to the app's repository |
| `cognito-idp:DescribeUserPoolDomain` | both | Reads a domain's settings, no users |
| `logs:CreateLogDelivery`, `GetLogDelivery`, `UpdateLogDelivery`, `DeleteLogDelivery`, `ListLogDeliveries`, `PutResourcePolicy`, `DescribeResourcePolicies` | deploy | How API Gateway's access logs are switched on; AWS documents them as needing `*` |
| `iam:DeleteRolePermissionsBoundary` | deploy, as a Deny | A deny on `*` only takes rights away |

Resources with an ID that AWS picks at creation are matched by type within the account
and region: `userpool/*`, `certificate/*`, `hostedzone/*`, `/apis/*`. The account has
only the app's pool, certificate, zone and API, and DNS changes are further limited to
the app's name by a condition.

Action prefixes appear only for reading named resources: `lambda:Get*` and
`lambda:List*` on the app's function, `dynamodb:Describe*` on the app's table (Describe
never returns items). Never `dynamodb:Get*` or `s3:Get*`, where Get means reading data.

`make test-infra` checks all of this offline on every pull request: sizes, exact trust,
no item access, `*` only for the actions above, the boundary condition, and the denies.

## Consequences

- No AWS key exists in GitHub. A leaked token is worth one hour at most and only from
  this repo's runs.
- Pull requests can plan but never change anything. Only an approved run on `main`
  deploys.
- The deploy role can still change what runs, because it ships the code. That is
  covered by review and the owner's approval of each deploy, not by IAM.
- Adding a new kind of AWS resource to the app now has two steps: widen the CI policies
  in `infra/cicd/` (owner applies), then the pipeline can manage it.
- The first apply of `infra/app/` after this change must be done by the owner, because
  it adds the boundary to the Lambda role (`docs/runbooks/cicd-setup.md`).
- GitHub gives this repo "immutable subjects": the owner and repository in `sub` carry
  their numeric IDs (`Rithun-C@141650774/tethrix@1458684613`). If the account were
  renamed and someone registered the old name, their tokens would still not match.
  Found 2026-12-07 when the first plan was refused (F-032); the IDs are public, not
  secrets. `gh api repos/Rithun-C/tethrix/actions/oidc/customization/sub` shows the format.

## What I learned

(Owner's words, written at the end of B6.)
