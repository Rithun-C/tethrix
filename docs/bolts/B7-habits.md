# Design: bolt B7, Habits

- Status: Backend PR #54 and UI PR #55 are merged. Closing PR is being prepared on
  `codex/b7-close`. Both production deploys and anonymous smoke passed; signed-in closing checks remain.
- Stories: US-20 to US-23, plus the common validation, pagination and user-isolation rules.
- Tracker: B7-01 to B7-04. B7-01 to B7-04 are In progress; deployment and closing remain pending.
- Builds on: I-03, I-08, ADR-0001, ADR-0003, ADR-0008 and the B5 Todos implementation.
- Security requirements: SR-20, SR-21, SR-30, SR-32, SR-35, SR-70 and SR-06.

## 1. Goal and scope

A signed-in user can create and edit habits, check in for today, undo today's check-in,
see current and longest streaks and a 30-day history, and archive or restore habits.
Schedules are daily or selected weekdays. Reuse Satrix UI, Sansation and the existing
app layout. The Habits placeholder becomes the real page; the dashboard stays for B9.

No backdating, future check-ins, reminders, permanent habit deletion, new AWS service,
or paid lab in this bolt. The existing profile supplies the time zone. A settings page
and profile time-zone editing are not added here.

## 2. Behaviour to approve

### Schedule and dates

- `name`: trimmed, 1 to 100 characters, one line, no control characters; plain text.
- `schedule`: either `"daily"` or a list of distinct integers 1 to 7 (Monday to Sunday).
  At least one weekday; reject duplicates, booleans and values outside the range. Store
  selected days sorted; normalise all seven days to `"daily"`.
- The backend captures one UTC instant at the start of a request and calculates today's
  date from the authenticated profile's time zone. Use the existing Todos fallback to
  UTC for a missing or invalid zone, with a warning that contains no profile values.
- Only today's date is writable. Reject past and future dates on both check-in and undo.
  The browser sends the date returned by the server, rather than deriving it from the
  laptop's clock. A request crossing local midnight may be rejected; refresh and explain
  that the date changed. The server never silently moves the check-in to another day.
- A new check-in requires an active habit scheduled today. Undo is allowed for an active
  habit's existing check-in today even if a schedule edit made today unscheduled.
- Repeating check-in or undo has no extra effect. Preserve the original `createdAt` when
  a check-in already exists. An archived habit refuses both operations with 409; restore
  it first if today's check-in needs correcting.

### Streaks

Calculate streaks from stored check-in dates and the schedule; do not store a second,
potentially inconsistent streak counter. Read the full history needed for longest streak,
not just the visible 30 days.

A streak counts consecutive scheduled dates that were checked in. Skip unscheduled days.
An unchecked scheduled day before today breaks the streak. Today is still in progress:
leaving it unchecked does not break yesterday's streak, and checking it adds one.
No days before the habit's creation date count as missed. Store that local creation date
once so it does not shift if the profile time zone is later changed. Check-in dates also
remain the original date labels; changing zones does not move old check-ins.

| Example | Expected result |
|---|---|
| Daily habit: Monday and Tuesday checked; Wednesday is today and unchecked | Current 2, longest 2 |
| Same habit after checking Wednesday | Current 3, longest 3 |
| Daily habit: Monday checked, Tuesday missed, Wednesday today and unchecked | Current 0, longest 1 |
| Monday/Wednesday/Friday habit: Monday and Wednesday checked, Thursday today | Current 2; Thursday does not break it |
| Habit created today, no check-ins | Current 0, longest 0; earlier cells are before creation |

### Editing the schedule: recommended simple rule

Use the current schedule to calculate all streaks, including historical ones. Changing
weekdays can therefore change both numbers and which unchecked past days count as missed.
Keep every check-in: a tick remains visible even if that date is no longer scheduled,
but it does not contribute to a streak under the new schedule. Renaming has no effect.

This follows I-03's single schedule and calculated streaks without adding schedule history
or another item type. The edit form must warn: "Changing the schedule recalculates your
streaks. Your check-ins are kept." Confirm the schedule change in the page before saving.
To preserve an old routine's interpretation, archive it and create a new habit.

