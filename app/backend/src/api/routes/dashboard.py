"""GET /api/v1/dashboard: today's todos and habits in one answer (B9, US-50).

Read only. Changes go through the todos and habits routes, so their checks live in one
place. The user comes only from the checked token (SR-20), and there is no parameter to
point the request at anyone else.
"""

import logging
from datetime import timedelta
from typing import Annotated, Any

from botocore.exceptions import BotoCoreError, ClientError
from fastapi import Depends, FastAPI, Request

from api.auth import CurrentUser, current_user
from api.dates import now, user_zone
from api.habits import DynamoHabitStore, HabitReadLimit
from api.todos import DynamoTodoStore

log = logging.getLogger(__name__)


def dashboard(
    request: Request, user: Annotated[CurrentUser, Depends(current_user)]
) -> dict[str, Any]:
    todo_store: DynamoTodoStore = request.app.state.todos
    habit_store: DynamoHabitStore = request.app.state.habits
    zone = user_zone(user)
    # Read the clock once: both sections must describe the same day.
    day = now(request).astimezone(zone).date()

    todos, cursor = todo_store.list_view(
        user.user_id,
        "today",
        today=day.isoformat(),
        tomorrow=(day + timedelta(days=1)).isoformat(),
    )

    habits: dict[str, Any] | None
    try:
        due, more = habit_store.due_today(user.user_id, day)
        habits = {"items": due, "hasMore": more}
    except (HabitReadLimit, ClientError, BotoCoreError):
        # Streaks need the whole history, which has a read budget (T-022). Running out
        # must not take the todos away too. The exception is not logged: SDK errors can
        # include request data and keys.
        log.warning("dashboard habits unavailable or read budget exhausted")
        habits = None

    return {
        "today": day.isoformat(),
        "timeZone": str(zone),
        "todos": {"items": todos, "hasMore": cursor is not None},
        "habits": habits,
    }


def add_routes(app: FastAPI, prefix: str) -> None:
    app.add_api_route(f"{prefix}/dashboard", dashboard, methods=["GET"])
