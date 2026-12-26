import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";

import { ApiError } from "../api/client";
import { getDashboard, type Dashboard, type DashboardHabit } from "../api/dashboard";
import { checkHabit } from "../api/habits";
import { updateTodo, type Todo, type TodoSummary } from "../api/todos";
import { ToastProvider } from "../ui/Toast";
import { DashboardPage } from "./DashboardPage";

vi.mock("../api/dashboard", () => ({ getDashboard: vi.fn() }));
vi.mock("../api/habits", async (original) => ({
  ...(await original<typeof import("../api/habits")>()),
  checkHabit: vi.fn(),
}));
vi.mock("../api/todos", async (original) => ({
  ...(await original<typeof import("../api/todos")>()),
  updateTodo: vi.fn(),
}));
const load = vi.mocked(getDashboard);
const check = vi.mocked(checkHabit);
const update = vi.mocked(updateTodo);

const TODAY = "2026-11-22";

function todo(fields: Partial<TodoSummary> = {}): TodoSummary {
  return {
    todoId: "t1",
    title: "Water the plants",
    dueDate: TODAY,
    priority: null,
    completed: false,
    completedAt: null,
    ...fields,
  };
}
function habit(fields: Partial<DashboardHabit> = {}): DashboardHabit {
  return { habitId: "h1", name: "Read", checkedToday: false, currentStreak: 2, ...fields };
}
function dashboard(fields: Partial<Dashboard> = {}): Dashboard {
  return {
    today: TODAY,
    timeZone: "Asia/Kolkata",
    todos: { items: [todo()], hasMore: false },
    habits: { items: [habit()], hasMore: false },
    ...fields,
  };
}
function saved(fields: Partial<TodoSummary>): Todo {
  return { ...todo(fields), notes: null, createdAt: "", updatedAt: "" };
}
function renderPage() {
  return render(
    <MemoryRouter>
      <ToastProvider>
        <DashboardPage />
      </ToastProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  load.mockReset().mockResolvedValue(dashboard());
  check.mockReset().mockResolvedValue(undefined);
  update.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
});

it("shows the day, todos and habits from one request", async () => {
  load.mockResolvedValue(
    dashboard({ todos: { items: [todo({ dueDate: "2026-11-20" })], hasMore: false } }),
  );
  renderPage();

  expect(await screen.findByText("Sunday, 22 November 2026")).toBeInTheDocument();
  const todos = screen.getByRole("list", { name: "Todos due today or overdue" });
  expect(within(todos).getByText("Overdue")).toBeInTheDocument();
  const habits = screen.getByRole("list", { name: "Habits due today" });
  expect(within(habits).getByText("Streak: 2")).toBeInTheDocument();
  expect(load).toHaveBeenCalledOnce();
});

it("says when there is nothing to do, and links to both pages", async () => {
  load.mockResolvedValue(
    dashboard({ todos: { items: [], hasMore: false }, habits: { items: [], hasMore: false } }),
  );
  renderPage();

  expect(await screen.findByText("Nothing due today or overdue.")).toBeInTheDocument();
  expect(screen.getByText("No habits scheduled today.")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Open todos" })).toHaveAttribute("href", "/todos");
  expect(screen.getByRole("link", { name: "Open habits" })).toHaveAttribute("href", "/habits");
});

it("says when a list is longer than shown", async () => {
  load.mockResolvedValue(
    dashboard({ todos: { items: [todo()], hasMore: true }, habits: { items: [], hasMore: true } }),
  );
  renderPage();

  expect(await screen.findByRole("link", { name: "See more todos" })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "See more habits" })).toBeInTheDocument();
  expect(screen.queryByText("No habits scheduled today.")).not.toBeInTheDocument();
});

it("ticks a todo at once and keeps it in place", async () => {
  update.mockResolvedValue(saved({ completed: true }));
  renderPage();
  const box = await screen.findByRole("checkbox", { name: "Done: Water the plants" });

  await userEvent.click(box);

  expect(box).toBeChecked();
  expect(update).toHaveBeenCalledWith("t1", { completed: true });
  expect(load).toHaveBeenCalledOnce();
});

