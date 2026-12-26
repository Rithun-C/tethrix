import { apiFetch } from "./client";

export type Schedule = "daily" | number[];
export type HistoryState = "beforeCreation" | "checked" | "notScheduled" | "pending" | "missed";
export interface HabitFields {
  name: string;
  schedule: Schedule;
}
export interface Habit extends HabitFields {
  habitId: string;
  archived: boolean;
  version: number;
  createdDate: string;
  createdAt: string;
  updatedAt: string;
  dueToday: boolean;
  checkedToday: boolean;
  currentStreak: number;
  longestStreak: number;
  history: { date: string; state: HistoryState; scheduled: boolean }[];
}
export interface HabitPage {
  items: Habit[];
  nextCursor: string | null;
  today: string;
  timeZone: string;
}
export function listHabits(
  archived: boolean,
  cursor?: string,
  signal?: AbortSignal,
): Promise<HabitPage> {
  const params = new URLSearchParams({ archived: String(archived) });
  if (cursor) params.set("cursor", cursor);
  return apiFetch<HabitPage>(`/habits?${params.toString()}`, { signal });
}
export function createHabit(fields: HabitFields): Promise<unknown> {
  return apiFetch("/habits", { method: "POST", body: fields });
}
export function updateHabit(
  habit: Habit,
  changes: Partial<HabitFields> & { archived?: boolean },
): Promise<unknown> {
  return apiFetch(`/habits/${encodeURIComponent(habit.habitId)}`, {
    method: "PATCH",
    body: { ...changes, version: habit.version },
  });
}
export function checkHabit(
  habit: Pick<Habit, "habitId" | "checkedToday">,
  today: string,
): Promise<void> {
  return apiFetch(
    `/habits/${encodeURIComponent(habit.habitId)}/checkins/${encodeURIComponent(today)}`,
    {
      method: habit.checkedToday ? "DELETE" : "PUT",
    },
  );
}

/** Format in the server's profile zone, never the browser's default zone. */
export function profileDate(timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}
