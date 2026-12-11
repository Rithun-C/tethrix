# Verify and operate Habits

- Bolt: B7; decision: ADR-0009
- App: https://tethrix.satrix.in/habits
- Local practice: `make up`, http://localhost:5173/habits, seed users Alice and Bob
- Deploy: `docs/runbooks/deploy-pipeline.md`; rollback: `docs/runbooks/rollback.md`

## Deploy the merged code

PR #54 (`3aae5be`) contains the backend and exact table permissions. PR #55 (`8538bc0`)
contains the UI. Deploy a revision containing both. Both production workflows succeeded on 2026-12-11:

| Commit | Run | Apply | Anonymous smoke |
|---|---|---|---|
| Backend `3aae5be` | [48841124661](https://github.com/Rithun-C/tethrix/actions/runs/48841124661) | 0 added, 2 changed, 0 destroyed | 34 passed, 0 failed |
| UI `8538bc0` | [48843705134](https://github.com/Rithun-C/tethrix/actions/runs/48843705134) | 0 added, 1 changed, 0 destroyed | 34 passed, 0 failed |

The UI image includes the backend. The logs confirm matching plan fingerprints before
each apply. The owner supplied production approval; Codex inspected workflow evidence
without AWS credentials. The deploy table is in `docs/runbooks/deploy-manual.md`.
For future releases, follow the existing plan/approval/deploy/smoke runbook and record
the actual commit and results again.

## Signed-in production checks (owner)

Use invented names, not personal journal content. Keep the two users in separate browser
profiles or private sessions. Never paste tokens, account IDs, emails or personal habit
names into records.

| Check | Expected result |
|---|---|
| Sign in as user A; open Habits | Active list, profile date/time zone, no storage error |
| Add a daily habit | One new card; current/longest zero; today's cell pending |
| Check in today | Button becomes Undo; today's cell checked; streak values refresh together |
| Reload, then undo today's check-in | Completion persists across reload, then is removed by undo |
| Edit name and schedule | Name persists; schedule change asks for confirmation and refreshes derived values |
| Choose a schedule excluding today | A new check-in is disabled; undo remains possible if today was already checked |
| Archive | Inline warning explains missed days still count; card moves to Archived |
| Open Archived, then Restore | No check-in button while archived; restore returns the card to Active |
| Phone width and keyboard | No horizontal overflow; full history dates/states open with keyboard |
| User B opens Habits | A's test habit never appears; B can make a separate habit |
| User B tries A's habit edit and check-in/undo routes | 404; A's data stays unchanged. Use B's own signed-in requests, changing only the test habit ID; keep authorization headers private |

The automated backend suite exercises direct cross-user requests, forged/reused cursors,
repeated/concurrent check-ins, date boundaries, stale versions and storage failures.
The owner checks the actual deployed sign-in, IAM and UI path here. Record only results,
not response bodies or credentials. Optional: archive invented test habits after review;
there is no habit deletion endpoint in B7.

## If something fails

| Symptom | What it means / action |
|---|---|
| 400 on check-in after the page has been open overnight | The displayed date may be old. Refresh; the server decides today |
| 409 | Habit version or eligibility changed. Refresh; cancel and reopen an edit |
| 503 / storage warning | The database or bounded history read did not finish. Retry once; inspect request durations and safe warning messages |
| Empty page with Load more | Filtering removed all ten evaluated habits, but more records remain. Continue pagination |
| Saved; couldn't refresh | The write succeeded. Retry refresh; do not repeat Add habit |
| Streak changes after editing/restoring | Current schedule reinterprets history; archive does not pause missed dates. Compare ADR-0009 before treating it as a bug |
| One account sees another's data | Stop using the affected path; record the route/status without private content and investigate IDOR before release |

Never increase read budgets or DynamoDB capacity just to hide a failure. First check
whether the deployed image and Lambda table permissions match B7. No Scan, new service,
new dependency, new lab or boundary expansion is needed.

## Closing evidence still required

- Successful deployment and anonymous smoke result.
- Owner's signed-in checks above, including two-user isolation.
- Cost Log balances from the owner's read-only billing check; no scripted Cost Explorer.
- Owner's theory answers and journal, or explicit agreement to carry them forward.
- Update B7 tasks and T-047 only after their production verification; close the bolt
  with the owner's approval. Until then the closing PR stays a draft and B7 stays open.
