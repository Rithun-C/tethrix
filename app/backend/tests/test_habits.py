"""Habits API against DynamoDB Local, with signed tokens and two isolated users."""

import base64
import json
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, date, datetime, timedelta
from typing import TYPE_CHECKING, Any

import pytest
from botocore.exceptions import ClientError, ReadTimeoutError
from fastapi import FastAPI
from fastapi.testclient import TestClient

from api import habits
from api.habits import check_key, habit_key
from tests.conftest import FakeClock

if TYPE_CHECKING:
    from mypy_boto3_dynamodb.service_resource import Table

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures("habits_db")]
HABITS = "/api/v1/habits"
DAY = "2026-11-22"  # Sunday; FakeClock defaults to 06:00 UTC.


def add(client: TestClient, **fields: Any) -> dict[str, Any]:
    response = client.post(HABITS, json={"name": "Read", "schedule": "daily", **fields})
    assert response.status_code == 201, response.text
    result: dict[str, Any] = response.json()
    return result


def check_url(habit: dict[str, Any], day: str = DAY) -> str:
    return f"{HABITS}/{habit['habitId']}/checkins/{day}"


def test_create_edit_archive_restore(alice: TestClient, habits_db: "Table") -> None:
    habit = add(alice, name=" Read ", schedule=[7, 1])
    assert habit["name"] == "Read"
    assert habit["schedule"] == [1, 7]
    assert habit["createdDate"] == DAY
    assert habit["version"] == 1
    assert "PK" not in habit
    assert "SK" not in habit
    stored = habits_db.get_item(Key=habit_key("alice", habit["habitId"]))["Item"]
    assert not any(k.startswith("GSI") for k in stored)
    url = f"{HABITS}/{habit['habitId']}"
    assert alice.patch(url, json={"version": 1, "archived": True}).status_code == 200
    assert alice.get(HABITS).json()["items"] == []
    assert len(alice.get(HABITS, params={"archived": "true"}).json()["items"]) == 1
    assert alice.put(check_url(habit)).status_code == 409
    assert alice.delete(check_url(habit)).status_code == 409
    assert alice.patch(url, json={"version": 1, "name": "Stale"}).status_code == 409
    restored = alice.patch(url, json={"version": 2, "archived": False, "name": "Walk"})
    assert restored.status_code == 200
    assert restored.json()["version"] == 3
    assert alice.get(HABITS).json()["items"][0]["name"] == "Walk"


def test_idempotent_checkin_and_undo_preserve_timestamp(
    alice: TestClient, habits_db: "Table", clock: FakeClock
) -> None:
    habit = add(alice)
    url = check_url(habit)
    assert alice.put(url).status_code == 204
    key = check_key("alice", habit["habitId"], date.fromisoformat(DAY))
    original = habits_db.get_item(Key=key)["Item"]
    clock.now = datetime(2026, 11, 22, 8, tzinfo=UTC)
    assert alice.put(url).status_code == 204
    assert habits_db.get_item(Key=key)["Item"] == original
    item = alice.get(HABITS).json()["items"][0]
    assert item["checkedToday"]
    assert item["currentStreak"] == item["longestStreak"] == 1
    assert item["history"][-1]["state"] == "checked"
    assert alice.delete(url).status_code == 204
    assert alice.delete(url).status_code == 204
    assert not alice.get(HABITS).json()["items"][0]["checkedToday"]


def test_schedule_recalculation_and_undo_today_after_edit(alice: TestClient) -> None:
    habit = add(alice)
    assert alice.put(check_url(habit)).status_code == 204
    edited = alice.patch(f"{HABITS}/{habit['habitId']}", json={"version": 1, "schedule": [1]})
    assert edited.status_code == 200
    item = alice.get(HABITS).json()["items"][0]
    assert item["checkedToday"]
    assert not item["dueToday"]
    assert item["currentStreak"] == item["longestStreak"] == 0
    assert item["history"][-1]["state"] == "checked"
    assert alice.put(check_url(habit)).status_code == 409
    assert alice.delete(check_url(habit)).status_code == 204


