# Deploying through the pipeline

- Tasks: B6-03, B6-04
- Design: `docs/bolts/B6-cicd.md`; ADR-0008
- Workflows: `.github/workflows/deploy.yml`, `plan.yml`, `oidc-checks.yml`,
  `mirror-adapter.yml`
- Fallback when the pipeline cannot run: `docs/runbooks/deploy-manual.md`

## How a deploy works now

```mermaid
sequenceDiagram
  autonumber
  participant O as Owner
  participant GH as GitHub Actions
  participant AWS as AWS
  O->>GH: merge a pull request
  GH->>GH: static-checks on main
  GH->>AWS: plan job (plan role, read only)
  GH-->>O: summary: changed resources, fingerprint
  O->>GH: Review deployments, Approve
  GH->>AWS: deploy job (deploy role): build, scan, push, plan again, apply
  GH->>AWS: smoke job (plan role): make smoke
  GH-->>O: green, or red at the step that failed
```

A merge that changes nothing under `app/` or `infra/` (docs only) stops after the plan
job with "Nothing to deploy". No approval is asked for.

## Cost

Nothing new. Each deploy pushes one image (ECR keeps three) and updates Lambda. GitHub
Actions is free for this public repo, the arm64 runner included.

## Approving a deploy

1. GitHub, Actions, the `deploy` run for your merge (or `gh run list --workflow deploy`).
2. Open the `plan` job's summary. Read the table of changed resources. A normal code
   deploy shows one line: `module.backend.aws_lambda_function.this`, update.
3. A yellow WARNING box means the plan destroys or replaces the table, repository, user
   pool, zone or certificate. Do not approve. The deploy role cannot do it anyway; apply
   it yourself with the manual runbook after reading the plan.
4. Anything you did not expect: Reject, and ask Claude.
5. Otherwise: "Review deployments", tick `production`, Approve.

The deploy job plans again and refuses to apply if the list of changes differs from the
one you approved (the fingerprint). Then start a new run and read its plan.

From the terminal:

```sh
gh run list --workflow deploy --limit 5
gh run view <run-id>                  # jobs and their state
gh run view <run-id> --log-failed     # only the failing step's log
```

Approve on the web page, after reading the plan summary. GitHub's API could approve too
(`pending_deployments`), but the approval is your gate: it should come from you looking
at the plan, not from a script.

## Redeploy or roll back by hand

- Redeploy main: Actions, `deploy`, "Run workflow", branch `main`, `image_tag` empty.
- Roll back to an older image: the same, with `image_tag` set to the full commit ID of
  an image still in ECR (the last three are kept). The code and Terraform come from main;
  only the image is the older one. `docs/runbooks/rollback.md` covers when to use
  which.

## When a run fails

| Job, step | Meaning | What to do |
|---|---|---|
| plan, AWS credentials | The plan role was refused | Check the secret `AWS_ACCOUNT_ID` and that the run is on `main` |
| plan, Terraform plan: `AccessDenied` | The read policy misses an action Terraform needs | Copy the action name (the line without ARNs) to Claude; the fix goes into `infra/cicd`, which you apply |
| deploy, Build, scan and push | Trivy found a High or Critical, or the build broke | Read the log; findings go to the findings log like any scan |
| deploy, Build, scan and push: `429 Too Many Requests` from `public.ecr.aws` | AWS's public registry refused an anonymous download; nothing was pushed or changed | "Re-run failed jobs" (a new machine), approve again. If it keeps happening, our copy is not being used: see "The copy of the Lambda Web Adapter" below |
| deploy, Plan again: "differs from the plan you approved" | State or code changed after your approval | Start a new run and read its plan |
| deploy, Apply: `AccessDenied` | The deploy policy misses an action | As above: action name to Claude. State is locked only during the apply and released after the failure |
| smoke | The app is live with the new image, but a check failed | Look at the FAIL lines; roll back by hand (above) if users are affected |

If an apply is interrupted and the state stays locked, `terraform force-unlock` is the
manual runbook's tool; ask Claude first.

## The copy of the Lambda Web Adapter

The backend image contains the Lambda Web Adapter, which comes from
`public.ecr.aws`. That registry limits anonymous downloads to 500 GB a month per IP
address. We use a tiny part of that, but GitHub's machines most likely share addresses
with other projects, so builds failed at random with `429 Too Many Requests: Data limit
exceeded` (three times by 2026-12-27).

So we keep a copy of the same image in GitHub's registry:

```mermaid
flowchart LR
  A[public.ecr.aws] -->|mirror-adapter workflow, once per version| B[ghcr.io, our copy]
  B -->|first choice| C[image build]
  A -.->|only if the copy cannot be read| C
```

- The Dockerfile still names the original image and its digest, so Dependabot keeps
  proposing updates.
- `scripts/adapter-source.sh` tells the build to use our copy when it can be read. The
  copy is requested by the same digest, so Docker refuses it if the content differs.
- `mirror-adapter.yml` makes the copy when the Dockerfile changes on `main`, or by hand.

Setup, once, after the first `mirror-adapter` run: a new package on GitHub is not
readable without signing in until it is made public. GitHub, your profile, Packages,
`tethrix/aws-lambda-adapter`, Package settings, Change visibility, Public. This is a copy
of an image that AWS already publishes for everyone; nothing of ours is in it. GitHub does
not let a public package become private again.

Check it from the repo folder:

```sh
scripts/adapter-source.sh
```

It prints "from our copy". If it prints "our copy is not readable", the package is not
public yet, or the copy of a new version has not been made: run `mirror-adapter` by hand.
Builds still work meanwhile, from the original address.

## Trust checks (once, B6 design section 6)

Run `oidc-checks` twice:

1. On `main`: Actions, `oidc-checks`, "Run workflow", branch `main`.
   - `deploy-role-without-environment`: PASS (refused)
   - `plan-role-on-this-branch`: PASS (allowed on main)
   - `production-environment`: waits for approval. **Reject** it. That proves a deploy
     cannot start without you.
2. On another branch: `git switch -c test/oidc && git push -u origin test/oidc`, then
   run `oidc-checks` on `test/oidc`.
   - `deploy-role-without-environment`: PASS (refused)
   - `plan-role-on-this-branch`: PASS (refused on a non-main branch)
   - `production-environment`: fails at once: "Branch test/oidc is not allowed to deploy
     to production".
   - Then delete the branch: `git switch main && git push origin --delete test/oidc &&
     git branch -D test/oidc`.

Then search the logs of these runs and of the first deploy for the account ID: GitHub,
the run, the search box in the log, paste the ID. Expected: no match (T-045).

## First pipeline deploy

The first `deploy` run after this pull request is merged deploys main, including the
dependency updates from #46 (the new FastAPI). Expected plan: one change, the Lambda
function's image. Approve, then check:

- the deploy job: "Build, scan and push" ran on `ubuntu-24.04-arm`, then plan and apply
- the smoke job: `Failed: 0`
- the browser: sign in on `https://tethrix.satrix.in`, todos work

Record it in the deploy manual's "Record of deploys" table, with "pipeline" in Notes.