Alternative for approval: retain dated schedule versions and apply edits only to future
days. This preserves historical streaks but needs a larger data model and additional
rules for same-day edits. If preferred, revise this proposal before writing code.

### Archiving: recommended simple rule

Archiving hides a habit from active lists and prevents check-ins; it keeps its data.
It does not pause the calendar. Missed scheduled dates while archived break the current
streak normally; longest streak and check-ins remain available. Restoring does not fill
missed dates. The archive confirmation explains this. This avoids implying a pause feature
that the approved stories do not define. An alternative is a true pause with dated
archive periods; that needs additional history and streak rules.

## 3. API

All paths below start with `/api/v1` and require the existing authentication gate.
No new public route. IDs use the existing pinned ULID package.

| Method and path | Request | Result |
|---|---|---|
| GET `/habits?archived=false&cursor=` | `archived` defaults to false; strict true/false | 200 `{items, nextCursor, today, timeZone}` |
| POST `/habits` | `{name, schedule}` | 201 the new habit |
| PATCH `/habits/{habitId}` | Non-empty subset of `{name, schedule, archived}`, plus required `version` | 200 updated habit, 404 missing, 409 stale version |
| PUT `/habits/{habitId}/checkins/{date}` | No body | 204, including an existing check-in |
| DELETE `/habits/{habitId}/checkins/{date}` | No body | 204, including an already absent check-in |

List items contain `habitId`, `name`, `schedule`, `archived`, `version`, `createdAt`,
`updatedAt`, `createdDate`, `dueToday`, `checkedToday`, `currentStreak`, `longestStreak`
and `history`. History has exactly 30 dates, ending today, with states `checked`, `missed`,
`notScheduled`, `pending` (today due but unchecked), or `beforeCreation`. A stored check-in
takes display precedence over `notScheduled`; distinguish it in the accessible label.
No raw database keys or full historical date list go to the browser. Create and edit
return saved habit fields; the frontend refreshes the list to obtain derived fields.

Unknown JSON fields, null required values, invalid schedules, dates and query parameters
return 400. Bodies use strict models; reject attempted `userId`, keys, timestamps and
streak fields. Malformed IDs and another user's habit both return 404. Check ownership
before exposing habit-specific state; anonymous requests return 401 on every route.
Keep the existing body-size limit and safe error format. Check-in routes reject payloads.

Only schedule/name/archive fields may be edited; the version is a comparison value, not
a user-chosen new version. A successful PATCH increments it. A conflict means refresh
and explicitly retry; never silently overwrite another tab's change.

## 4. Database access and bounded work

Keep the I-08 keys and the existing table, capacity, backups and encryption:

| Item | PK | SK | Stored fields |
|---|---|---|---|
| Habit | `USER#<verified sub>` | `HABIT#<habitId>` | name, schedule, archived, version, createdDate, createdAt, updatedAt |
| Check-in | `USER#<verified sub>` | `CHECKIN#<habitId>#<date>` | createdAt |

Neither item uses GSI1. The habit ID and date can be recovered from its checked sort key.
The repository builds every key from the authenticated user, never from supplied keys.

Query `HABIT#` in newest-first order with a fixed limit of 10 evaluated habits. Filter
archived status and return a cursor even when a page contains no matches. Do not secretly
scan more pages to fill the response: the UI offers Load more until `nextCursor` is null.
The page size is smaller than Todos because each habit also requires history reads.

For each matching habit, query only `CHECKIN#<habitId>#`, using strongly consistent reads.
Follow database pagination to calculate the full longest streak. Proposed guardrails:
at most 1,000 check-ins per database page, 10,000 check-ins per API request, 25 database
Query calls per request, and a five-second application read budget checked between calls.
These are protective limits, not retention policies: do not delete history or return
silently incomplete streaks. If a limit is reached, return a controlled 503 and log only
counts and the route. Tight SDK timeouts and bounded retries must fit inside Lambda's
existing ten-second timeout. Verify that with realistic multi-habit fixtures before merge.

