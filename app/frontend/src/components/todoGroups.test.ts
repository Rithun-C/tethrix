import type { TodoSummary } from "../api/todos";
import { groupOf, groupTodos } from "./todoGroups";

const TODAY = "2026-12-26";

it.each([
  ["2026-12-25", "Late"],
  ["2026-12-26", "Today"],
  ["2026-12-27", "Next 7 days"],
  ["2027-01-02", "Next 7 days"],
  ["2027-01-03", "Later"],
  [null, "No date"],
])("puts %s under %s", (dueDate, name) => {
  expect(groupOf(dueDate, TODAY)).toBe(name);
});

it("leaves out empty groups and keeps the order inside one", () => {
  const todo = (todoId: string, dueDate: string | null): TodoSummary => ({
    todoId,
    title: todoId,
    dueDate,
    priority: null,
    completed: false,
    completedAt: null,
  });
  const groups = groupTodos([todo("a", TODAY), todo("b", null), todo("c", null)], TODAY);
  expect(groups.map((g) => [g.name, g.todos.map((t) => t.todoId)])).toEqual([
    ["Today", ["a"]],
    ["No date", ["b", "c"]],
  ]);
});
