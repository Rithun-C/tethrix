import {
  addDays,
  addMonths,
  dayHeading,
  daysBetween,
  dueText,
  longDay,
  monthDays,
  monthTitle,
  shortDay,
  weekdayIndex,
} from "./dates";

it("counts days across months, years and clock changes", () => {
  expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
  expect(daysBetween("2026-03-28", "2026-03-30")).toBe(2);
});

it.each([
  ["2026-12-23", "3 days late"],
  ["2026-12-25", "1 day late"],
  ["2026-12-26", "Today"],
  ["2026-12-27", "Tomorrow"],
  ["2027-01-01", "Fri 1 Jan"],
  ["2028-01-01", "Sat 1 Jan 2028"],
  [null, "No date"],
])("says when %s is due, in words", (dueDate, text) => {
  expect(dueText(dueDate, "2026-12-26")).toBe(text);
});

it("writes the day for the heading", () => {
  expect(shortDay("2026-12-26")).toBe("Sat 26");
  expect(longDay("2026-12-26")).toBe("Sat 26 December");
});

it("moves between months and lists their days", () => {
  expect(addMonths("2026-12", 1)).toBe("2027-01");
  expect(addMonths("2027-01", -1)).toBe("2026-12");
  expect(monthDays("2028-02")).toHaveLength(29);
  expect(monthDays("2026-12").at(-1)).toBe("2026-12-31");
  expect(weekdayIndex("2026-12-27")).toBe(7);
  expect(weekdayIndex("2026-12-28")).toBe(1);
});

it("names months and near days", () => {
  expect(monthTitle("2026-12", "2026-12-27")).toBe("December");
  expect(monthTitle("2027-01", "2026-12-27")).toBe("January 2027");
  expect(dayHeading("2026-12-26", "2026-12-27")).toBe("Yesterday, Sat 26");
  expect(dayHeading("2026-12-31", "2026-12-27")).toBe("Thu 31");
});