Normal use over this project's remaining months is far below those history limits.
The explicit ceiling prevents a bug or an unexpectedly large dataset from doing unlimited
work. If ordinary use reaches it, revisit the read design before raising limits. Computing
streaks should compare adjacent checked dates and intervening scheduled weekdays rather
than iterating through arbitrary years of empty dates.

Cursors contain only a validated habit sort key, a format version and the archived view.
Reject unknown fields, invalid encoding, oversized input (max 400 characters), wrong key
prefix or view. Rebuild the partition from the caller. A copied cursor must never expose
another user's items. This extends B5's cursor defence to table queries.

## 5. Check-in consistency and permissions

A separate "read habit, then write check-in" has a race: another tab could archive the
habit between those operations. Use a DynamoDB transaction, meaning the condition check
and write succeed together or neither takes effect.

1. Read the habit in the caller's partition consistently; validate today and eligibility.
2. For a new check-in, submit a transaction containing a condition that the habit still
   has the version just read and is active, plus a conditional Put of the check-in.
3. For undo, transact the same parent condition plus Delete of today's check-in. Do not
   require it to exist: undo is repeatable.
4. A duplicate Put is recognised by rereading the check-in and parent. Return success
   only when the current habit is still eligible; otherwise return 409. Retain the first
   creation timestamp. Handle concurrent duplicates without reporting a server error.
5. On a parent conflict, answer 409 and refresh. Map throttling/service failures to a
   controlled response, not to a false "habit missing" or success.

```mermaid
sequenceDiagram
  participant B as Habits page
  participant A as API Gateway and FastAPI
  participant D as DynamoDB
  B->>A: Check in for server-provided today
  A->>A: Verify token, profile, date and input
  A->>D: Read caller's habit
  D-->>A: Active habit and version
  A->>D: Transaction: check habit version and put check-in
  alt Habit unchanged and eligible
    D-->>A: Committed
    A-->>B: 204
    B->>A: Refresh habit list and streaks
  else Habit changed in another tab
    D-->>A: Transaction cancelled
    A-->>B: 409; refresh before retry
  end
```

Add `dynamodb:Query` and `dynamodb:ConditionCheckItem` on the exact app table ARN to the
Lambda role. Retain existing GetItem, PutItem, DeleteItem and GSI1 Query. No Scan, action
wildcard, new table, index or IAM resource wildcard. The existing workload boundary
already includes these actions; no `infra/cicd` permission expansion is expected.

