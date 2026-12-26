"""The dashboard API against DynamoDB Local, with signed tokens and two users (B9)."""

from datetime import UTC, date, datetime
from typing import TYPE_CHECKING, Any

import pytest
from botocore.exceptions import ReadTimeoutError
from fastapi import FastAPI
from fastapi.testclient import TestClient

from api import habits
from api.habits import HabitReadLimit
from tests.conftest import FakeClock

if TYPE_CHECKING:
    from mypy_boto3_dynamodb.service_resource import Table

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures("todos_db", "habits_db")]
URL = "/api/v1/dashboard"
DAY = "2026-11-22"  # Sunday; FakeClock defaults to 06:00 UTC.


def add_todo(client: TestClient, title: str, due: str | None = None) -> str:
    response = client.post("/api/v1/todos", json={"title": title, "dueDate": due})
    assert response.status_code == 201, response.text
    return str(response.json()["todoId"])


def add_habit(client: TestClient, name: str, schedule: Any = "daily") -> str:
    response = client.post("/api/v1/habits", json={"name": name, "schedule": schedule})
    assert response.status_code == 201, response.text
    return str(response.json()["habitId"])


def check_in(client: TestClient, habit_id: str) -> None:
    assert client.put(f"/api/v1/habits/{habit_id}/checkins/{DAY}").status_code == 204


def get(client: TestClient) -> dict[str, Any]:
    response = client.get(URL)
    assert response.status_code == 200, response.text
    result: dict[str, Any] = response.json()
    return result


def test_a_new_account_gets_empty_sections(alice: TestClient) -> None:
    body = get(alice)

    assert body["today"] == DAY
    assert body["todos"] == {"items": [], "hasMore": False}
    assert body["habits"] == {"items": [], "hasMore": False}


def test_todos_are_the_overdue_and_due_today_open_ones(alice: TestClient) -> None:
    add_todo(alice, "Today", DAY)
    add_todo(alice, "Overdue", "2026-11-20")
    add_todo(alice, "Tomorrow", "2026-11-23")
    add_todo(alice, "Undated")
    done = add_todo(alice, "Done", DAY)
    assert alice.patch(f"/api/v1/todos/{done}", json={"completed": True}).status_code == 200

    assert [t["title"] for t in get(alice)["todos"]["items"]] == ["Overdue", "Today"]


def test_todos_stop_at_one_page_and_say_so(alice: TestClient) -> None:
    for number in range(51):
        add_todo(alice, f"Todo {number}", DAY)

    todos = get(alice)["todos"]

    assert len(todos["items"]) == 50
    assert todos["hasMore"] is True


def test_habits_are_the_active_ones_due_today(alice: TestClient) -> None:
    read = add_habit(alice, "Read")
    add_habit(alice, "Sundays", [7])
    add_habit(alice, "Mondays", [1])
    archived = add_habit(alice, "Archived")
    patched = alice.patch(f"/api/v1/habits/{archived}", json={"version": 1, "archived": True})
    assert patched.status_code == 200
    check_in(alice, read)

    items = {h["name"]: h for h in get(alice)["habits"]["items"]}

    assert set(items) == {"Read", "Sundays"}
    assert items["Read"] == {
        "habitId": read,
        "name": "Read",
        "checkedToday": True,
        "currentStreak": 1,
    }
    assert items["Sundays"]["checkedToday"] is False
    assert items["Sundays"]["currentStreak"] == 0


def test_habits_stop_at_the_cap_and_stay_inside_the_read_budget(alice: TestClient) -> None:
    for number in range(habits.DUE_MAX + 1):
        add_habit(alice, f"Habit {number}")

    section = get(alice)["habits"]

    assert len(section["items"]) == habits.DUE_MAX
    assert section["hasMore"] is True
    assert habits.DUE_MAX + habits.DUE_LIST_QUERIES <= habits.MAX_QUERIES


def test_a_due_habit_behind_many_others_is_found(
    alice: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(habits, "DUE_LIST_PAGE", 1)
    add_habit(alice, "Oldest")
    add_habit(alice, "Mondays", [1])

    section = get(alice)["habits"]

    assert [h["name"] for h in section["items"]] == ["Oldest"]


def test_unread_habits_are_never_hidden_silently(
    alice: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(habits, "DUE_LIST_PAGE", 1)
    monkeypatch.setattr(habits, "DUE_LIST_QUERIES", 1)
    add_habit(alice, "Oldest")
    add_habit(alice, "Mondays", [1])

    assert get(alice)["habits"] == {"items": [], "hasMore": True}


def test_only_the_callers_data(alice: TestClient, bob: TestClient) -> None:
    add_todo(alice, "Alice todo", DAY)
    check_in(alice, add_habit(alice, "Alice habit"))
    add_todo(bob, "Bob todo", DAY)
    add_habit(bob, "Bob habit")

    for client, name in ((alice, "Alice"), (bob, "Bob")):
        body = get(client)
        assert [t["title"] for t in body["todos"]["items"]] == [f"{name} todo"]
        assert [h["name"] for h in body["habits"]["items"]] == [f"{name} habit"]
    # A user named in the address changes nothing.
    assert bob.get(URL, params={"userId": "alice"}).json() == get(bob)


def test_today_follows_the_profile_time_zone(alice: TestClient, clock: FakeClock) -> None:
    zone = get(alice)["timeZone"]
    clock.now = datetime(2026, 11, 22, 20, tzinfo=UTC)
    add_todo(alice, "Tomorrow in UTC", "2026-11-23")
    body = get(alice)

    # 20:00 UTC is already the 23rd in Asia/Kolkata.
    assert zone == "Asia/Kolkata"
    assert body["today"] == "2026-11-23"
    assert len(body["todos"]["items"]) == 1


@pytest.mark.parametrize(
    "error", [HabitReadLimit(), ReadTimeoutError(endpoint_url="http://secret-endpoint")]
)
def test_todos_survive_when_habits_cannot_be_read(
    app: FastAPI,
    alice: TestClient,
    habits_db: "Table",
    raw_logs: list[str],
    monkeypatch: pytest.MonkeyPatch,
    error: Exception,
) -> None:
    add_todo(alice, "Still here", DAY)

    def fail(user_id: str, today: date) -> None:
        raise error

    monkeypatch.setattr(app.state.habits, "due_today", fail)
    body = get(alice)

    assert body["habits"] is None
    assert [t["title"] for t in body["todos"]["items"]] == ["Still here"]
    assert not any("secret-endpoint" in line for line in raw_logs)
