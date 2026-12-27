import type { HabitDay } from "../api/habits";

// One day of one habit, on the Habits page and in the calendar.

/** The server refuses anything else: too long ago, still to come, or not planned. */
export function canTap(day: HabitDay, checkInFrom: string, today: string): boolean {
  if (day.date < checkInFrom || day.date > today) return false;
  return day.state === "checked" || (day.scheduled && day.state !== "beforeCreation");
}

/** The day after a tap, as the server will answer it. */
export function withTick(day: HabitDay, checked: boolean, today: string): HabitDay {
  if (checked) return { ...day, state: "checked" };
  if (!day.scheduled) return { ...day, state: "notScheduled" };
  return { ...day, state: day.date === today ? "pending" : "missed" };
}
