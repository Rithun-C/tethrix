"""The calendar API against DynamoDB Local, with signed tokens and two users."""

from datetime import UTC, date, datetime
from typing import TYPE_CHECKING, Any

import pytest
from botocore.exceptions import ReadTimeoutError
from fastapi import FastAPI
from fastapi.testclient import TestClient

from api import habits, todos
from api.habits import HabitReadLimit
from api.routes.calendar import month_range
from tests.conftest import FakeClock

if TYPE_CHECKING:
    pass

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures("todos_db", "habits_db")]
URL = "/api/v1/calendar"
DAY = "2026-11-22"  # Sunday; FakeClock defaults to 06:00 UTC, Alice lives in Asia/Kolkata.


def add_todo(client: TestClient, title: str, due: str | None = None) -> str:
    response = client.post("/api/v1/todos", json={"title": title, "dueDate": due})
    assert response.status_code == 201, response.text
    return str(response.json()["todoId"])


def finish(client: TestClient, todo_id: str) -> None:
    done = client.patch(f"/api/v1/todos/{todo_id}", json={"completed": True})
    assert done.status_code == 200


def add_habit(client: TestClient, name: str, schedule: Any = "daily") -> str:
    response = client.post("/api/v1/habits", json={"name": name, "schedule": schedule})
    assert response.status_code == 201, response.text
    return str(response.json()["habitId"])


def check_in(client: TestClient, habit_id: str, day: str = DAY) -> None:
    assert client.put(f"/api/v1/habits/{habit_id}/checkins/{day}").status_code == 204


def get(client: TestClient, month: str | None = None) -> dict[str, Any]:
    response = client.get(URL, params={"month": month} if month else None)
    assert response.status_code == 200, response.text
    result: dict[str, Any] = response.json()
    return result


def titles(body: dict[str, Any]) -> dict[str, str]:
    return {t["title"]: t["day"] for t in body["todos"]["items"]}


@pytest.mark.parametrize(
    ("month", "last"), [("2026-12", 31), ("2026-11", 30), ("2027-02", 28), ("2028-02", 29)]
)
def test_month_range(month: str, last: int) -> None:
    year, number = map(int, month.split("-"))
    assert month_range(month) == (date(year, number, 1), date(year, number, last))


def test_an_empty_current_month(alice: TestClient) -> None:
    assert get(alice) == {
        "today": DAY,
        "timeZone": "Asia/Kolkata",
        "month": "2026-11",
        "checkInFrom": "2026-11-16",
        "todos": {"items": [], "hasMore": False},
        "habits": {"items": [], "hasMore": False},
    }


def test_open_todos_stand_on_their_due_date(alice: TestClient) -> None:
    for due in ("2026-10-31", "2026-11-01", "2026-11-30", "2026-12-01"):
        add_todo(alice, due, due)
    add_todo(alice, "Undated")

    assert titles(get(alice)) == {"2026-11-01": "2026-11-01", "2026-11-30": "2026-11-30"}
    assert titles(get(alice, "2026-12")) == {"2026-12-01": "2026-12-01"}


def test_finished_todos_stand_on_the_day_they_were_finished(
    alice: TestClient, clock: FakeClock
) -> None:
    finish(alice, add_todo(alice, "Due later", "2026-12-24"))
    finish(alice, add_todo(alice, "Undated"))
    # 18:29:59 UTC is the last second of the 30th in Kolkata; 18:30 is the 1st.
    clock.now = datetime(2026, 11, 30, 18, 29, 59, tzinfo=UTC)
    finish(alice, add_todo(alice, "Last second"))
    clock.now = datetime(2026, 11, 30, 18, 30, tzinfo=UTC)
    finish(alice, add_todo(alice, "Midnight"))

    november = get(alice, "2026-11")
    assert titles(november) == {"Due later": DAY, "Undated": DAY, "Last second": "2026-11-30"}
    assert all(t["completed"] for t in november["todos"]["items"])
    assert titles(get(alice, "2026-12")) == {"Midnight": "2026-12-01"}


