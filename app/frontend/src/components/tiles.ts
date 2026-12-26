import type { DashboardHabit } from "../api/dashboard";
import type { TodoSummary } from "../api/todos";

// How the Today page lays out its tiles (docs/bolts/redesign-blocks.md section 4).

export type Tile =
  | { kind: "todo"; id: string; done: boolean; todo: TodoSummary }
  | { kind: "habit"; id: string; done: boolean; habit: DashboardHabit; colour: number };

/** Colour is never the only sign: the priority is also there in words. */
export const PRIORITY_WORDS = {
  high: "High priority",
  medium: "Medium priority",
  low: "Low priority",
} as const;

/** Up to this many items share the height of the screen; with more, the page scrolls. */
export const ROOMY_LIMIT = 8;
/** Habits take these colours in turn, on Today and on Habits. */
export const HABIT_COLOURS = 3;

export function toTiles(todos: TodoSummary[], habits: DashboardHabit[]): Tile[] {
  return [
    ...todos.map((todo): Tile => ({ kind: "todo", id: todo.todoId, done: todo.completed, todo })),
    ...habits.map((habit, i): Tile => ({
      kind: "habit",
      id: habit.habitId,
      done: habit.checkedToday,
      habit,
      colour: i % HABIT_COLOURS,
    })),
  ];
}

/**
 * The first tile gets a whole row. After it, each row pairs a todo with a habit; when one
 * kind runs out, the other is paired with itself. The order never depends on what is
 * done, so a finished tile stays where it is.
 */
export function toRows(tiles: Tile[]): Tile[][] {
  const todos = tiles.filter((t) => t.kind === "todo");
  const habits = tiles.filter((t) => t.kind === "habit");
  const first = todos.shift() ?? habits.shift();
  if (!first) return [];
  const rows: Tile[][] = [[first]];
  while (todos.length > 0 || habits.length > 0) {
    const left = todos.shift() ?? habits.shift();
    const right = habits.shift() ?? todos.shift();
    rows.push([left, right].filter((t) => t !== undefined));
  }
  return rows;
}

/** "high", "normal" or "done": how much of the screen a tile or row asks for. */
export function weight(tiles: Tile[]): "high" | "normal" | "done" {
  const open = tiles.filter((t) => !t.done);
  if (open.length === 0) return "done";
  return open.some((t) => t.kind === "todo" && t.todo.priority === "high") ? "high" : "normal";
}
