# Habits: dates, streaks and transactions

- Goes with: B7-01 to B7-04, ADR-0009, `docs/bolts/B7-habits.md`
- Code: `app/backend/src/api/dates.py`, `habit_history.py`, `habits.py`,
  `routes/habits.py`, `app/frontend/src/pages/HabitsPage.tsx`
- Practice: backend tests, local two-user browser flow, then the production checklist
  in `docs/runbooks/habits.md`

## 1. An instant and a calendar date answer different questions

An instant answers "when did this happen?" A local date answers "which day did this
count towards?" Our check-in key needs the second answer. At 18:30 UTC on 11 December,
it is already 12 December in Asia/Kolkata. The server clock can be correct while its
UTC date is the wrong date for the user's habit.

`dates.py` takes one current instant, converts it into the profile time zone and takes
the date. It separately stores an audit timestamp in UTC. The API validates check-ins
against that local date; the browser cannot choose yesterday by changing its clock.

A named zone such as `America/New_York` carries daylight-saving rules. A fixed UTC
offset does not describe those rules. Python's `ZoneInfo` reads the IANA time-zone data
and handles transitions when converting aware datetimes. See the [Python zoneinfo
reference](https://docs.python.org/3.12/library/zoneinfo.html).

We store `2026-12-11` as the check-in's calendar label. Changing the profile zone later
does not move old labels. This is our product rule, recorded in ADR-0009. A missing or
invalid profile zone falls back to UTC. Tests freeze the clock around local midnight,
positive/negative offsets and daylight-saving changes; no need to wait until midnight.

## 2. A streak counts scheduled occurrences

For a Monday/Wednesday/Friday habit, a completed Friday followed by a completed Monday
is a two-occurrence streak. Saturday and Sunday do not break it. Monday is not missed
while Monday is still in progress.

| Schedule | Check-ins | Viewed on | Current | Longest | Why |
|---|---|---|---|---|---|
| Mon/Wed/Fri | Fri 4 Dec, Mon 7 Dec | Wed 9 Dec, unchecked | 2 | 2 | Today is pending |
| Mon/Wed/Fri | Fri 4 Dec, Mon 7 Dec | Thu 10 Dec | 0 | 2 | Wednesday was missed |
| Daily | Mon 7 Dec, Wed 9 Dec | Wed 9 Dec | 1 | 1 | Tuesday broke the run |

`habit_history.py` calculates from saved check-in dates. It walks the sorted eligible
check-ins, using the next scheduled occurrence to detect gaps. It does not loop through
every empty day since creation. A separate, slower reference implementation in the
tests checks all 127 nonempty weekday combinations.

The 30-day grid is a display window. Longest streak still needs the complete history.
Returning a longest streak calculated only from visible cells would give the wrong
answer for an older 60-day run.

The owner chose a simple history model: the current schedule interprets all dates.
A schedule edit can change old streak numbers. Off-schedule check-ins stay stored and
visible, but do not count towards streaks. Archive hides and locks; it does not pause
the calendar. That is why both actions explain their consequences before saving.

## 3. A read followed by a write leaves a gap

Suppose tab A reads an active habit at version 3. Tab B archives it, creating version 4.
If tab A now writes a check-in without another condition, an archived habit gets a new
completion. A faster read does not remove that possibility.

```mermaid
sequenceDiagram
    participant A as Tab A
    participant DB as Database
    participant B as Tab B
    A->>DB: Read active habit, version 3
    B->>DB: Archive with version 3 condition
    DB-->>B: Saved as version 4
    A->>DB: Transaction: require version 3 and active; write check-in
    DB-->>A: Condition failed, no check-in written
    A-->>A: Refresh and explain the conflict
```

B7 puts the parent condition and check-in write in one transaction: either both succeed
or neither does. The [AWS transaction guide](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/transaction-apis.html)
explains this all-or-nothing behaviour and the condition, conflict and capacity failures
that can reject a transaction. Our code distinguishes those failures: a changed habit
is 409, while unavailable storage is 503. A capacity failure must not become "saved".

Edits use a conditional version check too. The edit form retains the version it opened
with; background refreshes do not silently replace that version and let an old draft
win over another tab's edit. Cancel and reopen an edit after a conflict.

## 4. Repeating a request must have a defined result

A check-in's key contains the caller, habit and local date. Repeated PUTs address the
same record. A condition keeps the first timestamp. Undo deletes the same key again
without creating a second effect. This is the application behaviour we call idempotent.
It uses keys and conditions; B7 does not send DynamoDB's optional transaction client token.

Creating a habit is different: each POST gets a new ID. Retrying after a lost response
can create another habit. The UI never retries POST automatically. If the write succeeds
and the following list refresh fails, it clears the submitted draft, says "Saved;
couldn't refresh" and retries only the read.

## 5. Correctness also needs a work limit

The API evaluates ten habit records per page. An archive filter can remove every record
in that page while a cursor still points to more data. The UI keeps Load more available
on that empty page.

Each list request shares a budget across its history queries: at most 25 queries,
10,000 check-ins and a five-second read budget, with short database-call timeouts and
no SDK retries. If it cannot finish, it returns 503 instead of plausible but incomplete
statistics. Separate consistent reads do not freeze the entire list against another
tab's changes. Refreshing reconciles the display; the transaction protects writes.

We reuse provisioned DynamoDB, Lambda and the existing front door. No new service or
hourly lab is needed. History queries and transactions still consume capacity. "No new
resource" does not mean "no work or cost"; review real usage and credit balances in the
Cost Log. If ordinary usage reaches the budget, revisit the design rather than raising
all limits without measuring.

## 6. Try it and explain why

Use local Alice/Bob seed accounts and invented habit names. Production checks use the
runbook after deployment; never paste tokens or personal content into notes.

1. Make a weekday habit. Why do unscheduled days not break its streak?
2. Explain why unchecked today differs from unchecked yesterday.
3. Show why UTC date and the profile's local date can disagree at the same instant.
4. Draw the archive/check-in race. Which transaction condition stops it?
5. Why does a duplicate check-in preserve its original timestamp?
6. Why must a failed refresh after a successful POST retry only the GET?
7. Why can an empty list page still have a Load more button?
8. Why are complete history, a 30-day grid and a read budget three separate concerns?
9. What should happen to a draft opened before another tab edits the same habit?
10. Why do the version check and two-user key check solve different problems?

The owner's answers and journal remain owner work. This note is implementation context,
not a claim that those learning tasks or production checks have been completed.
