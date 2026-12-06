# Rolling back a bad deploy

- Task: B6-07
- Design: `docs/bolts/B6-cicd.md` section 4 (B6-07); ADR-0008
- Goes with: `docs/runbooks/deploy-pipeline.md`, `.github/workflows/deploy.yml`

A rollback puts the last working version back after a deploy broke something. This
project has two ways to do it. Both go through the pipeline, so both show a plan and
wait for your approval.

## Which way to use

```mermaid
flowchart TD
  A[Smoke failed, or the app misbehaves after a deploy] --> B{Users affected right now?}
  B -- no --> R[Normal way: git revert in a pull request]
  B -- yes --> C{Was the bad change only in app code?}
  C -- yes --> F[Fast way: deploy an older image by hand]
  C -- "no, also Terraform" --> R
  F --> R2[Then revert on main as well, so main matches what runs]
  R --> D[Data damaged?]
  R2 --> D
  D -- yes --> P[Point-in-time recovery of the table: owner, by hand]
```

| | Normal way: revert | Fast way: older image |
|---|---|---|
| What changes | Code and Terraform both go back | Only the image goes back; Terraform comes from main as it is |
| Build | A new image is built from the revert commit | None: the image is already in ECR |
| Time (estimate, the drill gives the real numbers) | Pull request checks, about 4 min, plus a deploy with build, about 5 min | A deploy without build, about 2 min |
| Afterwards | `main` matches what runs | `main` does not match what runs until you also revert |
| Limit | None | Only the last three images are in ECR (lifecycle rule) |

Why the revert is the normal way: `main` should always say what is running. After a
fast rollback, the next merge would deploy the bad code again, because `main` still has
it.

## Normal way: revert

1. Find the merge commit that broke it: `git log --oneline -5 main`.
2. Revert it on a branch and open a pull request:
   ```sh
   git switch main && git pull
   git switch -c revert/<short-name>
   git revert --no-edit <merge-commit>
   git push -u origin revert/<short-name>
   gh pr create --fill
   ```
   A squash merge is a single commit, so `git revert` needs no `-m` option.
3. When `all-checks` passes, merge it. The `deploy` run starts. Read the plan (usually one
   line: the Lambda image) and approve.
4. Smoke must end with `Failed: 0`. Check the app in the browser.

## Fast way: deploy an older image

1. Find the image that ran before. The deploy record table in
   `docs/runbooks/deploy-manual.md` lists the commits, and ECR lists the images still
   kept:
   ```sh
   aws ecr describe-images --repository-name productivity-app-backend \
     --query 'sort_by(imageDetails,&imagePushedAt)[].[imageTags[0],imagePushedAt]' \
     --output table
   ```
2. Actions, then `deploy`, then "Run workflow". Leave the branch on `main` and set
   `image_tag` to the full 40-character commit ID of that image. From the terminal:
   ```sh
   gh workflow run deploy --ref main -f image_tag=<40-character commit ID>
   ```
3. The plan job checks that the ID is well formed and that ECR still has the image, then
   plans. Expect one change, the Lambda image. Approve.
4. Smoke must end with `Failed: 0`.
5. Then do the normal way as well, so `main` stops holding the bad code.

The fast way cannot help when the bad change was in Terraform (a route, a setting, a
permission). The plan always uses `main`'s Terraform, so only a revert puts that back.

## What a rollback does not undo

| What | Why | What to do |
|---|---|---|
| Data written or changed by the bad version | A deploy changes code, not the items in the table | DynamoDB point-in-time recovery (on since B3). It restores into a new table; the owner does it by hand, with Claude, after a plan. Not practised yet |
| A resource Terraform destroyed | Applying old code creates a new, empty one | The deploy role cannot destroy the table, repository, user pool, zone or certificate (ADR-0008); the plan summary warns before anything else is destroyed |
| User accounts changed in Cognito | Not in Terraform | `docs/runbooks/user-accounts.md` |
| An image older than the last three | The ECR lifecycle rule deleted it | Revert instead: the revert builds a new image |

## If the pipeline itself is broken

Fall back to `docs/runbooks/deploy-manual.md` from the laptop, with your own `admin`
login: check out the good commit, `make push-backend` if the image is gone, then
`terraform -chdir=infra/app apply -var backend_image_tag=<commit>`.

## The drill (once, to close B6)

The point of the drill is to have done both ways once, while nothing is broken, and to
know how long each takes.

1. **A harmless change.** Claude prepares a pull request that adds one comment line to
   the backend (`app/backend/src/api/routes/health.py`). The app behaves the same, but
   the change is under `app/`, so it deploys a new image. Merge it, approve, and note the
   commit ID (call it D). Check what runs:
   ```sh
   aws lambda get-function --function-name productivity-app-api \
     --query Code.ImageUri --output text | sed 's/.*://' | cut -c1-7
   ```
2. **Fast way.** Start `deploy` by hand with `image_tag` set to the previous image,
   `4a4c322f523a8ff4e6a8779789c94f097ded44ee`. Approve. Note the time from "Run workflow"
   to smoke passing. Check that the running image is `4a4c322`.
3. **Back to main.** Start `deploy` by hand with `image_tag` empty. Expect no build (D's
   image is already in ECR) and the running image back to D.

   Done in a different order on 2026-12-06: the revert (step 4) ran first, so D is no
   longer on `main`. For the fast way now: start `deploy` by hand with `image_tag` set to
   D's full commit ID (`8288996...`, still in ECR), then again with `image_tag` empty to
   return to `main`. ECR keeps three images, so do it before two more deploys push D out.
4. **Normal way.** Revert D in a pull request (steps above), merge, approve. Note the time
   from merge to smoke passing. Check that the running image is the revert commit.
5. Record both times in the table below and in the deploy record.

## Record of drills

| Date | Way | From, to | Time | Result |
|---|---|---|---|---|
| 2026-12-06 | Drill change deployed (#51) | `4a4c322` to `8288996` | 4 min 10 s, merge to smoke passed (static-checks, plan, approval, build, apply, smoke) | Smoke passed |
| 2026-12-06 | Normal way: revert (#52) | `8288996` to `5ea5d76` | 5 min 16 s, merge to smoke passed; about 2 min 20 s of it waiting for the approval | Smoke passed |
| - | Fast way: older image by hand | To do (owner task, carried over at B6 close) | | |
