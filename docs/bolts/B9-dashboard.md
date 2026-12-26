# Design: bolt B9, Dashboard

- Status: the owner asked on 2026-12-26 to take Journal and Pages out of the project and
  to finish the dashboard. Built the same day on `claude/b9-dashboard`, from the design
  already approved in Inception (US-50, `GET /dashboard` in I-03, access patterns AP2, AP7
  and AP8 in I-08). The owner reviews the choices below in the pull request.
- Story: US-50, without its journal and pages lines.
- Tracker: B9-01 and B9-02 in this pull request. B9-05 (deploy and docs) follows the merge.
  B9-03 (data export) and B9-04 (account deletion) are not started and need their own design.
- Security requirements: SR-01, SR-20, SR-32, SR-35.

## 1. What the owner gets

One screen with the day's work: open todos that are overdue or due today, with tick
boxes, and the habits scheduled for today, with a check-in button and the current streak.
Links lead to the full Todos and Habits pages. Journal and Pages are gone from the menu,
and their old addresses show "Page not found".

## 2. One request

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as FastAPI (Lambda)
  participant D as DynamoDB
  B->>A: GET /api/v1/dashboard
  A->>A: Check token, read the clock once
  A->>D: Todos: one Query on GSI1 (overdue and today)
  A->>D: Habits: list Query, then history per due habit
  A-->>B: today, timeZone, todos, habits
```

Why one request and not one for each section: each request to Lambda is paid for,
counted by the throttle (10 a second) and can hit a cold start. It also gives both
sections the same "today". Two requests around midnight could disagree.

```json
{
  "today": "2026-12-26",
  "timeZone": "Asia/Kolkata",
  "todos": { "items": [], "hasMore": false },
  "habits": { "items": [], "hasMore": false }
}
```

The route only reads. Ticks and check-ins use the existing todos and habits routes, so
their validation and ownership checks stay in one place.

## 3. Choices made, for review

| # | Choice | Why |
|---|---|---|
| 1 | At most 50 todos and 20 habits. `hasMore` turns the link into "See more" | Every list is bounded (SR-32). The full pages have "Load more" |
| 2 | History is read only for habits due today: at most 3 list queries and 20 histories (23 queries unless a history is very long), under the B7 budget (25 queries, 10,000 check-ins, five seconds) | A streak is calculated from the whole history (ADR-0009), so each habit costs a query |
| 3 | If habits cannot be read, `habits` is `null` and the todos still show | Without this, one habit with a very long history could block the first screen |
| 4 | A todo tick shows at once and is put back if refused. A check-in waits for the server | The same behaviour as the Todos (B5) and Habits (B7) pages |
| 5 | A ticked todo stays in place until the page is opened again | A mistaken tick can be undone in the same spot |
| 6 | On return to the tab, the page reloads only if the date has changed | Reloading each time could move a row under the pointer during a click (the fix in pull request 76) |
| 7 | "API: ok" and the separate time zone line are gone | They proved the B3 and B4 plumbing. The date line now shows the time zone, and a failed load shows a message |

## 4. Tests

- Backend (`tests/test_dashboard.py`): which todos and habits appear, both limits, the
  time zone, two users, a user ID in the address is ignored, todos survive a habits
  failure, and storage errors do not reach the log.
- Frontend (`DashboardPage.test.tsx`): both sections, empty and "more" states, tick and
  refused tick, check-in and refused check-in, failed load, new day, HTML shown as text.
- `make smoke` checks that `/api/v1/dashboard` without a token answers 401.

## 5. Cost and infrastructure

No Terraform change and no new package. API Gateway already sends `/api/*` to Lambda, and
the Lambda role already has Query on the table and on GSI1. Reads stay in the free tier.

## 6. After the merge

1. Approve the deploy (`docs/runbooks/deploy-pipeline.md`). Smoke should end with
   `Failed: 0`.
2. Sign in and check the date, tick a todo and check in a habit.
3. Record the deploy here, in the Cost Log and in the tracker (B9-05).
