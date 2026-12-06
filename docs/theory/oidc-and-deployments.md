# OIDC federation, deployment strategies and AWS's own CI/CD services

- Task: B6-08
- Goes with: ADR-0008, `docs/bolts/B6-cicd.md`, `infra/cicd/`,
  `.github/workflows/deploy.yml`, `docs/runbooks/deploy-pipeline.md`,
  `docs/runbooks/rollback.md`

This note explains how GitHub gets into AWS without a key, why the exact wording of one
token field decides who can deploy, which ways of releasing a new version exist, and
how AWS's own pipeline services compare with GitHub Actions. Every part points at the
code that does it.

## 1. The problem with access keys

The old way to let CI deploy: create an IAM user, make an access key, store it as a
GitHub secret. That key:

- never expires unless someone rotates it, so a key copied once works for years;
- works from anywhere, not just from GitHub;
- is a single secret that any workflow with access to secrets can read, including one a
  stranger changed in a pull request if the workflow is set up carelessly;
- leaves CloudTrail showing "the CI user did it", with no hint of which run.

Leaked CI keys are one of the most common ways AWS accounts get taken over. The rule
from ADR-0005 (no access keys for humans) applies to machines too.

## 2. How OIDC federation works

Federation means "AWS trusts someone else to say who you are". OpenID Connect (OIDC,
from B4) is the format. Here GitHub is the one vouching, and the thing being vouched for
is a workflow run, not a person.

```mermaid
sequenceDiagram
  autonumber
  participant J as Job on a GitHub runner
  participant G as GitHub OIDC issuer
  participant S as AWS STS
  participant I as IAM role trust policy
  J->>G: give me a token (needs permission id-token: write)
  G-->>J: signed JWT: iss, aud, sub, repository, ref, environment, ...
  J->>S: AssumeRoleWithWebIdentity(role ARN, token)
  S->>S: check the signature against GitHub's public keys
  S->>I: do iss, aud and sub match the conditions?
  I-->>S: yes
  S-->>J: temporary keys, valid 15 to 60 minutes
  J->>J: terraform, aws, docker use them; GitHub deletes the runner after the job
```

What makes this better than a key:

| | Access key | OIDC |
|---|---|---|
| Lifetime | Until rotated | 15 min (plan role) or 60 min (deploy role) in this project |
| Where it works | Anywhere | Only a run whose token matches the trust policy |
| Stored secret | The key | None. `AWS_ACCOUNT_ID` is a secret only to keep it out of public logs |
| CloudTrail | "ci-user" | The role session name, which we set to the run ID (`deploy-<run id>`) |

The pieces in this repo:

- `infra/cicd/oidc.tf`: the IAM OIDC provider for `token.actions.githubusercontent.com`.
  It tells AWS to accept tokens from that issuer.
- `infra/cicd/plan_role.tf`, `deploy_role.tf`: the roles, each with a trust policy.
- `aws-actions/configure-aws-credentials` in every workflow: steps 1 to 7 above.

## 3. The `sub` claim decides who gets in

The issuer and audience are the same for every repository on GitHub. Anyone can create
a repo and get a token from the same issuer with `aud = sts.amazonaws.com`. So the only
thing standing between your role and every other GitHub user is the `sub` condition.

GitHub builds `sub` from where the run comes from:

| Run | `sub` |
|---|---|
| Push to `main` | `repo:<owner>/<repo>:ref:refs/heads/main` |
| Pull request | `repo:<owner>/<repo>:pull_request` |
| Job in environment `production` | `repo:<owner>/<repo>:environment:production` |

What a loose condition allows:

| Trust condition | Who can assume the role |
|---|---|
| No `sub` condition at all | Every workflow in every repository on GitHub |
| `StringLike repo:*` | The same |
| `StringLike repo:Rithun-C/*` | Every repo in the account, including one created tomorrow |
| `StringLike repo:Rithun-C/tethrix:*` | Every branch and every pull request of this repo |
| `StringEquals repo:...:environment:production` (ours) | Only a job in the `production` environment, which GitHub allows only on `main`, after the owner approves |

The environment subject is the strongest because two separate systems must agree: AWS
checks the token, and GitHub decides when to issue a token with that subject (only after
the approval and the branch rule pass). `oidc-checks.yml` tests exactly this.

### Immutable subjects (what we found, F-032)

