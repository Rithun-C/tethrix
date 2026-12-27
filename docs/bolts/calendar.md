# Design: the calendar and the new habit check-in

- Status: approved by the owner on 2026-12-27 with both recommendations (section 6).
- Asked for: "habits check-in is not nice", and a calendar in the app that shows todos and
  habits together.
- Two pull requests, one deploy after the second: (1) the server, (2) the screens.
- Changes two older decisions: US-21 and B7 ("only today can be checked in", "a check-in
  waits for the server").
- Security requirements: SR-01, SR-20, SR-21, SR-32, SR-35.

## 1. What was wrong with the check-in

| Problem | Now |
|---|---|
| Only today could be checked in, so a forgotten day stayed missed | Today and the six days before it |
| A tap waited for the server, then the whole list was read again | The tick shows at once and is put back if the server refuses |
| 30 tiny marks did not say which day was which | Seven big squares with the names of the days. The calendar shows the rest |

## 2. Screens

Calendar, a fourth button in the menu:

- One month, weeks from Monday. A violet day with a tick: everything is done. Lilac: a
  part is done. An orange square: a todo is still open.
- Tapping a day lists its todos and habits below the month. They are ticked off there.
- An open todo stands on its due date. A finished one stands on the day it was finished,
  because the calendar answers "what did I do that day?". A todo without a date shows only
  once it is finished.
- The + button fills in the chosen day as the due date.
- Days to come show what is planned. Habits cannot be checked in early.
- Archived habits are not shown.

Habits: each habit shows its last seven days as squares, today on the right. A tap checks
in, another tap undoes it. A tap on the name opens the edit panel.

## 3. One request for a month

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as FastAPI (Lambda)
  participant D as DynamoDB
  B->>A: GET /api/v1/calendar?month=2026-12
  A->>A: Check token, read the clock once
  A->>D: Open todos due in the month (GSI1)
  A->>D: Todos finished in the month (GSI1)
  A->>D: Active habits, then the month's check-ins of each
  A-->>B: today, checkInFrom, todos, habits
```

- `month` is optional; without it the answer is the current month in the user's time zone.
- Each todo has a `day`: the square it stands on. The server works it out, because "the day
  it was finished" depends on the time zone in the profile. A month there does not start at
  midnight UTC: December in Asia/Kolkata starts at 18:30 UTC on 30 November.
- Each habit has one cell for every day, in the same form as the 30-day history, with one
  new state: `upcoming`.
- `checkInFrom` is the first day that can still be checked in. The Habits list sends it too,
  so the rule is written down in one place, on the server.
- Limits (SR-32): 200 open and 200 finished todos, 20 habits, and the B7 read budget. With
  `hasMore` the page says that something is missing. If the habits cannot be read, the todos
  still show, as on Today.

No new database index: both todo questions are ranges in the order GSI1 already has, and
the date is the last part of a check-in's key.

## 4. Checking in for an earlier day

The server accepts today and the six days before it, in the time zone of the profile. The
rest of B7 stays: the habit must be active, must have existed on that day, and must be
scheduled on it. The check of the habit and the write are still one transaction (ADR-0009).

Why not any day: a streak should mean something. A week is enough to add what you forgot.

A small gain: a check-in sent just before midnight that arrives just after is now saved for
the day that was tapped. Before, it was refused.

## 5. Cost and infrastructure

No Terraform change, no new package, no new service. API Gateway already sends `/api/*` to
Lambda, and the role already has Query on the table and on GSI1.

## 6. Decisions

| # | Decision | Chosen | Other choice |
|---|---|---|---|
| 1 | How far back a habit can be checked in | The last 7 days | Any day since the habit was made |
| 2 | Where the calendar is | Its own button in the menu | A button at the top of Today |

## 7. Tests

`tests/test_calendar.py`: which todos and habits appear and on which day, midnight in the
user's time zone, limits, two users, bad months, habits that cannot be read.
`tests/test_habits.py`: the seven days, the day before them, before the habit existed, and
days that are not scheduled.
`CalendarPage.test.tsx`, `HabitsPage.test.tsx`, `TodayPage.test.tsx`: ticks that show at
once and go back when refused, a second tap while the first is on its way, locked days,
moving between months, a day that is never called finished when something is missing, and
HTML-looking text shown as text.

## 8. Build notes

| Pull request | Branch | What |
|---|---|---|
| 93 | `claude/calendar-api` | The month request, check-ins for seven days, these docs |
| Second | `claude/calendar-ui` | Calendar page, the squares on Habits, ticks at once on Today, tracker |

- A tick is laid over the list on screen until the server has confirmed it. Why: each
  check-in reads the list again for the streak, and the answer for the first habit may be
  older than the tap on the second one. Without this, the second tick would blink.
- If a check-in is saved but the refresh fails, the tick stays and the message says so.
- A todo ticked in the calendar stays on that day until the month is read again, so a wrong
  tap is easy to undo. After that it stands on the day it was finished.
- If a list was cut or the habits could not be read, no day is called finished: the page
  cannot know.
- The month is in the address of the request, never a todo, a habit or a name.
- Five menu buttons fit at 393 px. Below 370 px the letters are smaller.

Checked by hand on the local stack: Calendar and Habits at 320, 393 and 1280 px, light and
dark, a month with six weeks, the + button on a chosen day, archived habits. Still to do by
the owner: a real phone.
