import type { DashboardHabit } from "../api/dashboard";
import type { Priority, TodoSummary } from "../api/todos";
import { toRows, toTiles, weight } from "./tiles";

function todo(id: string, priority: Priority | null = null, completed = false): TodoSummary {
  return { todoId: id, title: id, dueDate: null, priority, completed, completedAt: null };
}
function habit(id: string, checkedToday = false): DashboardHabit {
  return { habitId: id, name: id, checkedToday, currentStreak: 0 };
}
const ids = (todos: TodoSummary[], habits: DashboardHabit[]) =>
  toRows(toTiles(todos, habits)).map((row) => row.map((t) => t.id));

it("gives the first todo a row, then pairs todos with habits", () => {
  expect(ids([todo("t1"), todo("t2"), todo("t3")], [habit("h1"), habit("h2")])).toEqual([
    ["t1"],
    ["t2", "h1"],
    ["t3", "h2"],
  ]);
});

it("pairs what is left when one kind runs out", () => {
  expect(ids([todo("t1"), todo("t2"), todo("t3"), todo("t4")], [])).toEqual([
    ["t1"],
    ["t2", "t3"],
    ["t4"],
  ]);
  expect(ids([], [habit("h1"), habit("h2"), habit("h3")])).toEqual([["h1"], ["h2", "h3"]]);
  expect(ids([], [])).toEqual([]);
});

it("does not move a tile when it is finished", () => {
  const habits = [habit("h1")];
  expect(ids([todo("t1", null, true), todo("t2")], habits)).toEqual(
    ids([todo("t1"), todo("t2")], habits),
  );
});

it("gives more room to open high priority, and little to finished rows", () => {
  expect(weight(toTiles([todo("t1", "high")], []))).toBe("high");
  expect(weight(toTiles([todo("t1", "high", true), todo("t2")], []))).toBe("normal");
  expect(weight(toTiles([todo("t1", "high", true)], [habit("h1", true)]))).toBe("done");
});
