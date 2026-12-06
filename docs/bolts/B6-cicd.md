# Design: bolt B6, CI/CD

- Status: Design approved 2026-12-06 with all recommendations (section 8). Pull request 1
  merged and set up (sections 14, 15). Pull request 2 merged, first pipeline deploy
  passed (sections 16, 17). Pull request 3 merged. Closed and approved by the owner
  2026-12-07 (section 18)
- Tasks: B6-01 to B6-08
- Security requirements: SR-71 (OIDC roles, plan and apply split), SR-82 (scanner
  gates), SR-83 (actions pinned by SHA)
- Threats: T-005, T-008, T-025, plus three new ones (section 10)
- Builds on: B1 (CI checks, branch rule), B3 (manual deploy runbook), ADR-0004 (image
  tagged with the commit ID), ADR-0007 (the React app is inside the image)

## 1. Goal

Today a merge to `main` only runs checks. Deploying is manual: the owner builds and
pushes the image on the laptop, runs `terraform apply`, then `make smoke`
(`docs/runbooks/deploy-manual.md`).

After B6, a merge to `main` deploys by itself, with one human gate:

1. CI checks pass on the merged commit (they already run).
2. GitHub Actions makes a Terraform plan with a read-only role, and shows what will change.
3. The owner reads it and clicks Approve in GitHub.
4. GitHub Actions builds the arm64 image, scans it, pushes it, applies, and runs
   `make smoke`.

GitHub never holds an AWS key. Each run proves who it is to AWS with a short-lived
token (OIDC) and gets credentials that expire within an hour.

The manual runbook stays as the fallback (for example if GitHub is down).

## 2. Words used in this design

| Word | Meaning |
|---|---|
| OIDC federation | AWS trusts tokens signed by GitHub. A workflow run asks GitHub for a token that says "I am repo X, branch Y, environment Z", hands it to AWS STS, and gets temporary credentials for one role. No stored key exists to steal |
| OIDC provider (IAM) | The IAM resource that tells AWS to trust GitHub's tokens (`token.actions.githubusercontent.com`) |
| Subject claim (`sub`) | The part of GitHub's token that says where the run comes from, for example `repo:Rithun-C@141650774/tethrix@1458684613:environment:production` (GitHub adds the numeric IDs of the account and repo). The role's trust policy accepts only exact values |
| GitHub environment | A named deploy target in the repo settings (here `production`) with rules: only the `main` branch, and a required reviewer who must approve each deploy |
| Plan role / deploy role | Two IAM roles. The plan role can only read; the deploy role can change the app's resources, and only a run in the `production` environment can use it |
| Permissions boundary | A ceiling attached to an IAM role. The role can never do more than the boundary allows, whatever its own policies say. Used here so the deploy role cannot create a role more powerful than the app needs |
| Plan fingerprint | A short hash of "which resources change and how" in a plan. The deploy job plans again and stops if its fingerprint differs from the plan the owner approved |
| `workflow_run` | A GitHub trigger: "start this workflow when another workflow finishes". The deploy starts when `static-checks` has passed on `main` |

All go into `docs/glossary.md`.

## 3. What gets built

```mermaid
sequenceDiagram
  autonumber
  participant O as Owner
  participant GH as GitHub Actions
  participant STS as AWS STS
  participant AWS as App resources
  O->>GH: merge pull request to main
  GH->>GH: static-checks (scanners, tests, image scans)
  GH->>STS: plan job: GitHub token (sub = main branch)
  STS-->>GH: plan role credentials (read-only, 1 hour max)
  GH->>AWS: terraform plan (no lock, no writes)
  GH-->>O: summary: what changes, fingerprint
  O->>GH: Approve deployment (environment production)
  GH->>STS: deploy job: GitHub token (sub = environment production)
  STS-->>GH: deploy role credentials
  GH->>AWS: build arm64 image, Trivy, push to ECR
  GH->>AWS: plan again, compare fingerprint, apply
  GH->>AWS: make smoke
  GH-->>O: run green, or red with the failing step
```

### Who can use which role

