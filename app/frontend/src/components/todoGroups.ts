import type { TodoSummary } from "../api/todos";
import { daysBetween } from "../dates";

// The Open view of the Todos page groups by how soon a todo is due.

const GROUPS = ["Late", "Today", "Next 7 days", "Later", "No date"] as const;
export type GroupName = (typeof GROUPS)[number];

export function groupOf(dueDate: string | null, today: string): GroupName {
  if (dueDate === null) return "No date";
  const days = daysBetween(today, dueDate);
  if (days < 0) return "Late";
  if (days === 0) return "Today";
  return days <= 7 ? "Next 7 days" : "Later";
}

/** The groups that have something in them, each in the order the todos came in. */
export function groupTodos(
  todos: TodoSummary[],
  today: string,
): { name: GroupName; todos: TodoSummary[] }[] {
  return GROUPS.map((name) => ({
    name,
    todos: todos.filter((t) => groupOf(t.dueDate, today) === name),
  })).filter((group) => group.todos.length > 0);
}
