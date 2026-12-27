import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";

import { getCalendar, type Calendar, type CalendarTodo } from "../api/calendar";
import { ApiError } from "../api/client";
import { checkHabit, type HabitDay, type HistoryState } from "../api/habits";
import { updateTodo, type Todo } from "../api/todos";
import { ShellContext, type Shell } from "../components/shell";
import { monthDays } from "../dates";
import { ToastProvider } from "../ui/Toast";
import { CalendarPage } from "./CalendarPage";

vi.mock("../api/calendar", () => ({ getCalendar: vi.fn() }));
vi.mock("../api/habits", async (original) => ({
  ...(await original<typeof import("../api/habits")>()),
  checkHabit: vi.fn(),
}));
vi.mock("../api/todos", async (original) => ({
  ...(await original<typeof import("../api/todos")>()),
  updateTodo: vi.fn(),
}));
const load = vi.mocked(getCalendar);
const check = vi.mocked(checkHabit);
const update = vi.mocked(updateTodo);

const TODAY = "2026-12-27";

function todo(fields: Partial<CalendarTodo> = {}): CalendarTodo {
  return {
    todoId: "t1",
    title: "Pay the bill",
    dueDate: "2026-12-26",
    priority: "high",
    completed: false,
    completedAt: null,
    day: "2026-12-26",
    ...fields,
  };
}
/** A daily habit made on the 15th, missed except where `states` says otherwise. */
function days(month: string, states: Partial<Record<string, HistoryState>> = {}): HabitDay[] {
  return monthDays(month).map((date) => ({
    date,
    scheduled: true,
    state:
      states[date] ??
      (date < "2026-12-15"
        ? "beforeCreation"
        : date < TODAY
          ? "missed"
          : date === TODAY
            ? "pending"
            : "upcoming"),
  }));
}
function calendar(fields: Partial<Calendar> = {}): Calendar {
  const month = fields.month ?? "2026-12";
  return {
    today: TODAY,
    timeZone: "Asia/Kolkata",
    month,
    checkInFrom: "2026-12-21",
    todos: { items: [todo()], hasMore: false },
    habits: {
      items: [{ habitId: "h1", name: "Read", days: days(month, { "2026-12-25": "checked" }) }],
      hasMore: false,
    },
    ...fields,
  };
}
const setAddDay = vi.fn();
function renderPage() {
  const shell: Shell = {
    openAdd: vi.fn(),
    openAccount: vi.fn(),
    setAddDay,
    added: { todo: 0, habit: 0 },
    setTimeZone: vi.fn(),
  };
  return render(
    <MemoryRouter>
      <ToastProvider>
        <ShellContext value={shell}>
          <CalendarPage />
        </ShellContext>
      </ToastProvider>
    </MemoryRouter>,
  );
}
/** A square of the month, by the date its name starts with. */
const day = (date: string) =>
  screen.findByRole("button", { name: (name) => name.startsWith(`${date} December`) });
const row = (title: string) =>
  screen.getByRole("button", { name: (name) => name.startsWith(title) });

beforeEach(() => {
  load
    .mockReset()
    .mockImplementation((month) =>
      Promise.resolve(
        month && month !== "2026-12"
          ? calendar({ month, todos: { items: [], hasMore: false } })
          : calendar(),
      ),
    );
  check.mockReset().mockResolvedValue(undefined);
  update.mockReset().mockResolvedValue({} as Todo);
  setAddDay.mockReset();
});

it("opens on today and says in words how each day went", async () => {
  renderPage();

  expect(await screen.findByRole("heading", { name: "December" })).toBeVisible();
  expect(load).toHaveBeenCalledExactlyOnceWith(null, expect.any(AbortSignal));
  expect(await day("Sun 27")).toHaveAttribute("aria-pressed", "true");
  expect(await day("Sun 27")).toHaveAttribute("aria-current", "date");
  expect(screen.getByRole("heading", { name: /^Today, Sun 27/ })).toBeVisible();
  expect(await day("Fri 25")).toHaveAccessibleName("Fri 25 December, 1 of 1 done");
  expect(await day("Fri 25")).toHaveClass("day-look-full");
  expect(await day("Sat 26")).toHaveAccessibleName("Sat 26 December, 0 of 2 done, 1 open todo");
  expect(await day("Tue 1")).toHaveAccessibleName("Tue 1 December");
});