```mermaid
flowchart LR
  pr[Pull request from the owner's branch] -- "sub: pull_request" --> plan[Plan role<br/>read only]
  main[Run on main] -- "sub: ref main" --> plan
  env[Job in environment production<br/>main only, owner approves] -- "sub: environment production" --> deploy[Deploy role<br/>change app resources]
  fork[Fork, Dependabot, other repo] -. "no token or wrong sub" .-x plan
  fork -.-x deploy
  deploy -- "can only create roles with" --> boundary[Permissions boundary]
```

### What changes where

| Place | Change |
|---|---|
| `infra/cicd/` (new stack, own state key) | OIDC provider, plan role, deploy role, the permissions boundary policy. Applied by the owner on the laptop, never by the pipeline |
| `infra/modules/lambda_container_api/` | The Lambda role gets the permissions boundary |
| `.github/workflows/plan.yml` (new) | Plan on pull requests that touch `app/` or `infra/app/` |
| `.github/workflows/deploy.yml` (new) | Plan, approval, build, push, apply, smoke on `main` |
| GitHub settings | Environment `production` (branch `main`, owner as reviewer), secret `AWS_ACCOUNT_ID`. Set by the owner with `gh` commands from the runbook |
| `docs/runbooks/` | `cicd-setup.md` (once), `rollback.md` (B6-07); `deploy-manual.md` becomes the fallback |

## 4. Design by task

### B6-01: OIDC provider and roles, subjects pinned (`infra/cicd/`)

A separate stack, because a pipeline must never be able to change its own permissions.
If the roles lived in `infra/app/`, the deploy role would apply changes to itself.

- OIDC provider for `token.actions.githubusercontent.com`, audience `sts.amazonaws.com`.
- Plan role trust: `aud = sts.amazonaws.com` and `sub` exactly one of
  `repo:Rithun-C@141650774/tethrix@1458684613:pull_request` or `repo:Rithun-C@141650774/tethrix@1458684613:ref:refs/heads/main`
  (immutable subjects, see section 16).
- Deploy role trust: `sub` exactly `repo:Rithun-C@141650774/tethrix@1458684613:environment:production`.
  The environment only accepts the `main` branch and needs the owner's approval, so
  three things must all hold: this repo, `main`, approved.
- Maximum session 1 hour.

The repo name is already public; it is not a secret. The account ID never appears in
code: the workflows read it from the secret `AWS_ACCOUNT_ID`, and GitHub replaces a
secret's value with `***` in every log line.

### B6-02: Separate plan and deploy roles

Plan role, read only:
- State: `s3:GetObject` on `app/terraform.tfstate`, `s3:ListBucket` on that prefix.
  Plans run with `-lock=false`, so the role never writes.
- Read the app's resources: `Describe*`, `Get*`, `List*` for Lambda, API Gateway, IAM
  (roles named `productivity-app-*` only), ECR, CloudWatch Logs, Cognito, Route 53, ACM.
- DynamoDB: only `DescribeTable`, `DescribeContinuousBackups`, `DescribeTimeToLive`,
  `ListTagsOfResource`. Never `GetItem`, `Query` or `Scan`: the plan role must not read
  anyone's journal. This is why AWS's managed `ReadOnlyAccess` is not used: it can read
  every item in every table and every object in every bucket.

Deploy role, write, scoped:
- State: read and write `app/terraform.tfstate` and its lock file only.
- ECR: push to the app's repository only.
- Lambda, API Gateway, CloudWatch Logs, DynamoDB table settings, Cognito pool settings,
  Route 53 records in the app's zone, ACM: the actions Terraform needs, limited to the
  app's resources by name or ARN where AWS supports it.
- IAM: create and change roles named `productivity-app-*` only when they carry the
  boundary (`iam:PermissionsBoundary` condition). Explicitly denied: removing a
  boundary, changing the boundary policy, and touching the two CI roles.
  `iam:PassRole` only for the Lambda role, only to `lambda.amazonaws.com`.
- Explicitly denied: Cognito user actions (`AdminCreateUser`, `AdminGetUser` and the
  rest). Accounts stay the owner's job (`make user-create`).
- DynamoDB item actions: not granted.

Some read and list actions in AWS do not support naming a resource (for example
`ecr:GetAuthorizationToken`, `acm:ListCertificates`, `apigateway:GET` on lists). Those
need `"Resource": "*"`. The project rule says no `*` without an ADR, so ADR-0008 lists
each one and why.

