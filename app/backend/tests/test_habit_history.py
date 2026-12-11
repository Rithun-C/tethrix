"""Approved B7 calendar rules; independent examples and a slow reference oracle."""

from datetime import date, timedelta

import pytest

from api.habit_history import Schedule, derive_history, scheduled


@pytest.mark.parametrize(
    ("schedule", "checks", "today", "current", "longest"),
    [
        ("daily", ["2026-12-07", "2026-12-08"], "2026-12-09", 2, 2),
        ("daily", ["2026-12-07", "2026-12-08", "2026-12-09"], "2026-12-09", 3, 3),
        ("daily", ["2026-12-07"], "2026-12-09", 0, 1),
        ([1, 3, 5], ["2026-12-07", "2026-12-09"], "2026-12-10", 2, 2),
        ([1, 3, 5], ["2026-12-07", "2026-12-09"], "2026-12-12", 0, 2),
        ("daily", [], "2026-12-07", 0, 0),
        ([1], ["2026-12-08"], "2026-12-09", 0, 0),
    ],
)
def test_examples(
    schedule: Schedule, checks: list[str], today: str, current: int, longest: int
) -> None:
    result = derive_history(
        schedule,
        date(2026, 12, 7),
        {date.fromisoformat(d) for d in checks},
        date.fromisoformat(today),
    )
    assert result["currentStreak"] == current
    assert result["longestStreak"] == longest
    assert len(result["history"]) == 30
    assert result["history"][-1]["date"] == today


def test_more_than_thirty_days_and_leap_day() -> None:
    start = date(2024, 1, 20)
    checks = {start + timedelta(days=n) for n in range(41)}
    result = derive_history("daily", start, checks, date(2024, 3, 1))
    assert result["currentStreak"] == result["longestStreak"] == 41
    assert result["history"][-2] == {"date": "2024-02-29", "state": "checked", "scheduled": True}
    assert result["history"][-1]["state"] == "pending"


def test_schedule_edit_preserves_off_schedule_ticks_and_creation_boundary() -> None:
    result = derive_history([1], date(2026, 12, 8), {date(2026, 12, 8)}, date(2026, 12, 9))
    assert result["currentStreak"] == result["longestStreak"] == 0
    assert result["history"][-3]["state"] == "beforeCreation"
    assert result["history"][-2] == {"date": "2026-12-08", "state": "checked", "scheduled": False}
    assert result["history"][-1]["state"] == "notScheduled"


def test_sparse_algorithm_matches_calendar_reference() -> None:
    start = date(2026, 11, 1)
    today = start + timedelta(days=60)
    for mask in range(1, 128):
        schedule = [d + 1 for d in range(7) if mask & (1 << d)]
        for missing_every in (2, 5, 13, 70):
            checks = {start + timedelta(days=n) for n in range(61) if n % missing_every != 0}
            current = longest = 0
            for offset in range(61):
                day = start + timedelta(days=offset)
                if not scheduled(day, schedule):
                    continue
                if day in checks:
                    current += 1
                    longest = max(longest, current)
                elif day != today:
                    current = 0
            actual = derive_history(schedule, start, checks, today)
            assert (actual["currentStreak"], actual["longestStreak"]) == (current, longest)
