// Calendar dates as the API writes them: "2026-12-26", with no time and no time zone.
// They are read and shown as UTC, so the browser's own zone can never move them a day.

const DAY_MS = 24 * 60 * 60 * 1000;

function asUtc(isoDate: string): Date {
  return new Date(`${isoDate}T00:00:00Z`);
}

/** The date `days` after this one. */
export function addDays(isoDate: string, days: number): string {
  return new Date(asUtc(isoDate).getTime() + days * DAY_MS).toISOString().slice(0, 10);
}

/** How many days `to` is after `from` (negative: before). */
export function daysBetween(from: string, to: string): number {
  return Math.round((asUtc(to).getTime() - asUtc(from).getTime()) / DAY_MS);
}

/** Today in this browser's own time zone. */
export function browserToday(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${String(now.getFullYear())}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

const weekdayDate = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});

/** When a todo is due, in words: "3 days late", "Today", "Tomorrow", "Fri 1 Jan". */
export function dueText(dueDate: string | null, today: string): string {
  if (dueDate === null) return "No date";
  const days = daysBetween(today, dueDate);
  if (days < 0) return days === -1 ? "1 day late" : `${String(-days)} days late`;
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  const text = weekdayDate.format(asUtc(dueDate)).replace(",", "");
  // Another year: without it, "Fri 1 Jan" could be any year.
  return dueDate.slice(0, 4) === today.slice(0, 4) || days < 180
    ? text
    : `${text} ${dueDate.slice(0, 4)}`;
}

const headingParts = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  timeZone: "UTC",
});
const monthName = new Intl.DateTimeFormat("en-GB", { month: "long", timeZone: "UTC" });

/** "Sat 26" */
export function shortDay(isoDate: string): string {
  return headingParts
    .formatToParts(asUtc(isoDate))
    .filter((p) => p.type === "weekday" || p.type === "day")
    .map((p) => p.value)
    .join(" ");
}

/** "Sat 26 December" */
export function longDay(isoDate: string): string {
  return `${shortDay(isoDate)} ${monthName.format(asUtc(isoDate))}`;
}

// ---- Months, for the calendar: "2026-12" ----

/** The month `count` after this one (negative: before). */
export function addMonths(month: string, count: number): string {
  const date = asUtc(`${month}-01`);
  date.setUTCMonth(date.getUTCMonth() + count);
  return date.toISOString().slice(0, 7);
}

/** Every date of the month. */
export function monthDays(month: string): string[] {
  const first = `${month}-01`;
  const count = daysBetween(first, `${addMonths(month, 1)}-01`);
  return Array.from({ length: count }, (_, i) => addDays(first, i));
}

/** Monday is 1, Sunday is 7. */
export function weekdayIndex(isoDate: string): number {
  return asUtc(isoDate).getUTCDay() || 7;
}

/** "December", or "January 2027" in another year than today's. */
export function monthTitle(month: string, today: string): string {
  const name = monthName.format(asUtc(`${month}-01`));
  const year = month.slice(0, 4);
  return year === today.slice(0, 4) ? name : `${name} ${year}`;
}

/** "Mon", or "Today" */
export function weekdayName(isoDate: string, today: string): string {
  return isoDate === today ? "Today" : (shortDay(isoDate).split(" ")[0] ?? "");
}

/** "Today, Sun 27", "Yesterday, Sat 26", "Tomorrow, Mon 28" or "Thu 31" */
export function dayHeading(isoDate: string, today: string): string {
  const near = { "-1": "Yesterday, ", "0": "Today, ", "1": "Tomorrow, " };
  const days = String(daysBetween(today, isoDate));
  return `${days in near ? near[days as keyof typeof near] : ""}${shortDay(isoDate)}`;
}