it("puts a refused tick back and says why", async () => {
  update.mockRejectedValue(new ApiError(503, "unavailable", "Try again later."));
  renderPage();
  const box = await screen.findByRole("checkbox", { name: "Done: Water the plants" });

  await userEvent.click(box);

  expect(box).not.toBeChecked();
  expect(screen.getByRole("alert")).toHaveTextContent("The todo was not ticked off");
});

it("reloads when a todo is gone", async () => {
  update.mockRejectedValue(new ApiError(404, "not_found", "Not found."));
  renderPage();
  const box = await screen.findByRole("checkbox", { name: "Done: Water the plants" });
  load.mockResolvedValue(dashboard({ todos: { items: [], hasMore: false } }));

  await userEvent.click(box);

  expect(await screen.findByText("Nothing due today or overdue.")).toBeInTheDocument();
});

it("checks in, shows the server's streak and keeps a ticked todo on screen", async () => {
  update.mockResolvedValue(saved({ completed: true }));
  renderPage();
  await userEvent.click(await screen.findByRole("checkbox", { name: "Done: Water the plants" }));
  load.mockResolvedValue(
    dashboard({
      todos: { items: [], hasMore: false },
      habits: { items: [habit({ checkedToday: true, currentStreak: 3 })], hasMore: false },
    }),
  );

  await userEvent.click(screen.getByRole("button", { name: "Check in: Read" }));

  expect(await screen.findByText("Streak: 3")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Undo check-in: Read" })).toBeEnabled();
  expect(check).toHaveBeenCalledWith(expect.objectContaining({ habitId: "h1" }), TODAY);
  expect(screen.getByRole("checkbox", { name: "Done: Water the plants" })).toBeChecked();
});

it("waits for the server before showing a check-in", async () => {
  let release!: () => void;
  check.mockReturnValue(
    new Promise<void>((resolve) => {
      release = resolve;
    }),
  );
  renderPage();
  const button = await screen.findByRole("button", { name: "Check in: Read" });

  await userEvent.click(button);

  expect(button).toBeDisabled();
  expect(screen.getByText("Streak: 2")).toBeInTheDocument();
  await act(async () => {
    release();
    await Promise.resolve();
  });
  expect(await screen.findByRole("button", { name: "Check in: Read" })).toBeEnabled();
});

it("says when a check-in was refused, and reads the habits again", async () => {
  check.mockRejectedValue(new ApiError(409, "conflict", "It changed."));
  renderPage();

  await userEvent.click(await screen.findByRole("button", { name: "Check in: Read" }));

  expect(await screen.findByRole("alert")).toHaveTextContent("The check-in was not saved");
  expect(load).toHaveBeenCalledTimes(2);
});

it("offers another try when loading fails", async () => {
  load.mockRejectedValueOnce(new ApiError(0, "network_error", "Could not reach the server."));
  renderPage();

  expect(await screen.findByRole("alert")).toHaveTextContent("The dashboard could not be loaded");
  await userEvent.click(screen.getByRole("button", { name: "Try again" }));

  expect(await screen.findByText("Water the plants")).toBeInTheDocument();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("shows the todos when only the habits failed", async () => {
  load.mockResolvedValue(dashboard({ habits: null }));
  renderPage();

  expect(await screen.findByText("Water the plants")).toBeInTheDocument();
  expect(screen.getByRole("alert")).toHaveTextContent("Your habits could not be loaded");
});

it("reloads on return to the tab only when the day has changed", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-22T10:00:00Z") });
  renderPage();
  await screen.findByText("Water the plants");

  act(() => {
    window.dispatchEvent(new Event("focus"));
  });
  expect(load).toHaveBeenCalledOnce();

  vi.setSystemTime(new Date("2026-11-22T20:00:00Z")); // the 23rd in Asia/Kolkata
  load.mockResolvedValue(dashboard({ today: "2026-11-23" }));
  act(() => {
    window.dispatchEvent(new Event("focus"));
  });

  expect(await screen.findByText("Monday, 23 November 2026")).toBeInTheDocument();
});

it("renders HTML-looking titles and names as text", async () => {
  const payload = '<img src=x onerror="alert(1)">';
  load.mockResolvedValue(
    dashboard({
      todos: { items: [todo({ title: payload })], hasMore: false },
      habits: { items: [habit({ name: payload })], hasMore: false },
    }),
  );
  const { container } = renderPage();

  expect(await screen.findAllByText(payload)).toHaveLength(2);
  expect(container.querySelector("img")).toBeNull();
});