AWS authorises transaction components using the underlying item actions, so do not add
a fictitious `dynamodb:TransactWriteItems` IAM permission. See
[transaction permissions](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/transaction-apis-iam.html).
The read behaviour follows [Query](https://docs.aws.amazon.com/amazondynamodb/latest/APIReference/API_Query.html):
filtering follows the read limit, and an empty page can still have a continuation key.
The transaction behaviour follows
[TransactWriteItems](https://docs.aws.amazon.com/amazondynamodb/latest/APIReference/API_TransactWriteItems.html).

Strongly consistent reads do not turn the entire list into one database snapshot. Another
tab can change data during a list response; refresh after mutations and on focus. The
transaction protects writes, while a momentarily stale display is acceptable.

## 6. Habits page

Use Active and Archived tabs, an Add habit form, and a list of habit cards. Active shows
all active habits so an unscheduled routine remains editable; each card says "Due today"
or "Not scheduled today". The dashboard's due-only view remains B9 work.

Each card has a labelled check-in button, schedule text, current and longest streaks,
30-day grid, Edit, and Archive (or Restore in Archived). Show the profile time zone and
server date above the list. Edit uses an in-page form; archive and schedule changes use
inline confirmation. Reuse the existing Button, Checkbox, Field, Alert and Toast patterns.

```text
Habits                         Today: 11 Dec 2026 (Asia/Kolkata)
[Active] [Archived]             [Add habit]

Read for 20 minutes             Every day
[Check in today]                Current: 3   Longest: 8
Last 30 days: labelled date cells with a text legend
[Edit] [Archive]

[Load more]
```

Recommend waiting for the server for B7 mutations. Disable only the affected habit's
controls while a request runs, preserve drafts on failure, and refresh the loaded list
after success. This keeps the tick, streak and grid consistent without guessing three
derived values in the browser. Unlike B5, B7 includes date and schedule rejection cases.
Do not automatically retry creation, because POST can create a second habit.

If a write succeeds but refreshing fails, say "Saved; couldn't refresh" and offer retry;
do not claim the write failed. Cancel or ignore stale fetch responses on tab, session or
route changes. Refresh on window focus and local-day rollover while the page is open,
using server date/time-zone information; keep server validation authoritative.

History must work on narrow screens, with accessible date/state labels and a text legend.
Do not rely only on colour or mouse hover. Cells are informational; only today's separate
button changes data. Include loading, empty, error, conflict and pagination states.

## 7. Verification and security work

Backend tests use the existing signed-token two-user harness and DynamoDB Local:

- Create, edit, archive and restore; strict input limits and field allow-list.
- Daily and selected-weekday streaks, pending today, gaps, leap day, before creation,
  more than 30 days of history, and schedule recalculation including old off-schedule ticks.
- Positive/negative UTC offsets, daylight-saving transitions, local midnight, UTC fallback,
  and a profile zone change without moving stored dates.
- Idempotent check-in/undo, original timestamp preservation, two concurrent check-ins,
  stale edits, and archive/schedule change between read and transaction.
- User B cannot edit, archive, check in or undo user A's habit; lists and cursor reuse never
  return A's data. Missing or malformed IDs cannot create orphan check-ins.
- Database pagination, empty filtered pages, forged cursors, full longest streak calculation,
  read-budget exhaustion, throttling and retry limits. No Scan or cross-user query.
- Anonymous access to all five routes is denied, logs contain no habit names/body/token,
  and existing deployed local-auth guards continue to pass.

Frontend tests cover form validation, weekday selection, pending controls, schedule and
archive warnings, restoration, grid labels, date rollover, failures and conflict recovery,
successful write/failed refresh, empty pages with cursors and session changes. Literal
HTML-looking habit names render as text. Browser review covers desktop, phone and keyboard.

Run `make check` before implementation PRs are ready. Extend offline policy tests to
confirm the exact table permissions remain inside the boundary and no Scan is granted.
Keep automatic smoke tests read-only and add anonymous-route checks; the owner performs
authenticated habit create/check/undo/archive/restore and second-user checks after deploy.
Update the threat model, findings log, runbooks and ADRs with actual results, not predictions.

## 8. Cost and dependencies

No new dependency is expected: reuse Python date/time tools, boto3, python-ulid, React and
Satrix UI. Any dependency change still needs identity/version verification and the 14-day
cooldown. The dependency review carried from B6 is a separate maintenance change; check
expiring scanner exceptions before implementation so they do not surprise the release.

No new recurring infrastructure charge is proposed. Existing provisioned capacity and
throttles stay unchanged. Additional requests, transactional operations, small stored items,
backups and logs consume existing service capacity or usage allowance; do not call the
incremental cost guaranteed zero. Record the deployment in the Cost Log and ask the owner
to supply the actual credit balance. No AWS lab or credentials are required for design.

## 9. Delivery and closing

1. Design approval, then PR 1: backend, local two-user seed data, tests, exact Lambda
   permissions, proposed decisions recorded in an ADR, and security/documentation changes.
2. PR 2: Habits page, API client, UI tests and browser review. The owner controls each
   production approval; if PR 1 deploys first, its protected API works while the placeholder
   remains. The new permissions ship with the backend before the UI uses them.
3. PR 3: deploy evidence, threat model/findings, runbook and plain-language learning notes,
   Cost Log, tracker updates, owner journal and explicit approval to close B7.

Reuse the rollback runbook if needed. B7 data uses new key prefixes and needs no migration
of todos. Rolling back the image leaves habit data stored, ready for the fixed version.
Never delete that data as part of rollback. The pipeline still requires owner approval.

## 10. Approved decisions (2026-12-11)

| # | Recommendation | Why / trade-off |
|---|---|---|
| 1 | Current schedule recalculates historical streaks; retain all check-ins and warn before saving | Matches the approved simple model; historical numbers can change. Dated schedules are the alternative |
| 2 | Archive hides and locks a habit; it does not pause missed-day counting | Keeps archiving simple; restoring may show current streak zero |
| 3 | New check-ins only on scheduled days; allow undo today after a schedule change, while active | The tick means a scheduled occurrence; an old tick remains correctable |
| 4 | Wait for mutation success, then refresh the tick, streaks and history together | Avoids misleading derived values; a short visible wait replaces B5-style optimistic changes |
| 5 | Ten evaluated habits per page, full-history calculations with explicit work limits | Bounds cost and latency; filtered pages may be empty and require Load more |
| 6 | Conditional transactions and exact table Query/ConditionCheckItem permissions | Prevents archive/check-in races without changing services or the workload boundary |
| 7 | Three implementation/release PRs as in section 9 | Separates backend review, browser review and verified closing records |

The owner approved all recommendations. ADR-0009 records the calendar, streak and database
consistency decisions. Approval of the design does not mark the bolt complete.

## 11. Backend build notes (2026-12-11)

PR 1 is implemented on `codex/b7-backend`. The five protected endpoints, strict models,
caller-scoped persistence, version checks, transactional check-ins and calculated history
are written. Shared date helpers keep Todos and Habits on the same profile time zone.
The local seed includes habits for both test users. No dependency was added or upgraded.

The Lambda policy adds Query and ConditionCheckItem on the existing table only. The
existing workload boundary already permits them; an offline Terraform assertion checks
the exact actions and resource. No AWS plan, apply, smoke run or deployment was performed.

Verification:

- `make check` passed: Terraform fmt/validate, offline policy tests, tflint, Checkov,
  Semgrep, gitleaks, Trivy filesystem/images, hadolint, dependency audits, linters and tests.
- 316 backend tests and 76 frontend tests passed. Backend cases include cross-user access,
  archive/schedule races, concurrent check-ins, 180 days for ten habits, bounded reads,
  time-zone changes and daylight saving. A separate slow reference calculation checks
  streaks across all 127 nonempty weekday combinations.
- The first image scan found a new High glibc advisory. F-033 records its application
  reachability assessment and acceptance under the existing 14-day cooldown policy until
  2026-12-22. The library is not fixed; the exception expires automatically.
- Threat T-047 records the archive/check-in race. T-013, T-022 and T-043 were reviewed
  for habit ownership, request cost and pagination. Deployment verification is pending.

B7-01 and B7-03 stay In progress because frontend integration, owner review and deployment
are still pending. B7-02 (UI) and B7-04 (deploy and docs) are not started. Next is owner review of
PR 1, then PR 2's Habits screen. Authenticated production checks, deployment Cost Log
balances, the owner's journal and bolt closing remain later tasks. This session used only
local containers; no cloud resources were created or changed and no AWS lab ran.


## 12. Frontend build notes (2026-12-11)

The owner approved PR #54 and merged it as `3aae5be`. Its production workflow is waiting
for the owner's environment approval; merge is not deployment evidence. PR 2 is written
on `codex/b7-frontend`, using the existing Satrix UI controls, colours and Sansation font.
No dependency or infrastructure change is needed by this PR.

The Habits screen replaces the B7 placeholder. It has Active and Archived views, daily
or selected-weekday schedules, inline edit/archive confirmations, check-in/undo, restore,
current/longest streaks and a 30-day grid. A keyboard-accessible disclosure also lists
full dates and states in text. Names render as React text, including HTML-looking input.

Writes wait for the API, then refresh every loaded page. Failed writes preserve drafts;
a successful creation clears its draft even if refreshing fails, so retrying the refresh
cannot repeat the POST. In that case the page says "Saved; couldn't refresh" and locks
writes until fresh data is available. Other habits remain usable during an individual
write. An edit keeps the version from when its form opened, so a focus refresh cannot
silently let it overwrite another tab's change.

```mermaid
sequenceDiagram
    participant User
    participant Browser
    participant API
    User->>Browser: Check in today
    Browser->>API: PUT today's check-in
    API-->>Browser: Saved
    Browser->>API: GET loaded habit pages
    alt Refresh succeeds
        API-->>Browser: Tick, streaks and history
        Browser-->>User: Show the updated values together
    else Refresh fails
        Browser-->>User: Saved; couldn't refresh. Retry refresh
    end
```

Pending list requests are aborted and late results ignored after a view/session change.
The screen refreshes on window focus and a profile-zone date transition checked every
15 seconds. Browser time only triggers a refresh; the server still decides today's date.
If pages span a date or time-zone change, they are not combined into mixed-date history.

Verification: frontend lint/type checks and 96 tests pass (20 new tests). These cover
weekday validation, pending controls, failures, conflict recovery, saved/refresh failure,
empty filtered pages, all loaded pages refreshing, stale list/write responses, session
ending, rollover and API request shape. `make check` also passed: 316 backend tests, 96 frontend tests, Terraform/static
policy checks, all linters, dependency audits and security/image gates. Existing
exceptions, including F-033, remain time-limited; no new finding was accepted in PR 2.

Local browser review with Alice's signed token and DynamoDB Local passed: create,
check-in, undo, schedule warning/save, archive warning/confirm, Archived lock and restore.
At 390px width, the seven-column grid and wrapping controls fit without horizontal
scrolling; the existing desktop layout uses 15 columns. Keyboard Enter opens full history
dates/states with a visible focus ring. These are local checks, not production evidence.

B7-01 to B7-03 remain In progress for owner review and production checks. B7-04 is not
started. Next: owner reviews PR 2, approves production deployment, then performs the
signed-in two-user smoke checks in the runbook. Cost Log deployment evidence/balance,
theory, owner journal and explicit bolt-closing approval remain PR 3 work. The local
session creates no cloud resources or lab charges.


## 13. Closing preparation (2026-12-11)

The owner merged UI PR #55 (`8538bc0`) and requested the final PR. The owner then
initially confirmed deployment/checks were pending, then confirmed both production
deploys. Codex verified both successful workflows and smoke results. Signed-in checks
and outstanding owner records are tracked below; they are not inferred from deployment.

| Evidence | Status |
|---|---|
| Backend PR #54 (`3aae5be`) | Merged; code/tests/IAM checks passed |
| UI PR #55 (`8538bc0`) | Merged; 316 backend and 96 frontend tests, all GitHub gates passed |
| Local browser review | Passed: create/check/undo/edit/archive/restore, desktop/390px and keyboard history |
| Production deploys | Backend run 48841124661 and UI run 48843705134 succeeded, 2026-12-11 |
| Anonymous production smoke | Both runs: 34 passed, 0 failed |
| Signed-in production flow and second-user isolation | Pending; owner confirmed not yet done |
| T-047 production verification | Pending; local race tests pass |
| Theory note | Written: `docs/theory/habits-dates-and-transactions.md`; owner answers pending |
| Journal | Owner's B7 entry pending, plus previous carried entries |
| Cost Log | B7 deployment row; real credit balances still pending |
| New AWS lab / hourly resources | None created by Codex; no lab needs teardown |
| Bolt closing | Requested by owner; pending production evidence and outstanding owner records |

PR 3 adds a plain-language learning note about local dates, scheduled streaks, conditional
versions, transactions, idempotency and bounded history reads. It links actual code and
has ten questions for the owner. `docs/runbooks/habits.md` contains the production
checklist, troubleshooting and exact evidence to record. The deploy runbook explains
why an old approval can block a newer merged revision.

When production checks pass, record the deployed commit/run and smoke counts in
`docs/runbooks/deploy-manual.md`, add the authenticated check results here, and update
ADR-0009/T-047. Update the Cost Log's provisional B7 row with the real deployment date
and owner-provided balances; blank balances mean unknown, not zero. Do not invent a
journal entry, hours, balance or learning answers. The owner may explicitly carry those
learning/accounting tasks forward, as in B5/B6.

Then mark B7-01 to B7-04 Done, update the current status in `AGENTS.md`, `CLAUDE.md` and
`CODEX_CONTEXT.md`, make the closing PR ready for the owner's review and merge.
B8 is the next planned bolt, starting with its own design proposal after explicit
approval. The TipTap/BlockNote and journal encryption decisions remain open for B8.