The boundary (`productivity-app-workload-boundary`) is the most the app's own roles may
ever do: write their own logs, use the app's table, nothing in IAM. The Lambda role
already fits under it; adding it changes nothing it can do today.

### B6-03: Plan on pull requests and on main (`plan.yml`, first job of `deploy.yml`)

- On pull requests that touch `app/` or `infra/app/`, from the owner's own branches.
  Skipped for Dependabot and forks: they get no OIDC token anyway, and skipping makes
  that explicit.
- The plan is never posted as a comment and never uploaded as a file. A plan file holds
  state values, and in a public repo comments and artifacts are readable by anyone.
- The job summary shows only the list of changed resources with their action (create,
  update, replace, destroy) and the fingerprint. The full plan is in the log, with the
  account ID masked.
- A destroy or replace of the table, the ECR repository, the user pool or the zone is
  printed as a warning at the top of the summary.
- Informational: not part of `all-checks`, so the branch rule does not change.

### B6-04: Gated apply and smoke (`deploy.yml`)

The task said "frontend sync, CloudFront invalidation". Since ADR-0007 there is no
frontend bucket and no CloudFront: the React app is built into the image. The task is
reworded to "Gated apply and smoke test".

- Trigger: `workflow_run` when `static-checks` finishes on `main` after a push, and only
  if it passed. Also `workflow_dispatch` (start by hand) for a redeploy or rollback.
- Skips the deploy when nothing under `app/` or `infra/app/` changed since the commit
  that is running now (read from the Lambda function). A docs-only merge does not build
  a new image or use up one of the three image slots in ECR.
- Plan job (plan role), then deploy job (environment `production`, deploy role). The
  approval sits between them.
- The deploy job runs on GitHub's arm64 runner (`ubuntu-24.04-arm`), so the arm64 image
  builds natively, as on the owner's Mac.
- Steps: build the image with the React files inside (same `make` targets as the
  laptop), Trivy scan of the exact image, push, plan again, compare the fingerprint,
  apply that plan, `make smoke`.
- One deploy at a time (`concurrency`, never cancelled halfway).
- Smoke fails: the run goes red. No automatic rollback (decision 6); the rollback
  runbook says what to do.

### B6-05: All scanner gates in CI

Already true since B1 and B2: every scanner, test and image scan runs in
`static-checks`, and `all-checks` is required on `main`. B6 adds two things: the deploy
starts only after `static-checks` passed on that exact commit, and the image is scanned
again just before it is pushed.

### B6-06: Actions pinned by SHA, minimal token permissions

Already true for `static-checks.yml`. The new workflows follow the same rules:
- Each job asks only for what it needs: `contents: read` everywhere, `id-token: write`
  only in the jobs that talk to AWS.
- New actions (`aws-actions/configure-aws-credentials`) pinned by commit SHA, at a
  release at least 14 days old.
- `pull_request`, never `pull_request_target`.

### B6-07: Rollback runbook (`docs/runbooks/rollback.md`)

- Normal way: `git revert` the bad merge in a pull request. The pipeline deploys the
  revert like any change, and `main` stays the truth of what runs.
- Fast way: start `deploy.yml` by hand with the commit ID of an earlier image still in
  ECR (the last three are kept). The plan and approval still apply.
- What cannot be rolled back this way: data changes, and resources Terraform destroyed.
  DynamoDB point-in-time recovery (on since B3) is the answer for data.
- A drill: deploy a harmless change, roll it back both ways, record the times.

### B6-08: Theory note `docs/theory/oidc-and-deployments.md`

OIDC federation and why it beats access keys; the `sub` claim and what a loose one
(`repo:*`) allows; deployment strategies (all-at-once, blue/green, canary with Lambda
aliases and CodeDeploy) and why this project uses all-at-once; AWS CodePipeline,
CodeBuild and CodeDeploy compared with GitHub Actions. Questions at the end.

## 5. GitHub settings (owner, once, with `gh`)

| Setting | Value | Why |
|---|---|---|
| Environment `production` | Deployment branches: `main` only | A run from any other branch cannot get the deploy role |
| Required reviewer | The owner | Nothing reaches AWS without a click |
| Secret `AWS_ACCOUNT_ID` | The account ID | Builds role ARNs and the state bucket name; masked in logs |
| Actions setting | "Require approval for all outside collaborators" (fork runs) | Belt and braces for a public repo |