Names can change. If the account `Rithun-C` were renamed and someone registered the old
name, a name-based `sub` would match their repo. GitHub now offers "immutable subjects"
that include the numeric IDs: `repo:Rithun-C@141650774/tethrix@1458684613:...`. This
repo uses them, which is why the first plan was refused until the trust policies were
changed. The IDs are public (anyone can read them from GitHub's API); they are not
secrets. They work because a new account with the same name gets a different ID.

## 4. Two roles and a ceiling

The trust policy says who may become the role. The permission policies say what the
role may then do. B6 uses both, plus a ceiling:

```mermaid
flowchart LR
  PR[Pull request run] -->|sub: pull_request| P[plan role: read only]
  M[Push to main] -->|sub: ref main| P
  E[Job in environment production, approved] -->|sub: environment production| D[deploy role: push, apply]
  D -->|may create or change only roles that carry| B[workload boundary]
  B --> L[Lambda role]
```

- The plan role cannot write anything and cannot take the state lock.
- The deploy role can do what `apply` needs for this app and nothing on the CI roles
  themselves. Any role it creates must carry the boundary, so it cannot make itself an
  admin role and step into it (T-046).

## 5. Deployment strategies

A deployment strategy is how the new version replaces the old one.

| Strategy | How | Good for | Cost of a bad release |
|---|---|---|---|
| All at once | Every request goes to the new version from one moment on | Small apps, one environment | Everyone sees the bug until rollback |
| Rolling | Servers are replaced a few at a time | Fleets of servers or containers (EC2, ECS) | Some users see the bug while it rolls |
| Blue/green | The new version (green) runs beside the old (blue); traffic switches over in one step, and back in one step | When rollback must be instant | Everyone sees it after the switch, but switching back is seconds |
| Canary | A small share of traffic (say 10 %) goes to the new version first; the rest follows if alarms stay quiet | Many users, good alarms | Only the canary share sees the bug |
| Linear | Like canary, in equal steps (10 % every minute) | The same | Grows with each step |

### How Lambda does canary

Lambda has versions (a frozen copy of code plus settings, numbered) and aliases (a name
such as `live` that points at a version). An alias can split traffic between two
versions by weight. AWS CodeDeploy can move that weight step by step and roll back by
itself when a CloudWatch alarm fires.

```mermaid
flowchart LR
  API[API Gateway] --> A[alias live]
  A -- 90% --> V1[version 7: old]
  A -- 10% --> V2[version 8: new]
  CW[CloudWatch alarm: errors] -. fires .-> CD[CodeDeploy]
  CD -. moves weight back to 100% old .-> A
```

### Why this project uses all at once

- One user (the owner) and a handful of test users. A 10 % canary would be zero or one
  person.
- A canary is only as good as its alarms, and alarms on Free plan traffic would never
  have enough requests to fire with confidence.
- Smoke tests right after the apply catch the obvious breaks, and the fast rollback
  takes a couple of minutes (`docs/runbooks/rollback.md`).
- Versions and aliases would add moving parts to the Terraform and the IAM policies for
  little gain. Worth learning, not worth running here.

What we do get from the same ideas: every image is immutable and tagged with its commit
(ECR `IMMUTABLE` tags), so "the old version" is always one exact thing, and the fast
rollback is a small step towards blue/green: the old image is still there to go back to.

## 6. AWS's own CI/CD services

| Service | What it does | GitHub equivalent | Price shape (check the pricing page; prices change) |
|---|---|---|---|
| CodePipeline | Connects stages: source, build, approval, deploy | A workflow file with jobs | Per pipeline or per action minute, with a small free monthly allowance |
| CodeBuild | Runs build commands in a container AWS starts for you | A job on a runner | Per build minute, with a small free monthly allowance |
| CodeDeploy | Rolls out a new version: in place, blue/green, canary, linear; automatic rollback on alarms | Nothing built in; our `deploy` job is all at once | No charge for Lambda, EC2 or ECS targets |
| CodeCommit | Git hosting | GitHub itself | Closed to new customers since 2024 |

Why GitHub Actions here:

- The code is already on GitHub, and Actions is free for public repositories, the arm64
  runner included. CodePipeline and CodeBuild would spend credits, and they were never
  checked against the Free plan.
- OIDC means AWS holds no GitHub secret and GitHub holds no AWS secret.
- The same `make` targets run on the laptop and in CI.

When the AWS services would win:

- Builds that must run inside the AWS network (in a VPC, near private resources).
- A company rule that the pipeline lives in the same account as the workload, with
  CloudTrail on every step.
- Canary or blue/green deploys: CodeDeploy does them well, and it can be called from
  GitHub Actions too, so a mix is common.

## 7. Rollback or roll forward

Rolling back means going to the last good version. Rolling forward means fixing the bug
and deploying the fix. Both are fine. Rolling back first is usually safer: the fix may
take longer than you think, and the old version is known to work. The exception is data:
if the new version changed how items are stored, the old code may not read them. That is
one reason the deploy role cannot destroy or replace the table, and why DynamoDB
point-in-time recovery is on.

## 8. Where to see each part

| Part | Where |
|---|---|
| OIDC provider | `infra/cicd/oidc.tf` |
| Trust policies, immutable subject prefix | `infra/cicd/plan_role.tf`, `deploy_role.tf`, variable `github_subject_prefix` |
| Boundary | `infra/cicd/boundary.tf`; on the Lambda role in `infra/modules/lambda_container_api` |
| Offline policy tests | `infra/cicd/tests/policies.tftest.hcl`, `make test-infra` |
| Live policy tests | `scripts/ci-role-checks.sh`, `make ci-role-checks` (owner) |
| Trust negative tests | `.github/workflows/oidc-checks.yml` |
| Plan, approval, fingerprint, apply | `.github/workflows/deploy.yml`, `scripts/ci-terraform.sh` |
| Immutable image tags | `infra/modules/ecr_repository/main.tf` |
| Rollback | `docs/runbooks/rollback.md` |

## 9. Questions to answer from memory

1. Name three things that make a long-lived access key in a GitHub secret worse than
   OIDC.
2. Every GitHub repository can get a token with the same issuer and audience. What stops
   a stranger's repository from assuming our deploy role?
3. Our deploy role trusts `...:environment:production`. Which two systems must agree
   before a run gets that token, and what does each one check?
4. Why would `StringLike repo:Rithun-C/tethrix:*` be a mistake for the deploy role, even
   though it names only this repository?
5. What problem do immutable subjects solve? Are the numbers in them secrets?
6. The deploy role may create IAM roles. What stops it from creating an admin role and
   using it?
7. Explain canary and blue/green in one sentence each. Why are they not worth it for
   this app?
8. After a fast rollback (older image by hand), why must you still revert on `main`?
9. Which kind of bad deploy can neither rollback way undo, and what is the tool for it?
10. Name one situation where CodePipeline or CodeDeploy would be the better choice than
    GitHub Actions alone.
