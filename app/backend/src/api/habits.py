"""User-scoped habit persistence. Check-in eligibility and writes commit together."""

import base64
import binascii
import json
import re
import time
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from datetime import date, timedelta
from typing import TYPE_CHECKING, Any, cast

from boto3.dynamodb.conditions import Attr, Key
from botocore.exceptions import ClientError

from api.db import user_pk
from api.habit_history import day_cell, derive_history, scheduled

if TYPE_CHECKING:
    from mypy_boto3_dynamodb.service_resource import Table
    from mypy_boto3_dynamodb.type_defs import TransactWriteItemTypeDef

HABIT_ID_PATTERN = re.compile(r"^[0-7][0-9A-HJKMNP-TV-Z]{25}$")
PAGE_SIZE = 10
HISTORY_PAGE_SIZE = 1000
MAX_CHECKS = 10_000
MAX_QUERIES = 25
READ_SECONDS = 5.0
# The dashboard and the calendar: 3 list queries + 20 histories stay inside MAX_QUERIES.
DUE_MAX = 20
DUE_LIST_PAGE = 100
DUE_LIST_QUERIES = 3
# Today and the six days before it can be checked in or undone (docs/bolts/calendar.md).
CHECK_IN_DAYS = 7


class HabitNotFound(Exception):
    """Missing and another user's habit both answer 404."""


class HabitChanged(Exception):
    """Stale version or no longer eligible: refresh before retrying."""


class BadHabitCursor(Exception):
    """Invalid or wrong-view continuation marker."""


class HabitReadLimit(Exception):
    """Do not return inaccurate statistics from incomplete history."""


@dataclass
class ReadBudget:
    started: float = field(default_factory=time.monotonic)
    queries: int = 0
    checks: int = 0

    def query(self) -> None:
        self.check_time()
        if self.queries >= MAX_QUERIES:
            raise HabitReadLimit
        self.queries += 1

    def check_time(self) -> None:
        if time.monotonic() - self.started >= READ_SECONDS:
            raise HabitReadLimit

    def consume(self, count: int) -> None:
        self.checks += count
        self.check_time()
        if self.checks > MAX_CHECKS:
            raise HabitReadLimit


def first_check_in_day(today: date) -> date:
    return today - timedelta(days=CHECK_IN_DAYS - 1)


def habit_key(user_id: str, habit_id: str) -> dict[str, str]:
    return {"PK": user_pk(user_id), "SK": f"HABIT#{habit_id}"}


def check_key(user_id: str, habit_id: str, day: date) -> dict[str, str]:
    return {"PK": user_pk(user_id), "SK": f"CHECKIN#{habit_id}#{day.isoformat()}"}


def encode_cursor(last: Mapping[str, Any], archived: bool) -> str:
    raw = json.dumps({"v": 1, "s": last["SK"], "a": archived}, separators=(",", ":"))
    return base64.urlsafe_b64encode(raw.encode()).decode().rstrip("=")


def decode_cursor(cursor: str, user_id: str, archived: bool) -> dict[str, str]:
    if not 1 <= len(cursor) <= 400 or not re.fullmatch(r"[A-Za-z0-9_-]+", cursor):
        raise BadHabitCursor
    try:
        data = json.loads(
            base64.b64decode(cursor + "=" * (-len(cursor) % 4), altchars=b"-_", validate=True)
        )
    except (ValueError, binascii.Error, UnicodeDecodeError) as err:
        raise BadHabitCursor from err
    if not isinstance(data, dict) or set(data) != {"v", "s", "a"}:
        raise BadHabitCursor
    if type(data["v"]) is not int or data["v"] != 1 or data["a"] is not archived:
        raise BadHabitCursor
    sk = data["s"]
    if not isinstance(sk, str) or not sk.startswith("HABIT#"):
        raise BadHabitCursor
    if not HABIT_ID_PATTERN.fullmatch(sk.removeprefix("HABIT#")):
        raise BadHabitCursor
    return {"PK": user_pk(user_id), "SK": sk}


def detail(item: Mapping[str, Any]) -> dict[str, Any]:
    schedule = item["schedule"]
    return {
        "habitId": str(item["SK"]).removeprefix("HABIT#"),
        "name": item["name"],
        "schedule": schedule if schedule == "daily" else [int(d) for d in schedule],
        "archived": item["archived"],
        "version": int(item["version"]),
        "createdDate": item["createdDate"],
        "createdAt": item["createdAt"],
        "updatedAt": item["updatedAt"],
    }