## 6. Negative tests (the owner runs them after setup)

| Test | Expected |
|---|---|
| `aws iam simulate-principal-policy` on the plan role for `dynamodb:Scan`, `s3:PutObject` on state, `lambda:UpdateFunctionCode` | All `implicitDeny` |
| Simulate the deploy role for `iam:CreateRole` without the boundary, `iam:DeleteRolePermissionsBoundary`, `cognito-idp:AdminCreateUser`, `dynamodb:Scan` | All denied |
| A test branch with a job that asks for the deploy role without the environment | STS refuses: `Not authorized to perform sts:AssumeRoleWithWebIdentity` |
| A run on a non-`main` branch that names `environment: production` | GitHub refuses before the job starts |
| `aws accessanalyzer validate-policy` on every new policy | No errors or security warnings |
| The deploy run's log searched for the account ID | Not found (only `***`) |

## 7. Changes to existing files

- `docs/runbooks/deploy-manual.md`: "Fallback when the pipeline cannot run".
- `tracker`: B6-04 reworded; B6-05 and B6-06 noted as mostly done in B1 and B2.
- ADR-0004 (image tag is the commit ID): unchanged, the pipeline uses the same tag.
- ADR-0008 (new): CI/CD with GitHub OIDC, two roles, boundary, and every `*` listed.

## 8. Decisions (owner, 2026-12-06: all recommendations approved)

| # | Question | Recommendation | Other option |
|---|---|---|---|
| 1 | Where the CI roles live | New stack `infra/cicd/`, applied only by the owner, so the pipeline cannot change its own permissions | In `infra/bootstrap/` (also owner-only, but mixes account settings with CI) |
| 2 | Plan on pull requests | Yes, owner's branches only, summary in the job summary, nothing posted as a comment | Plan only on `main` (simpler; you see the plan later) |
| 3 | When a deploy starts | Automatically after checks pass on `main`, then it waits for your approval | Only when you start it by hand |
| 4 | How the approved plan reaches the apply | The deploy job plans again and refuses if the fingerprint differs | Pass the plan file between jobs (it would be a downloadable file in a public repo) or apply without a first look |
| 5 | Deploy role guard for IAM | Permissions boundary on every role it may create or change | Name-scoped IAM only (simpler, but the deploy role could give the Lambda role admin rights) |
| 6 | Smoke fails after apply | Run goes red, you roll back with the runbook | Automatic rollback to the previous image (more moving parts; Lambda aliases and CodeDeploy are covered as theory) |
| 7 | Pull requests | Three: (1) `infra/cicd/` + boundary + ADR-0008 + setup runbook; (2) the two workflows; (3) rollback runbook, theory, closing | Two (1 and 2 together) |

## 9. Cost

0 USD extra. IAM roles, the OIDC provider and STS calls are free. GitHub Actions is
free for public repos, including the arm64 runner. ECR storage does not grow: still
three images, and docs-only merges do not build one. CloudTrail records the role use as
management events, which are free. Free plan check: IAM and STS are core services,
available on every plan. Cost Log row: "B6: no change".

## 10. Threat model changes

| Threat | Change |
|---|---|
| T-005 Another repo or branch assumes the deploy role | Done when the negative tests pass: exact `sub`, environment limited to `main` |
| T-025 Deploy role does more than deploy | Done when the simulations pass: split roles, scoped actions, boundary, no item access |
| T-008 Supply chain | Image scanned again right before push; new actions pinned by SHA |
| T-044 (new) Code in a pull request runs with plan role credentials | Owner's branches only; the plan role reads configuration and state, never data; no writes |
| T-045 (new) Account ID or state values leak through public logs, comments or artifacts | Account ID only as a masked secret; no plan comments; no plan artifacts; a check of the first deploy log |
| T-046 (new) The pipeline raises its own permissions | CI roles in a separate stack it cannot apply; boundary on every role it creates; explicit denies on the CI roles and the boundary |

## 11. Order of work

