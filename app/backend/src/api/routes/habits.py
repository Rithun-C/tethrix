"""B7 Habits: strict input, verified owner and server-authoritative local dates."""

import logging
import re
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import date
from typing import Annotated, Any, Literal

from botocore.exceptions import BotoCoreError, ClientError
from fastapi import Depends, FastAPI, Query, Request, Response
from pydantic import AfterValidator, BaseModel, ConfigDict, Field, StrictBool, StrictInt
from starlette.concurrency import run_in_threadpool
from starlette.exceptions import HTTPException
from ulid import ULID

from api.auth import CurrentUser, current_user
from api.dates import now, timestamp, user_zone
from api.habits import (
    HABIT_ID_PATTERN,
    BadHabitCursor,
    DynamoHabitStore,
    HabitChanged,
    HabitNotFound,
    HabitReadLimit,
    first_check_in_day,
)

log = logging.getLogger(__name__)


def clean_name(value: str) -> str:
    value = value.strip()
    if not 1 <= len(value) <= 100 or re.search(r"[\x00-\x1f\x7f]", value):
        raise ValueError("must be 1 to 100 characters on one line")
    return value


def clean_schedule(value: str | list[int]) -> str | list[int]:
    if value == "daily":
        return value
    if not isinstance(value, list) or len(set(value)) != len(value):
        raise ValueError("weekdays must be distinct")
    return "daily" if len(value) == 7 else sorted(value)


Name = Annotated[str, Field(strict=True, max_length=1000), AfterValidator(clean_name)]
Weekday = Annotated[StrictInt, Field(ge=1, le=7)]
Schedule = Annotated[
    Literal["daily"] | Annotated[list[Weekday], Field(min_length=1, max_length=7)],
    AfterValidator(clean_schedule),
]
Version = Annotated[StrictInt, Field(ge=1, le=2_147_483_647)]


class HabitCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: Name
    schedule: Schedule


class HabitPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    version: Version
    name: Name | None = None
    schedule: Schedule | None = None
    archived: StrictBool | None = None

    def changes(self) -> dict[str, Any]:
        changes = {key: getattr(self, key) for key in self.model_fields_set if key != "version"}
        if not changes or any(value is None for value in changes.values()):
            raise HTTPException(status_code=400)
        return changes


UserDep = Annotated[CurrentUser, Depends(current_user)]


def store(request: Request) -> DynamoHabitStore:
    result: DynamoHabitStore = request.app.state.habits
    return result


def checked_id(habit_id: str) -> str:
    if not HABIT_ID_PATTERN.fullmatch(habit_id):
        raise HTTPException(status_code=404)
    return habit_id


@contextmanager
def handle_errors() -> Iterator[None]:
    try:
        yield
    except HabitNotFound as err:
        raise HTTPException(status_code=404) from err
    except HabitChanged as err:
        raise HTTPException(status_code=409) from err
    except BadHabitCursor as err:
        raise HTTPException(status_code=400) from err
    except (HabitReadLimit, ClientError, BotoCoreError) as err:
        # Never log the exception: SDK errors can include request data and keys.
        log.warning("habit storage unavailable or read budget exhausted")
        raise HTTPException(status_code=503) from err


def list_habits(
    request: Request,
    user: UserDep,
    archived: Literal["true", "false"] = "false",
    cursor: Annotated[str | None, Query(max_length=400)] = None,
) -> dict[str, Any]:
    zone = user_zone(user)
    day = now(request).astimezone(zone).date()
    with handle_errors():
        items, next_cursor = store(request).list_page(user.user_id, archived == "true", day, cursor)
    return {
        "items": items,
        "nextCursor": next_cursor,
        "today": day.isoformat(),
        "timeZone": str(zone),
        "checkInFrom": first_check_in_day(day).isoformat(),
    }


def create_habit(request: Request, user: UserDep, body: HabitCreate) -> dict[str, Any]:
    moment = now(request)
    with handle_errors():
        return store(request).create(
            user.user_id,
            str(ULID()),
            body.model_dump(),
            moment.astimezone(user_zone(user)).date(),
            timestamp(moment),
        )


def update_habit(
    request: Request, user: UserDep, habit_id: str, body: HabitPatch
) -> dict[str, Any]:
    with handle_errors():
        return store(request).update(
            user.user_id,
            checked_id(habit_id),
            body.changes(),
            body.version,
            timestamp(now(request)),
        )


async def change_checkin(request: Request, user: UserDep, habit_id: str, day: str) -> Response:
    moment = now(request)
    habit_id = checked_id(habit_id)
    if await request.body():
        raise HTTPException(status_code=400)
    # Validate ownership before exposing whether this habit is eligible that day. The
    # repository repeats the read immediately before the transaction for its version.
    with handle_errors():
        await run_in_threadpool(store(request).get, user.user_id, habit_id)
        try:
            parsed = date.fromisoformat(day)
        except ValueError as err:
            raise HTTPException(status_code=400) from err
        today = moment.astimezone(user_zone(user)).date()
        if (
            not re.fullmatch(r"\d{4}-\d{2}-\d{2}", day)
            or not first_check_in_day(today) <= parsed <= today
        ):
            raise HTTPException(status_code=400)
        await run_in_threadpool(
            store(request).check_in,
            user.user_id,
            habit_id,
            parsed,
            timestamp(moment),
            undo=request.method == "DELETE",
        )
    return Response(status_code=204)


def add_routes(app: FastAPI, prefix: str) -> None:
    app.add_api_route(f"{prefix}/habits", list_habits, methods=["GET"])
    app.add_api_route(f"{prefix}/habits", create_habit, methods=["POST"], status_code=201)
    app.add_api_route(f"{prefix}/habits/{{habit_id}}", update_habit, methods=["PATCH"])
    app.add_api_route(
        f"{prefix}/habits/{{habit_id}}/checkins/{{day}}", change_checkin, methods=["PUT", "DELETE"]
    )
