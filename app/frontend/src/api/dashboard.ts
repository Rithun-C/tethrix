// The dashboard API (B9, US-50): everything the first screen shows, in one request.

import { apiFetch } from "./client";
import type { TodoSummary } from "./todos";

export interface DashboardHabit {
  habitId: string;
  name: string;
  checkedToday: boolean;
  currentStreak: number;
}

/** A short list; `hasMore` says the full page has more than is shown here. */
export interface Section<T> {
  items: T[];
  hasMore: boolean;
}

export interface Dashboard {
  /** The user's date today, in their time zone. */
  today: string;
  timeZone: string;
  todos: Section<TodoSummary>;
  /** null: the habits could not be read, the rest of the answer is still good. */
  habits: Section<DashboardHabit> | null;
}

export function getDashboard(signal?: AbortSignal): Promise<Dashboard> {
  return apiFetch<Dashboard>("/dashboard", { signal });
}