@pytest.mark.parametrize(
    "fields",
    [
        {"name": ""},
        {"name": " "},
        {"name": "x" * 101},
        {"name": "one\ntwo"},
        {"name": 3},
        {"name": None},
        {"schedule": None},
        {"schedule": []},
        {"schedule": [1, 1]},
        {"schedule": [0]},
        {"schedule": [8]},
        {"schedule": [True]},
        {"schedule": ["1"]},
        {"schedule": "weekly"},
        {"userId": "bob"},
        {"PK": "USER#bob"},
        {"archived": True},
        {"currentStreak": 99},
        {"createdAt": "fake"},
    ],
)
def test_invalid_create(alice: TestClient, fields: dict[str, Any]) -> None:
    assert (
        alice.post(HABITS, json={"name": "Read", "schedule": "daily", **fields}).status_code == 400
    )


def test_daily_normalisation(alice: TestClient) -> None:
    assert add(alice, schedule=[7, 6, 5, 4, 3, 2, 1])["schedule"] == "daily"


@pytest.mark.parametrize(
    "body",
    [
        {},
        {"name": "Missing version"},
        {"version": True, "name": "Bad"},
        {"version": 0, "name": "Bad"},
        {"version": 1},
        {"version": 1, "name": None},
        {"version": 1, "schedule": None},
        {"version": 1, "archived": None},
        {"version": 1, "archived": "true"},
        {"version": 1, "userId": "bob"},
    ],
)
def test_invalid_patch(alice: TestClient, body: dict[str, Any]) -> None:
    habit = add(alice)
    assert alice.patch(f"{HABITS}/{habit['habitId']}", json=body).status_code == 400


@pytest.mark.parametrize("day", ["2026-11-15", "2026-11-23", "2026-02-30", "20261122", "bad"])
@pytest.mark.parametrize("method", ["PUT", "DELETE"])
def test_only_the_last_seven_days(alice: TestClient, day: str, method: str) -> None:
    habit = add(alice)
    assert alice.request(method, check_url(habit, day)).status_code == 400


def test_check_in_for_a_forgotten_day(alice: TestClient, clock: FakeClock) -> None:
    habit = add(alice)  # created on the 22nd
    clock.now = datetime(2026, 11, 28, 6, tzinfo=UTC)
    assert alice.get(HABITS).json()["checkInFrom"] == DAY

    for day in range(22, 29):
        assert alice.put(check_url(habit, f"2026-11-{day}")).status_code == 204
    assert alice.get(HABITS).json()["items"][0]["currentStreak"] == 7

    assert alice.delete(check_url(habit, "2026-11-25")).status_code == 204
    item = alice.get(HABITS).json()["items"][0]
    assert (item["currentStreak"], item["longestStreak"]) == (3, 3)

    clock.now = datetime(2026, 11, 29, 6, tzinfo=UTC)
    assert alice.delete(check_url(habit)).status_code == 400


def test_no_check_in_before_creation_or_on_an_unscheduled_day(
    alice: TestClient, habits_db: "Table"
) -> None:
    # Both days are inside the seven, but the habit starts on Sunday the 22nd.
    assert alice.put(check_url(add(alice), "2026-11-21")).status_code == 409
    assert alice.put(check_url(add(alice, schedule=[1]))).status_code == 409
    assert not [i for i in habits_db.scan()["Items"] if str(i["SK"]).startswith("CHECKIN#")]


@pytest.mark.parametrize("method", ["PUT", "DELETE"])
def test_no_checkin_body(alice: TestClient, method: str) -> None:
    habit = add(alice)
    assert alice.request(method, check_url(habit), json={}).status_code == 400


def test_other_user_cannot_read_or_change(
    alice: TestClient, bob: TestClient, habits_db: "Table"
) -> None:
    habit = add(alice, name="Alice private routine")
    assert alice.put(check_url(habit)).status_code == 204
    for archived in ("false", "true"):
        assert bob.get(HABITS, params={"archived": archived}).json()["items"] == []
    assert (
        bob.patch(f"{HABITS}/{habit['habitId']}", json={"version": 1, "name": "Bob"}).status_code
        == 404
    )
    assert bob.put(check_url(habit)).status_code == 404
    assert bob.delete(check_url(habit)).status_code == 404
    assert (
        bob.patch(f"{HABITS}/{habit['habitId']}", json={"version": 1, "archived": True}).status_code
        == 404
    )
    assert bob.put(check_url(habit, "bad-date")).status_code == 404
    assert {i["PK"] for i in habits_db.scan()["Items"]} == {"USER#alice"}
    assert alice.get(HABITS).json()["items"][0]["checkedToday"]


