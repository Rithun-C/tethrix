"""One clock and profile-zone interpretation shared by Todos and Habits."""

import logging
from collections.abc import Callable
from datetime import UTC, date, datetime, tzinfo
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import Request

from api.auth import CurrentUser

log = logging.getLogger(__name__)


def now(request: Request) -> datetime:
    clock: Callable[[], datetime] = request.app.state.clock
    return clock()


def timestamp(moment: datetime) -> str:
    return (
        moment.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%S.") + f"{moment.microsecond // 1000:03d}Z"
    )


def user_zone(user: CurrentUser) -> tzinfo:
    name = user.profile.get("timeZone")
    try:
        return ZoneInfo(str(name)) if name else UTC
    except (ZoneInfoNotFoundError, ValueError):
        log.warning("profile has an unknown time zone; using UTC")
        return UTC


def today(user: CurrentUser, moment: datetime) -> date:
    return moment.astimezone(user_zone(user)).date()