it("shows a day and ticks its todo and habit at once", async () => {
  renderPage();
  await userEvent.click(await day("Sat 26"));

  expect(screen.getByRole("heading", { name: /^Yesterday, Sat 26/ })).toHaveTextContent(
    "0 of 2 done",
  );
  expect(row("Pay the bill")).toHaveAccessibleName("Pay the bill Late High priority");
  expect(row("Read")).toHaveAccessibleName("Read Habit, missed");
  // The same month: nothing is read again.
  await userEvent.click(row("Pay the bill"));
  await userEvent.click(row("Read"));

  expect(update).toHaveBeenCalledExactlyOnceWith("t1", { completed: true });
  expect(check).toHaveBeenCalledExactlyOnceWith("h1", "2026-12-26", true);
  expect(row("Pay the bill")).toHaveAttribute("aria-pressed", "true");
  expect(row("Read")).toHaveAttribute("aria-pressed", "true");
  expect(await day("Sat 26")).toHaveClass("day-look-full");
  await userEvent.click(row("Read"));
  expect(check).toHaveBeenLastCalledWith("h1", "2026-12-26", false);
  expect(row("Read")).toHaveAccessibleName("Read Habit, missed");
});

it("puts a refused tick back and says why", async () => {
  check.mockRejectedValue(new ApiError(503, "service_unavailable", "Try later."));
  renderPage();
  await day("Sun 27");
  await userEvent.click(row("Read"));

  expect(await screen.findByText("The tick was not saved")).toBeVisible();
  expect(screen.getByText("Try later.")).toBeVisible();
  expect(row("Read")).toHaveAttribute("aria-pressed", "false");
});

it("locks habits that are too long ago or still to come", async () => {
  renderPage();
  await userEvent.click(await day("Sun 20"));
  expect(row("Read")).toBeDisabled();
  await userEvent.click(await day("Thu 31"));
  expect(row("Read")).toBeDisabled();
  expect(row("Read")).toHaveAccessibleName("Read Habit, planned");
  await userEvent.click(await day("Mon 21"));
  expect(row("Read")).toBeEnabled();
});

it("moves between months and comes back to today", async () => {
  renderPage();
  await day("Sun 27");
  expect(screen.queryByRole("button", { name: "Today" })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Next month" }));

  expect(screen.getByRole("heading", { name: "January 2027" })).toBeVisible();
  expect(load).toHaveBeenLastCalledWith("2027-01", expect.any(AbortSignal));
  expect(await screen.findByRole("heading", { name: /^Fri 1/ })).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Today" }));
  expect(await day("Sun 27")).toHaveAttribute("aria-pressed", "true");
});

it("shows no old colours or items while another month is loading", async () => {
  renderPage();
  await day("Sun 27");
  load.mockReturnValueOnce(new Promise(() => undefined));
  await userEvent.click(screen.getByRole("button", { name: "Previous month" }));

  expect(screen.getByText("Loading...")).toBeVisible();
  expect(screen.queryByText("Read")).toBeNull();
  const first = screen.getByRole("button", { name: "Sun 1 November" });
  expect(first).toHaveClass("day-look-plain", "day-column-7");
});

it("tells the + button which day is chosen, and forgets it on leaving", async () => {
  const { unmount } = renderPage();
  await userEvent.click(await day("Thu 31"));
  expect(setAddDay).toHaveBeenLastCalledWith("2026-12-31");
  unmount();
  expect(setAddDay).toHaveBeenLastCalledWith(null);
});

it("never calls a day finished when something is missing", async () => {
  load.mockResolvedValue(
    calendar({
      todos: { items: [todo({ completed: true })], hasMore: true },
      habits: null,
    }),
  );
  renderPage();
  expect(await day("Sat 26")).toHaveClass("day-look-part");
  expect(screen.getByText("Your habits could not be loaded")).toBeVisible();
  expect(screen.getByRole("link", { name: "All todos" })).toHaveAttribute("href", "/todos");
});

it("offers another try after a failure", async () => {
  load.mockRejectedValueOnce(new Error("offline"));
  renderPage();
  await userEvent.click(await screen.findByRole("button", { name: "Try again" }));
  expect(await day("Sun 27")).toBeVisible();
  expect(screen.queryByText("Your calendar could not be loaded")).toBeNull();
});

it("renders HTML-looking text as text", async () => {
  const title = '<img src=x onerror="alert(1)">';
  load.mockResolvedValue(
    calendar({ todos: { items: [todo({ title, day: TODAY })], hasMore: false } }),
  );
  const { container } = renderPage();
  await day("Sun 27");
  const list = screen.getByRole("region", { name: "Sun 27 December" });
  expect(within(list).getByText(title)).toBeVisible();
  expect(container.querySelector("img")).toBeNull();
});
