// The calendar API (docs/bolts/calendar.md): one month of todos and habits, by day.

import { apiFetch } from "./client";
import type { Section } from "./dashboard";
import type { HabitDay } from "./habits";
import type { TodoSummary } from "./todos";

export interface CalendarTodo extends TodoSummary {
  /** The day it stands on: its due date, or the day it was finished. */
  day: string;
}

export interface CalendarHabit {
  habitId: string;
  name: string;
  /** One for each day of the month. */
  days: HabitDay[];
}

export interface Calendar {
  /** The user's date today, in their time zone. */
  today: string;
  timeZone: string;
  /** "2026-12" */
  month: string;
  /** The first day that can still be checked in. */
  checkInFrom: string;
  todos: Section<CalendarTodo>;
  /** null: the habits could not be read, the rest of the answer is still good. */
  habits: Section<CalendarHabit> | null;
}

/** Without a month: the current one, in the user's time zone. */
export function getCalendar(month: string | null, signal?: AbortSignal): Promise<Calendar> {
  return apiFetch<Calendar>(`/calendar${month ? `?month=${month}` : ""}`, { signal });
}
