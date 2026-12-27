import type { Calendar, CalendarHabit, CalendarTodo } from "../api/calendar";
import type { HabitDay } from "../api/habits";
import { HABIT_COLOURS } from "./tiles";

// What the calendar shows for one day (docs/bolts/calendar.md section 2).

export type DayItem =
  | { kind: "todo"; id: string; done: boolean; todo: CalendarTodo }
  | {
      kind: "habit";
      id: string;
      done: boolean;
      habit: CalendarHabit;
      cell: HabitDay;
      colour: number;
    };

/** The todos of a day, then the habits planned for it or checked in on it. */
export function dayItems(data: Calendar, day: string): DayItem[] {
  const items: DayItem[] = data.todos.items
    .filter((todo) => todo.day === day)
    .map((todo) => ({ kind: "todo", id: todo.todoId, done: todo.completed, todo }));
  data.habits?.items.forEach((habit, i) => {
    const cell = habit.days.find((d) => d.date === day);
    if (!cell || cell.state === "notScheduled" || cell.state === "beforeCreation") return;
    items.push({
      kind: "habit",
      id: habit.habitId,
      done: cell.state === "checked",
      habit,
      cell,
      colour: i % HABIT_COLOURS,
    });
  });
  return items;
}

export interface DaySummary {
  total: number;
  done: number;
  openTodos: number;
  look: "full" | "part" | "none";
}

/** How a day looks in the month. A list that was cut or not read may hide work, so then no
 * day is called finished. */
export function summarize(data: Calendar, day: string): DaySummary {
  const items = dayItems(data, day);
  const done = items.filter((i) => i.done).length;
  const complete = data.habits !== null && !data.habits.hasMore && !data.todos.hasMore;
  return {
    total: items.length,
    done,
    openTodos: items.filter((i) => i.kind === "todo" && !i.done).length,
    look: done === 0 ? "none" : done === items.length && complete ? "full" : "part",
  };
}
