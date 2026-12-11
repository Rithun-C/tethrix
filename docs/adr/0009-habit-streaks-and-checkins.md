# ADR-0009: Calculated habit streaks and transactional check-ins

- Status: Accepted 2026-12-11, with the owner's approval of all B7 recommendations
- Tasks: B7-01, B7-03
- Requirements: SR-20, SR-21, SR-30, SR-32, SR-70

## Context

Habits need one check-in per local date, current and longest streaks, editable schedules,
and archiving. I-03 already says to calculate streaks from check-ins, rather than store
another counter. I-08 puts habits and check-ins in the existing user partition.

Two tabs can overlap: one can archive or reschedule a habit after another has read it
but before its check-in is written. An ordinary read followed by a Put cannot ensure
that the habit is still eligible at the time of the write.

## Decision

Keep I-08's `HABIT#<id>` and `CHECKIN#<id>#<date>` keys and calculate streaks on reads.
Use the current schedule to interpret history. Preserve all check-ins, even those no
longer scheduled; show them in history but exclude them from streaks. Warn before saving
a schedule change. Archive hides and locks a habit; it does not pause missed-day counting.

Only the server's current date in the profile time zone is writable. Keep the original
local creation date and check-in date labels if the profile zone changes. A missing or
invalid zone falls back to UTC, consistently with Todos. Today is not missed until the
next local day. Unscheduled days never break a streak.

Habit edits require the version read by the client. Check-in and undo use a transaction
containing a parent version/active check and a conditional Put or repeatable Delete.
A duplicate check-in keeps its first timestamp. A conflicting parent change returns 409;
capacity and connection failures return a safe 503, not success or a missing-item answer.

```mermaid
flowchart LR
  Read[Read caller's habit and version] --> Validate[Validate today's date and schedule]
  Validate --> Transaction[Check parent version and write check-in together]
  Transaction --> Success[204 then refresh]
  Transaction --> Conflict[409 if the parent changed]
```

List requests evaluate at most ten habits. Read the check-ins belonging to each returned
habit, following database pagination for complete longest streaks. Enforce the B7 read
budgets and return 503 rather than statistics calculated from partial history. Historical
calculations walk checked dates, not every day across a potentially large empty interval.

Add table Query and ConditionCheckItem to the existing Lambda permissions. Keep exact
table/index resources, no Scan and no new wildcard. The B6 workload boundary already
permits these actions. Transactions use the underlying item IAM actions, as confirmed by
[AWS transaction permissions](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/transaction-apis-iam.html).

## Alternatives

- Stored streak counters: fast reads, but every check-in, undo and schedule edit needs to
  keep several values in sync. Not justified at this project's size.
- Dated schedule/archive periods: preserves old interpretations and supports pausing,
  but adds data and calendar rules. The owner chose the simple current-schedule model.
- Separate parent read and check-in write: simpler, but allows the race described above.
- Reading only 30 days: cheap but gives a wrong longest streak; rejected.

## Consequences

No migration, table, index, dependency or additional service. Transactions use more
capacity than ordinary writes; history reads grow with usage. The read budgets limit
that work and must be revisited if normal use reaches them. Existing infrastructure
capacity and billing controls remain unchanged.

Streaks can change after a schedule edit. Restoring an archived habit can show a zero
current streak. The UI must explain both behaviours. A list is not an atomic snapshot
across all habits; refreshing reconciles another tab's completed writes. Tests cover
calendar boundaries, pagination, cross-user requests and conflicting writes.


## Verification status (2026-12-11)

Backend PR #54 and frontend PR #55 are merged. The implementation passed 316 backend
and 96 frontend tests, the exact-action policy assertion and all scanner gates. Local
browser create/check/undo/schedule/archive/restore and phone/keyboard checks passed.
Production runs 48841124661 (backend) and 48843705134 (UI) both succeeded on
2026-12-11, each with 34 anonymous smoke checks passed and none failed. Signed-in
owner checks are recorded separately in the bolt closing record. See
`docs/runbooks/habits.md`.
