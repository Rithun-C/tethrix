"""Derived habit history (B7): one source of truth, no stored streak counters."""

from datetime import date, timedelta
from typing import Any

Schedule = str | list[int]


def scheduled(day: date, schedule: Schedule) -> bool:
    return schedule == "daily" or (isinstance(schedule, list) and day.isoweekday() in schedule)


def next_scheduled(day: date, schedule: Schedule) -> date:
    # At least one weekday is required by the input model: at most seven steps.
    for offset in range(1, 8):
        candidate = day + timedelta(days=offset)
        if scheduled(candidate, schedule):
            return candidate
    raise ValueError("invalid stored schedule")


def day_cell(
    day: date, schedule: Schedule, created: date, checks: set[date], today: date
) -> dict[str, Any]:
    """One day of one habit, for the history and the calendar."""
    due = scheduled(day, schedule)
    if day < created:
        state = "beforeCreation"
    elif day in checks:
        state = "checked"
    elif not due:
        state = "notScheduled"
    elif day == today:
        state = "pending"
    elif day > today:
        state = "upcoming"
    else:
        state = "missed"
    return {"date": day.isoformat(), "state": state, "scheduled": due}


def derive_history(
    schedule: Schedule, created: date, checks: set[date], today: date
) -> dict[str, Any]:
    """Walk checked dates, not every elapsed date; even a long gap costs seven steps.

    The current schedule interprets all dates. Off-schedule ticks stay visible but
    never contribute to either streak. An unchecked today has not been missed yet.
    """
    eligible = sorted(d for d in checks if created <= d <= today and scheduled(d, schedule))
    run = longest = 0
    previous: date | None = None
    for day in eligible:
        run = run + 1 if previous and next_scheduled(previous, schedule) == day else 1
        longest = max(longest, run)
        previous = day
    current = run if previous and next_scheduled(previous, schedule) >= today else 0
    history = [
        day_cell(today - timedelta(days=offset), schedule, created, checks, today)
        for offset in range(29, -1, -1)
    ]
    return {
        "dueToday": today >= created and scheduled(today, schedule),
        "checkedToday": today in checks,
        "currentStreak": current,
        "longestStreak": longest,
        "history": history,
    }