def test_todos_stop_at_the_limit_and_say_so(
    alice: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(todos, "MONTH_MAX", 2)
    for number in range(3):
        add_todo(alice, f"Todo {number}", DAY)

    section = get(alice)["todos"]

    assert len(section["items"]) == 2
    assert section["hasMore"] is True


def test_habit_days(alice: TestClient, clock: FakeClock) -> None:
    habit = add_habit(alice, "Gym", [1, 3, 5, 7])
    check_in(alice, habit)
    clock.now = datetime(2026, 11, 25, 6, tzinfo=UTC)

    (item,) = get(alice)["habits"]["items"]

    assert (item["habitId"], item["name"]) == (habit, "Gym")
    assert len(item["days"]) == 30
    states = {cell["date"][-2:]: cell["state"] for cell in item["days"]}
    assert states["21"] == "beforeCreation"
    assert states["22"] == "checked"
    assert states["23"] == "missed"
    assert states["24"] == "notScheduled"
    assert states["25"] == "pending"
    assert states["26"] == "notScheduled"
    assert states["27"] == "upcoming"


def test_only_check_ins_of_that_month_are_read(alice: TestClient, clock: FakeClock) -> None:
    habit = add_habit(alice, "Read")
    clock.now = datetime(2026, 12, 1, 6, tzinfo=UTC)
    for day in ("2026-11-29", "2026-11-30", "2026-12-01"):
        check_in(alice, habit, day)

    for month, days in (("2026-11", ["29", "30"]), ("2026-12", ["01"])):
        cells = get(alice, month)["habits"]["items"][0]["days"]
        assert [c["date"][-2:] for c in cells if c["state"] == "checked"] == days


def test_archived_and_not_yet_created_habits_are_left_out(alice: TestClient) -> None:
    add_habit(alice, "Active")
    archived = add_habit(alice, "Archived")
    patched = alice.patch(f"/api/v1/habits/{archived}", json={"version": 1, "archived": True})
    assert patched.status_code == 200

    assert [h["name"] for h in get(alice)["habits"]["items"]] == ["Active"]
    assert get(alice, "2026-10")["habits"]["items"] == []


def test_habits_stop_at_the_cap(alice: TestClient) -> None:
    for number in range(habits.DUE_MAX + 1):
        add_habit(alice, f"Habit {number}")

    section = get(alice)["habits"]

    assert len(section["items"]) == habits.DUE_MAX
    assert section["hasMore"] is True


def test_only_the_callers_data(alice: TestClient, bob: TestClient) -> None:
    for client, name in ((alice, "Alice"), (bob, "Bob")):
        add_todo(client, f"{name} open", DAY)
        finish(client, add_todo(client, f"{name} done"))
        check_in(client, add_habit(client, f"{name} habit"))

    for client, name in ((alice, "Alice"), (bob, "Bob")):
        body = get(client)
        assert set(titles(body)) == {f"{name} open", f"{name} done"}
        assert [h["name"] for h in body["habits"]["items"]] == [f"{name} habit"]
    # A user named in the address changes nothing.
    assert bob.get(URL, params={"userId": "alice"}).json() == get(bob)


@pytest.mark.parametrize(
    "month", ["", "2026", "2026-13", "2026-00", "2026-1", "2026-12-01", "1999-12", "2026-12\n"]
)
def test_a_bad_month_is_refused(alice: TestClient, month: str) -> None:
    assert alice.get(URL, params={"month": month}).status_code == 400


def test_a_sign_in_is_needed(client: TestClient) -> None:
    assert client.get(URL).status_code == 401


@pytest.mark.parametrize(
    "error", [HabitReadLimit(), ReadTimeoutError(endpoint_url="http://secret-endpoint")]
)
def test_todos_survive_when_habits_cannot_be_read(
    app: FastAPI,
    alice: TestClient,
    raw_logs: list[str],
    monkeypatch: pytest.MonkeyPatch,
    error: Exception,
) -> None:
    add_todo(alice, "Still here", DAY)

    def fail(*_: object) -> None:
        raise error

    monkeypatch.setattr(app.state.habits, "month", fail)
    body = get(alice)

    assert body["habits"] is None
    assert titles(body) == {"Still here": DAY}
    assert not any("secret-endpoint" in line or "Still here" in line for line in raw_logs)
