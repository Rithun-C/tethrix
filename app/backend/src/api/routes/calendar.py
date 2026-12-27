"""GET /api/v1/calendar: one month of todos and habits, by day (docs/bolts/calendar.md).

Read only. Changes go through the todos and habits routes, so their checks live in one
place. The user comes only from the checked token (SR-20); the month is the only input.
"""

import logging
from datetime import UTC, date, datetime, time, timedelta, tzinfo
from typing import Annotated, Any

from botocore.exceptions import BotoCoreError, ClientError
from fastapi import Depends, FastAPI, Query, Request

from api.auth import CurrentUser, current_user
from api.dates import now, timestamp, user_zone
from api.habits import DynamoHabitStore, HabitReadLimit, first_check_in_day
from api.todos import DynamoTodoStore

log = logging.getLogger(__name__)


def month_range(month: str) -> tuple[date, date]:
    """The first and the last day of "2026-12"."""
    first = date.fromisoformat(f"{month}-01")
    # 32 days after the 1st is always in the next month.
    return first, (first + timedelta(days=32)).replace(day=1) - timedelta(days=1)


def _midnight(day: date, zone: tzinfo) -> str:
    """The start of a day in the user's zone, written like the stored timestamps (UTC)."""
    return timestamp(datetime.combine(day, time.min, tzinfo=zone))


def _finished_day(todo: dict[str, Any], zone: tzinfo) -> str:
    moment = datetime.fromisoformat(todo["completedAt"])
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=UTC)
    return moment.astimezone(zone).date().isoformat()


def calendar(
    request: Request,
    user: Annotated[CurrentUser, Depends(current_user)],
    # Bounded years keep date arithmetic away from the ends of Python's calendar.
    month: Annotated[str | None, Query(pattern=r"^20[0-9]{2}-(0[1-9]|1[0-2])$")] = None,
) -> dict[str, Any]:
    todo_store: DynamoTodoStore = request.app.state.todos
    habit_store: DynamoHabitStore = request.app.state.habits
    zone = user_zone(user)
    # Read the clock once: every day of the answer is judged against the same today.
    today = now(request).astimezone(zone).date()
    month = month or today.isoformat()[:7]
    first, last = month_range(month)

    # An open todo stands on its due date, a finished one on the day it was finished.
    due, more_due = todo_store.due_between(user.user_id, first.isoformat(), last.isoformat())
    done, more_done = todo_store.finished_between(
        user.user_id, _midnight(first, zone), _midnight(last + timedelta(days=1), zone)
    )
    items = [{**todo, "day": todo["dueDate"]} for todo in due]
    items += [{**todo, "day": _finished_day(todo, zone)} for todo in done]

    habits: dict[str, Any] | None
    try:
        found, more = habit_store.month(user.user_id, first, last, today)
        habits = {"items": found, "hasMore": more}
    except (HabitReadLimit, ClientError, BotoCoreError):
        # As on the dashboard: the todos still show. The exception is not logged, because
        # SDK errors can include request data and keys.
        log.warning("calendar habits unavailable or read budget exhausted")
        habits = None

    return {
        "today": today.isoformat(),
        "timeZone": str(zone),
        "month": month,
        "checkInFrom": first_check_in_day(today).isoformat(),
        "todos": {"items": items, "hasMore": more_due or more_done},
        "habits": habits,
    }


def add_routes(app: FastAPI, prefix: str) -> None:
    app.add_api_route(f"{prefix}/calendar", calendar, methods=["GET"])