```mermaid
flowchart LR
  A[Approve design] --> P1[PR 1: infra/cicd, boundary, ADR-0008, setup runbook]
  P1 --> S[Owner: apply infra/cicd and infra/app, GitHub settings, negative tests]
  S --> P2[PR 2: plan.yml and deploy.yml]
  P2 --> D[First pipeline deploy, owner approves, smoke]
  D --> P3[PR 3: rollback runbook + drill, theory, closing]
  P3 --> Close[Owner approves: B6 closed]
```

## 12. Done when

- A merge to `main` deploys through the pipeline after the owner's approval, and smoke
  passes in the run.
- Every negative test in section 6 behaves as expected.
- The rollback drill worked both ways.
- No AWS key exists anywhere in GitHub; the account ID is not in any log.
- ADR-0008, threat model, findings log, glossary, runbooks, deploy record, Cost Log,
  tracker and `CLAUDE.md` updated. B6-08 theory note with questions.
- Journal entry (owner).

## 13. Risks to check during the build

- The deploy role's policy is the hardest part: too narrow and the first apply fails
  halfway; too wide and T-025 is not met. The build starts from the actions Terraform
  actually calls (CloudTrail from the last manual apply shows them) and the first
  pipeline apply is a no-change plan.
- The scanner images in `tools/versions.env` must have arm64 variants for the arm64
  runner. If one does not, that step runs in a separate x86 job.
- `workflow_run` runs the workflow file from `main`, not from the pull request. That is
  the safe behaviour, but it means a change to `deploy.yml` takes effect only after it
  is merged.
- GitHub's `sub` could have used only names, so a renamed account's old name could be
  taken. Resolved: this repo uses immutable subjects with numeric IDs (section 16, F-032).
- Approving your own deployment is allowed by default for a single-person repo; "prevent
  self-review" must stay off, or nobody could approve.

## 14. Build notes: pull request 1, roles and boundary (2026-12-06)

Branch `b6/roles`. Nothing applied: Claude has no AWS access.

### Files written

- `infra/cicd/` (new stack): OIDC provider, plan role, deploy role, the workload
  boundary, three managed policies, offline tests in `tests/policies.tftest.hcl`,
  README.
- `infra/modules/lambda_container_api/`: required input `permissions_boundary_arn`; the
  role carries it. `infra/app/lambda.tf` passes the boundary's ARN.
- `scripts/ci-role-checks.sh` and `make ci-role-checks` (owner, AWS): 40 policy
  simulator cases, allowed and denied.
- `make test-infra` (in `make check` and in the CI terraform job).
- ADR-0008, `docs/runbooks/cicd-setup.md`, threat model (T-005, T-025 in progress;
  T-044 to T-046 added), glossary ("CI/CD terms"), tracker.

### Results

- `make check` passes. checkov: no new skips. Semgrep, Trivy, tflint: no findings.
- `make test-infra`: 1 run, 9 assertions, passes. Proved by planting three mistakes, one
  at a time: `dynamodb:Scan` in the read policy, a `repo:...:*` deploy trust, and the
  boundary condition removed. Each failed the test with its own message.
- Semgrep (`aws-provider-static-credentials`) caught placeholder keys written in the
  test's provider block. Fixed rather than ignored: `make test-infra` now passes them
  through the environment and clears `AWS_PROFILE`, so the file holds no key-shaped
  value and a real laptop login is never used.
- Policy sizes (characters without spaces, limit 6,144 each): read 3,954, deploy write
  4,883, guardrails 952, boundary 672.

### What differs from the design

- Managed policies instead of inline ones. The deploy role's inline policy measured
  9,673 of the 10,240 characters a role's inline policies may hold together, with more
  bolts still to add. Three managed policies (6,144 each) leave room, and the read
  policy is now written once and attached to both roles.
- The deploy role is narrower than "the actions Terraform needs": it cannot create or
  delete the table, image repository, user pool, zone or certificate, attach managed
  policies, or change a role's trust policy. Those are rare, owner-only changes (ADR-0008).
  A plan that needs them fails in the pipeline, and the owner applies it locally.
- CI roles and policies live under the IAM path `/ci/`, so the app-role pattern
  `role/productivity-app-*` can never match them, and one deny covers all of them.
- Added `make test-infra` and `make ci-role-checks`, which the design did not name. The
  first checks the policies offline on every pull request; the second checks the applied
  roles for real.
- The plan role may list the state bucket's key names (`ListBucket` without a prefix
  condition): Terraform lists them at init to find workspaces. It can read only the
  app's state file.