class DynamoHabitStore:
    def __init__(self, table: "Table") -> None:
        self._table = table

    def get(self, user_id: str, habit_id: str) -> dict[str, Any]:
        item = self._table.get_item(Key=habit_key(user_id, habit_id), ConsistentRead=True).get(
            "Item"
        )
        if item is None:
            raise HabitNotFound
        return detail(item)

    def create(
        self, user_id: str, habit_id: str, fields: Mapping[str, Any], today: date, now: str
    ) -> dict[str, Any]:
        item = {
            **habit_key(user_id, habit_id),
            "name": fields["name"],
            "schedule": fields["schedule"],
            "archived": False,
            "version": 1,
            "createdDate": today.isoformat(),
            "createdAt": now,
            "updatedAt": now,
        }
        self._table.put_item(Item=item, ConditionExpression=Attr("PK").not_exists())
        return detail(item)

    def update(
        self, user_id: str, habit_id: str, changes: Mapping[str, Any], version: int, now: str
    ) -> dict[str, Any]:
        old = self.get(user_id, habit_id)
        if old["version"] != version:
            raise HabitChanged
        item = {**habit_key(user_id, habit_id), **{k: v for k, v in old.items() if k != "habitId"}}
        for name in ("name", "schedule", "archived"):
            if name in changes:
                item[name] = changes[name]
        item["version"], item["updatedAt"] = version + 1, now
        try:
            self._table.put_item(Item=item, ConditionExpression=Attr("version").eq(version))
        except ClientError as err:
            if err.response["Error"]["Code"] == "ConditionalCheckFailedException":
                self.get(user_id, habit_id)  # 404 if removed; otherwise conflict
                raise HabitChanged from err
            raise
        return detail(item)

    def list_page(
        self, user_id: str, archived: bool, today: date, cursor: str | None = None
    ) -> tuple[list[dict[str, Any]], str | None]:
        budget = ReadBudget()
        query: dict[str, Any] = {
            "KeyConditionExpression": Key("PK").eq(user_pk(user_id))
            & Key("SK").begins_with("HABIT#"),
            "FilterExpression": Attr("archived").eq(archived),
            "ScanIndexForward": False,
            "Limit": PAGE_SIZE,
            "ConsistentRead": True,
        }
        if cursor is not None:
            query["ExclusiveStartKey"] = decode_cursor(cursor, user_id, archived)
        budget.query()
        page = self._table.query(**query)
        budget.check_time()
        result = []
        for item in page["Items"]:
            habit = detail(item)
            checks = self._checks(user_id, habit["habitId"], budget)
            habit.update(
                derive_history(
                    habit["schedule"], date.fromisoformat(habit["createdDate"]), checks, today
                )
            )
            budget.check_time()
            result.append(habit)
        last = page.get("LastEvaluatedKey")
        return result, encode_cursor(last, archived) if last else None

    def _active(
        self, user_id: str, budget: ReadBudget, keep: Callable[[dict[str, Any]], bool]
    ) -> tuple[list[dict[str, Any]], bool]:
        """Up to DUE_MAX active habits that pass `keep`, newest first. The flag says there
        may be more. Their check-ins are not read here."""
        query: dict[str, Any] = {
            "KeyConditionExpression": Key("PK").eq(user_pk(user_id))
            & Key("SK").begins_with("HABIT#"),
            "FilterExpression": Attr("archived").eq(False),
            "ScanIndexForward": False,
            "Limit": DUE_LIST_PAGE,
            "ConsistentRead": True,
        }
        found: list[dict[str, Any]] = []
        more = False
        for _ in range(DUE_LIST_QUERIES):
            budget.query()
            page = self._table.query(**query)
            budget.check_time()
            found += [habit for habit in map(detail, page["Items"]) if keep(habit)]
            last = page.get("LastEvaluatedKey")
            more = last is not None
            if last is None or len(found) > DUE_MAX:
                break
            query["ExclusiveStartKey"] = last
        return found[:DUE_MAX], more or len(found) > DUE_MAX

    def month(
        self, user_id: str, first: date, last: date, today: date
    ) -> tuple[list[dict[str, Any]], bool]:
        """Active habits with one cell for each day from `first` to `last` (the calendar).
        Only the check-ins of those days are read."""
        budget = ReadBudget()
        found, more = self._active(
            user_id, budget, lambda habit: date.fromisoformat(habit["createdDate"]) <= last
        )
        days = [first + timedelta(days=n) for n in range((last - first).days + 1)]
        result = []
        for habit in found:
            created = date.fromisoformat(habit["createdDate"])
            checks = self._checks(user_id, habit["habitId"], budget, (first, last))
            result.append(
                {
                    "habitId": habit["habitId"],
                    "name": habit["name"],
                    "days": [
                        day_cell(day, habit["schedule"], created, checks, today) for day in days
                    ],
                }
            )
        return result, more

    def due_today(self, user_id: str, today: date) -> tuple[list[dict[str, Any]], bool]:
        """Active habits scheduled today, newest first, with today's check-in and streak
        (the dashboard, US-50). The flag says there may be more than are returned.

        History is read only for habits that are due, all under one read budget.
        """
        budget = ReadBudget()
        due, more = self._active(
            user_id,
            budget,
            lambda habit: (
                scheduled(today, habit["schedule"])
                and date.fromisoformat(habit["createdDate"]) <= today
            ),
        )
        result = []
        for habit in due:
            history = derive_history(
                habit["schedule"],
                date.fromisoformat(habit["createdDate"]),
                self._checks(user_id, habit["habitId"], budget),
                today,
            )
            budget.check_time()
            result.append(
                {
                    "habitId": habit["habitId"],
                    "name": habit["name"],
                    "checkedToday": history["checkedToday"],
                    "currentStreak": history["currentStreak"],
                }
            )
        return result, more

    def _checks(
        self,
        user_id: str,
        habit_id: str,
        budget: ReadBudget,
        between: tuple[date, date] | None = None,
    ) -> set[date]:
        """The checked dates: all of them, or only those between two dates (inclusive)."""
        prefix = f"CHECKIN#{habit_id}#"
        sort_key = (
            Key("SK").between(*(f"{prefix}{day.isoformat()}" for day in between))
            if between
            else Key("SK").begins_with(prefix)
        )
        query: dict[str, Any] = {
            "KeyConditionExpression": Key("PK").eq(user_pk(user_id)) & sort_key,
            "ConsistentRead": True,
        }
        checks: set[date] = set()
        while True:
            budget.query()
            # Read one extra item only to detect overflow; never calculate from a prefix.
            query["Limit"] = min(HISTORY_PAGE_SIZE, MAX_CHECKS - budget.checks + 1)
            page = self._table.query(**query)
            budget.consume(len(page["Items"]))
            checks.update(date.fromisoformat(str(i["SK"]).rsplit("#", 1)[1]) for i in page["Items"])
            last = page.get("LastEvaluatedKey")
            if not last:
                return checks
            query["ExclusiveStartKey"] = last

    def check_in(self, user_id: str, habit_id: str, day: date, now: str, *, undo: bool) -> None:
        habit = self.get(user_id, habit_id)
        self._eligible(habit, day, undo)
        parent: dict[str, Any] = {
            "ConditionCheck": {
                "TableName": self._table.name,
                "Key": habit_key(user_id, habit_id),
                "ConditionExpression": "#v = :v AND #a = :a",
                "ExpressionAttributeNames": {"#v": "version", "#a": "archived"},
                "ExpressionAttributeValues": {":v": habit["version"], ":a": False},
            }
        }
        key = check_key(user_id, habit_id, day)
        operation: dict[str, Any] = (
            {"Delete": {"TableName": self._table.name, "Key": key}}
            if undo
            else {
                "Put": {
                    "TableName": self._table.name,
                    "Item": {**key, "createdAt": now},
                    "ConditionExpression": "attribute_not_exists(PK)",
                }
            }
        )
        try:
            # The resource client serialises native Python values, including this transaction.
            self._table.meta.client.transact_write_items(
                TransactItems=[
                    cast("TransactWriteItemTypeDef", parent),
                    cast("TransactWriteItemTypeDef", operation),
                ]
            )
        except ClientError as err:
            code = err.response["Error"]["Code"]
            if code != "TransactionCanceledException":
                raise
            reasons = [r.get("Code", "None") for r in err.response.get("CancellationReasons", [])]
            if any(
                r not in ("None", "ConditionalCheckFailed", "TransactionConflict") for r in reasons
            ):
                raise  # capacity and service errors are not successful duplicate writes
            current = self.get(user_id, habit_id)
            self._eligible(current, day, undo)
            if current["version"] != habit["version"]:
                raise HabitChanged from err
            if not undo and reasons == ["None", "ConditionalCheckFailed"]:
                existing = self._table.get_item(Key=key, ConsistentRead=True).get("Item")
                if existing is not None:
                    return
            raise HabitChanged from err

    @staticmethod
    def _eligible(habit: Mapping[str, Any], day: date, undo: bool) -> None:
        if habit["archived"] or day < date.fromisoformat(habit["createdDate"]):
            raise HabitChanged
        if not undo and not scheduled(day, habit["schedule"]):
            raise HabitChanged