@pytest.mark.parametrize("habit_id", ["bad", "Z" * 26, "01JC0000000000000000000A99"])
def test_missing_and_invalid_ids_cannot_create_orphans(
    alice: TestClient, habits_db: "Table", habit_id: str
) -> None:
    assert alice.put(f"{HABITS}/{habit_id}/checkins/{DAY}").status_code == 404
    assert alice.delete(f"{HABITS}/{habit_id}/checkins/{DAY}").status_code == 404
    assert (
        alice.patch(f"{HABITS}/{habit_id}", json={"version": 1, "name": "Bad"}).status_code == 404
    )
    assert habits_db.scan()["Items"] == []


def test_local_midnight_and_zones(alice: TestClient, bob: TestClient, clock: FakeClock) -> None:
    a, b = add(alice), add(bob)
    clock.now = datetime(2026, 11, 22, 18, 30, tzinfo=UTC)
    assert alice.get(HABITS).json()["today"] == "2026-11-23"
    assert bob.get(HABITS).json()["today"] == DAY
    assert alice.put(check_url(a, "2026-11-24")).status_code == 400
    # Sent just before midnight, arrives just after: still saved for the day that was tapped.
    assert alice.put(check_url(a)).status_code == 204
    assert alice.put(check_url(a, "2026-11-23")).status_code == 204
    assert bob.put(check_url(b)).status_code == 204


@pytest.mark.parametrize(
    ("zone", "instant", "expected"),
    [
        ("America/Los_Angeles", "2026-03-08T09:59:00+00:00", "2026-03-08"),
        ("America/Los_Angeles", "2026-03-08T10:01:00+00:00", "2026-03-08"),
        ("America/Los_Angeles", "2026-11-01T08:59:00+00:00", "2026-11-01"),
        ("America/Los_Angeles", "2026-11-01T09:01:00+00:00", "2026-11-01"),
        ("Pacific/Honolulu", "2026-12-11T01:00:00+00:00", "2026-12-10"),
        ("Pacific/Kiritimati", "2026-12-11T12:00:00+00:00", "2026-12-12"),
        ("invalid-zone", "2026-12-11T01:00:00+00:00", "2026-12-11"),
        (None, "2026-12-11T01:00:00+00:00", "2026-12-11"),
    ],
)
def test_zone_dates(
    app: FastAPI, alice: TestClient, clock: FakeClock, zone: str | None, instant: str, expected: str
) -> None:
    app.state.profiles.profiles["alice"] = {"timeZone": zone}
    clock.now = datetime.fromisoformat(instant)
    habit = add(alice)
    assert habit["createdDate"] == expected
    assert alice.get(HABITS).json()["today"] == expected
    assert alice.put(check_url(habit, expected)).status_code == 204


def test_profile_zone_change_keeps_dates(app: FastAPI, alice: TestClient, clock: FakeClock) -> None:
    clock.now = datetime(2026, 11, 22, 18, 30, tzinfo=UTC)
    habit = add(alice)
    assert alice.put(check_url(habit, "2026-11-23")).status_code == 204
    app.state.profiles.profiles["alice"] = {"timeZone": "Europe/London"}
    item = alice.get(HABITS).json()["items"][0]
    assert item["createdDate"] == "2026-11-23"
    assert item["currentStreak"] == 0
    app.state.profiles.profiles["alice"] = {"timeZone": "Asia/Kolkata"}
    assert alice.get(HABITS).json()["items"][0]["checkedToday"]