### Not checked, because Claude has no AWS access

- Whether the read policy covers every call `terraform plan` makes. Built from the
  resources in `infra/app` and the provider's documented reads; the first CI plan (PR 2)
  is the real test. An `AccessDenied` there names the missing action, which is then added
  here (owner applies).
- Access Analyzer's view of the policies (runbook step 3) and the simulator cases
  (step 4).

### Next

Owner: merge, then `docs/runbooks/cicd-setup.md` steps 1 to 6, and report the results.
Then pull request 2: `plan.yml` and `deploy.yml`.

## 15. Setup, first results (2026-12-06)

- The owner merged #47 and ran the setup runbook to step 3.
- Access Analyzer found `dynamodb:TransactGetItems` and `dynamodb:TransactWriteItems`
  in the read policy and the boundary: not IAM actions, so IAM ignored them (F-030). No
  other tool had caught it: checkov, tflint and Trivy check structure, not IAM's action
  list. Fixed on branch `b6/fix-actions`, with a `make test-infra` assertion so they
  cannot come back.
- Both trust policies got the expected warning and suggestion (F-031, accepted, reasons
  in the runbook's step 3).
- Next for the owner: merge, apply `infra/cicd` again (2 policies updated in place),
  rerun step 3 (expect `[]` and the known trust lines), then steps 4 to 6.
- Owner finished the setup 2026-12-06: `infra/cicd` applied again after #48, step 3
  clean apart from F-031, `make ci-role-checks` all PASS ("all looks good"), environment
  `production` (reviewer Rithun-C, `main` only) and secret `AWS_ACCOUNT_ID` set.

## 16. Build notes: pull request 2, workflows (2026-12-06)

Branch `b6/workflows`. Nothing deployed.

### Files written

- `.github/workflows/plan.yml`: plan for the owner's pull requests that touch `app/`,
  `infra/app/` or `infra/modules/`; plan role; summary only.
- `.github/workflows/deploy.yml`: `plan` (plan role, decides what to deploy) ->
  `deploy` (environment `production`, arm64 runner, deploy role: `make push-backend`,
  plan again with `--expect`, apply) -> `smoke` (plan role, `make smoke`). Starts after
  static-checks passes on a push to main, or by hand with an optional `image_tag` for
  rollback.
- `.github/workflows/oidc-checks.yml`: the trust negative tests of section 6, started by
  hand on main and on a test branch.
- `scripts/ci-terraform.sh`: `init` (bucket name from the secret) and `plan` (summary
  table, fingerprint, `--lock`, `--expect`).
- `docs/runbooks/deploy-pipeline.md`: approving, reading the summary, failures, trust
  checks, first pipeline deploy.
- `infra/cicd`: the policies build the boundary's and the GitHub provider's ARNs from
  their names (`locals.tf`), so a change to the boundary no longer makes the deploy
  policies show as "known after apply". The roles `depends_on` the provider.
- Provider lock files of every stack now hold hashes for `darwin_arm64`, `linux_amd64`
  and `linux_arm64`. Without them, `terraform init` on a Linux runner adds its own hash,
  the tree is no longer clean, and `make push-backend` refuses to run.

### Pinned versions

- `aws-actions/configure-aws-credentials` v6.3.0 (2026-09-15), commit
  `e1253824e5c10ff9df46874f81ed3ec929e19cfd`. v6.3.1 (2026-11-25) and v6.3.2 are younger
  than 14 days.
- Every AWS step: `mask-aws-account-id: true`, `allowed-account-ids` set to the secret
  (the action refuses any other account), `role-skip-session-tagging: true` (the trust
  policies allow only `sts:AssumeRoleWithWebIdentity`, not `sts:TagSession`), sessions
  of 15 minutes for the plan role and 60 for the deploy role.

### What differs from the design

- Smoke runs in its own job on an x86 runner with the plan role, not in the deploy job.
  It only reads outputs and sends HTTP requests, so it does not need write rights, and
  the x86 image has `dig` and `host`, which `smoke.sh` uses.
- The "skip docs-only merges" check compares with the commit that is running in Lambda
  now, so two quick merges are compared with what is really deployed, not with the
  previous merge.
- `oidc-checks.yml` added: section 6 described the trust tests, this makes them a
  button.
- Semgrep (`workflow-run-target-code-checkout`) flagged the first draft, which checked
  out `workflow_run.head_sha`. Checking out a commit named by the triggering event is the
  "pwn request" pattern. The job condition already required a push to main, but a fork's
  branch can be called `main`, so the pattern is gone: the plan job checks out
  `github.sha` (main as it is now) and deploys only if that is exactly the commit that
  static-checks passed; otherwise a newer run deploys it. The triggering run must also
  come from this repository.

### First run

- `plan.yml` on #49 stopped with a startup failure: the repo allows only listed actions
  (B1), and `aws-actions/configure-aws-credentials` was not on the list. Added to the
  setup runbook's step 5 and to `docs/runbooks/repo-and-ci.md`; the owner adds it.
- Second run (2026-12-07): the action started, and AWS refused the plan role. GitHub
  uses "immutable subjects" for this repo: the token's `sub` is
  `repo:Rithun-C@141650774/tethrix@1458684613:pull_request`, with the numeric IDs of
  the account and the repo, not `repo:Rithun-C/tethrix:pull_request`. The trust
  policies now use that prefix (variable `github_subject_prefix`). This also closes the
  "renamed account" risk of section 13. The owner applies `infra/cicd` (2 trust
  policies change). F-032.

### Not checked, because Claude has no AWS access

- Everything that needs AWS: the first real plan in CI (does the read policy cover every
  call?), the arm64 build on GitHub's runner, the apply with the deploy policy. The
  first deploy is the test; failures name the missing action.
- Answered by the first deploy (section 17): the read policy covered every plan call,
  the arm64 build worked, and the deploy policy was enough for the apply.

## 17. Results and pull request 3, closing (2026-12-07)

### Results on AWS

| Check | Result |
|---|---|
| `plan.yml` on #49 | Passed after F-032: one change (Lambda image), fingerprint `e2002af751baa0ca`, no `AccessDenied` |
| First pipeline deploy, run 47687629148, `4a4c322` | plan (x86, plan role) -> owner approved -> deploy on `ubuntu-24.04-arm`: build, Trivy clean, push, plan again with the same fingerprint, 1 changed -> smoke 29 passed, 0 failed |
| `oidc-checks` on `main` | Deploy role refused outside the environment; plan role allowed; environment waited for approval |
| `oidc-checks` on `test/oidc` | Deploy role refused; plan role refused; environment refused at once ("not allowed to deploy to production") |
| Account ID in logs | No 12-digit number in any job log; ARNs show `***` |
| Long-lived AWS keys in GitHub | None (only the `AWS_ACCOUNT_ID` secret) |

### Files written

- `docs/runbooks/rollback.md` (B6-07): which way to use (Mermaid decision), revert, older
  image by hand, what a rollback cannot undo, fallback to the manual runbook, the drill.
- `docs/theory/oidc-and-deployments.md` (B6-08): access keys vs OIDC, the `sub` claim
  and immutable subjects, two roles and the boundary, deployment strategies (Lambda
  canary with aliases and CodeDeploy), AWS Code* services, roll back or forward; 10
  questions.
- `docs/runbooks/deploy-pipeline.md`: approving is the owner's click on the page (the API
  could approve; the earlier text said it could not).
- Deploy record, setup record, threat model (T-005, T-025, T-044 to T-046 Done; T-008
  extended), glossary, tracker, `CLAUDE.md`.

### Still open before B6 closes

- The rollback drill (`docs/runbooks/rollback.md`, "The drill"): Claude prepares the
  harmless change, the owner runs both ways and records the times.
- Owner: theory answers, journal entry, Cost Log balances, approval.

## 18. Closing (2026-12-07)

- Drill: the drill change (#51) deployed in 4 min 10 s; the revert (#52) rolled it back
  through the pipeline in 5 min 16 s, smoke passed both times. #50 (docs only) stopped
  after the plan job with "Nothing to deploy", so the skip path works too.
- The owner closed B6 with the fast-way drill not yet done.
- Carried over as owner tasks: the fast-way drill (`docs/runbooks/rollback.md`, step 3
  note), answers to the theory questions (`docs/theory/oidc-and-deployments.md`
  section 9), the B6 journal entry (plus B1 to B5), Cost Log balances.
