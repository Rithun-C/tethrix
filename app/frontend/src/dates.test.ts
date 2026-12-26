import { addDays, daysBetween, dueText, longDay, shortDay } from "./dates";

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