def test_empty_filtered_page_and_cursor_isolation(
    alice: TestClient, bob: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(habits, "PAGE_SIZE", 1)
    first, second = add(alice, name="First"), add(alice, name="Second")
    assert first["habitId"] < second["habitId"]
    alice.patch(f"{HABITS}/{second['habitId']}", json={"version": 1, "archived": True})
    page = alice.get(HABITS).json()
    assert page["items"] == []
    assert page["nextCursor"]
    cursor = page["nextCursor"]
    assert (
        alice.get(HABITS, params={"cursor": cursor}).json()["items"][0]["habitId"]
        == first["habitId"]
    )
    assert bob.get(HABITS, params={"cursor": cursor}).json()["items"] == []
    assert alice.get(HABITS, params={"archived": "true", "cursor": cursor}).status_code == 400


@pytest.mark.parametrize(
    "data",
    [
        {"v": True, "s": "HABIT#01JC0000000000000000000A01", "a": False},
        {"v": 1, "s": "PROFILE", "a": False},
        {"v": 1, "s": "HABIT#bad", "a": False},
        {"v": 1, "s": "HABIT#01JC0000000000000000000A01", "a": False, "PK": "USER#bob"},
        [],
        {"v": 1, "s": "HABIT#01JC0000000000000000000A01", "a": 0},
    ],
)
def test_forged_cursor(alice: TestClient, data: Any) -> None:
    cursor = base64.urlsafe_b64encode(json.dumps(data).encode()).decode().rstrip("=")
    assert alice.get(HABITS, params={"cursor": cursor}).status_code == 400


@pytest.mark.parametrize("cursor", ["", "!!!", "a" * 401, "abc", "e30="])
def test_bad_encoding(alice: TestClient, cursor: str) -> None:
    assert alice.get(HABITS, params={"cursor": cursor}).status_code == 400


@pytest.mark.parametrize("value", ["1", "yes", "False", ""])
def test_strict_archived_query(alice: TestClient, value: str) -> None:
    assert alice.get(HABITS, params={"archived": value}).status_code == 400


def test_history_pages_and_limits(
    alice: TestClient, habits_db: "Table", monkeypatch: pytest.MonkeyPatch
) -> None:
    habit = add(alice)
    key = habit_key("alice", habit["habitId"])
    item = habits_db.get_item(Key=key)["Item"]
    item["createdDate"] = "2026-11-20"
    habits_db.put_item(Item=item)
    for d in (20, 21, 22):
        habits_db.put_item(
            Item={**check_key("alice", habit["habitId"], date(2026, 11, d)), "createdAt": "fixture"}
        )
    monkeypatch.setattr(habits, "HISTORY_PAGE_SIZE", 1)
    assert alice.get(HABITS).json()["items"][0]["longestStreak"] == 3
    monkeypatch.setattr(habits, "MAX_CHECKS", 2)
    assert alice.get(HABITS).status_code == 503
    monkeypatch.setattr(habits, "MAX_CHECKS", 10_000)
    monkeypatch.setattr(habits, "MAX_QUERIES", 2)
    assert alice.get(HABITS).status_code == 503
    monkeypatch.setattr(habits, "MAX_QUERIES", 25)
    monkeypatch.setattr(habits, "READ_SECONDS", 0)
    assert alice.get(HABITS).status_code == 503


@pytest.mark.parametrize("change", [{"archived": True}, {"schedule": [1]}])
def test_change_between_parent_read_and_write(
    app: FastAPI, alice: TestClient, monkeypatch: pytest.MonkeyPatch, change: dict[str, Any]
) -> None:
    habit = add(alice)
    client = app.state.habits._table.meta.client
    transact = client.transact_write_items

    def race(**kwargs: Any) -> Any:
        app.state.habits.update("alice", habit["habitId"], change, 1, "fixture")
        return transact(**kwargs)

    monkeypatch.setattr(client, "transact_write_items", race)
    assert alice.put(check_url(habit)).status_code == 409
    key = check_key("alice", habit["habitId"], date.fromisoformat(DAY))
    assert "Item" not in app.state.habits._table.get_item(Key=key)


def test_concurrent_checkins(alice: TestClient, app: FastAPI) -> None:
    habit = add(alice)
    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(lambda _: alice.put(check_url(habit)).status_code, range(2)))
    assert all(status in (204, 409) for status in responses)
    assert 204 in responses
    assert alice.put(check_url(habit)).status_code == 204
    assert alice.get(HABITS).json()["items"][0]["currentStreak"] == 1


def test_archiving_does_not_pause(alice: TestClient, clock: FakeClock) -> None:
    habit = add(alice)
    assert alice.put(check_url(habit)).status_code == 204
    url = f"{HABITS}/{habit['habitId']}"
    alice.patch(url, json={"version": 1, "archived": True})
    clock.now = datetime(2026, 11, 24, 6, tzinfo=UTC)
    archived = alice.get(HABITS, params={"archived": "true"}).json()["items"][0]
    assert archived["currentStreak"] == 0
    assert archived["longestStreak"] == 1
    alice.patch(url, json={"version": 2, "archived": False})
    assert alice.get(HABITS).json()["items"][0]["currentStreak"] == 0


@pytest.mark.parametrize(
    "failure",
    [
        ClientError(
            {
                "Error": {
                    "Code": "ProvisionedThroughputExceededException",
                    "Message": "private marker",
                }
            },
            "Query",
        ),
        ReadTimeoutError(endpoint_url="http://local"),
    ],
)
def test_storage_errors_are_safe(
    app: FastAPI,
    alice: TestClient,
    monkeypatch: pytest.MonkeyPatch,
    raw_logs: list[str],
    failure: Exception,
) -> None:
    def fail(**kwargs: Any) -> Any:
        raise failure

    monkeypatch.setattr(app.state.habits._table, "query", fail)
    response = alice.get(HABITS)
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "service_unavailable"
    assert "private marker" not in response.text + "".join(raw_logs)


def test_names_and_body_are_not_logged(alice: TestClient, raw_logs: list[str]) -> None:
    habit = add(alice, name="private-habit-marker <script>")
    alice.put(check_url(habit))
    alice.get(HABITS)
    assert "private-habit-marker" not in "".join(raw_logs)


def test_ten_habits_with_six_months_history_fit_budget(
    alice: TestClient, habits_db: "Table"
) -> None:
    today = date.fromisoformat(DAY)
    created = today - timedelta(days=179)
    with habits_db.batch_writer() as batch:
        for number in range(10):
            habit_id = f"01JC{number:022d}"
            batch.put_item(
                Item={
                    **habit_key("alice", habit_id),
                    "name": "Fixture habit",
                    "schedule": "daily",
                    "archived": False,
                    "version": 1,
                    "createdDate": created.isoformat(),
                    "createdAt": "fixture",
                    "updatedAt": "fixture",
                }
            )
            for offset in range(180):
                day = created + timedelta(days=offset)
                batch.put_item(Item={**check_key("alice", habit_id, day), "createdAt": "fixture"})
    response = alice.get(HABITS)
    assert response.status_code == 200
    assert len(response.json()["items"]) == 10
    assert all(
        item["currentStreak"] == item["longestStreak"] == 180 for item in response.json()["items"]
    )


def test_throttled_transaction_is_not_duplicate_success(
    app: FastAPI, alice: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    habit = add(alice)
    assert alice.put(check_url(habit)).status_code == 204

    def fail(**kwargs: Any) -> Any:
        raise ClientError(
            {
                "Error": {"Code": "TransactionCanceledException"},
                "CancellationReasons": [
                    {"Code": "None"},
                    {"Code": "ProvisionedThroughputExceeded"},
                ],
            },
            "TransactWriteItems",
        )

    monkeypatch.setattr(app.state.habits._table.meta.client, "transact_write_items", fail)
    assert alice.put(check_url(habit)).status_code == 503


def test_edit_conflict_after_read_preserves_other_change(
    app: FastAPI, alice: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    habit = add(alice)
    table = app.state.habits._table
    put = table.put_item

    def race(**kwargs: Any) -> Any:
        key = habit_key("alice", habit["habitId"])
        item = table.get_item(Key=key)["Item"]
        item["version"], item["name"] = 2, "Other tab"
        put(Item=item)
        return put(**kwargs)

    monkeypatch.setattr(table, "put_item", race)
    response = alice.patch(f"{HABITS}/{habit['habitId']}", json={"version": 1, "name": "Stale"})
    assert response.status_code == 409
    assert alice.get(HABITS).json()["items"][0]["name"] == "Other tab"
