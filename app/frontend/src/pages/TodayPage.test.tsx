import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";

import { ApiError } from "../api/client";
import { getDashboard, type Dashboard, type DashboardHabit } from "../api/dashboard";
import { checkHabit } from "../api/habits";
import { updateTodo, type Todo, type TodoSummary } from "../api/todos";
import { ShellContext, type Shell } from "../components/shell";
import { ToastProvider } from "../ui/Toast";
import { TodayPage } from "./TodayPage";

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
const openAdd = vi.fn();
function page(added = { todo: 0, habit: 0 }) {
  const shell: Shell = { openAdd, openAccount: vi.fn(), setAddDay: vi.fn(), added, setTimeZone };
  return (
    <MemoryRouter>
      <ToastProvider>
        <ShellContext value={shell}>
          <TodayPage />
        </ShellContext>
      </ToastProvider>
    </MemoryRouter>
  );
}
const setTimeZone = vi.fn();
function renderPage() {
  return render(page());
}
/** A tile, by the title at the start of its name. */
const tile = (title: string) =>
  screen.findByRole("button", { name: (name) => name.startsWith(title) });

beforeEach(() => {
  load.mockReset().mockResolvedValue(dashboard());
  check.mockReset().mockResolvedValue(undefined);
  update.mockReset();
  openAdd.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
});

it("shows the day, todos and habits as tiles from one request", async () => {
  load.mockResolvedValue(
    dashboard({
      todos: { items: [todo({ dueDate: "2026-11-20", priority: "high" })], hasMore: false },
    }),
  );
  renderPage();

  expect(await screen.findByRole("heading", { name: "Sun 22: 2 to go" })).toBeInTheDocument();
  // Late, priority and kind are in words, not only in colour.
  expect(await tile("Water the plants")).toHaveAccessibleName(
    "Water the plants 2 days late Todo, High priority",
  );
  expect(await tile("Read")).toHaveAccessibleName("Read 2 in a row Habit");
  expect(load).toHaveBeenCalledOnce();
  expect(setTimeZone).toHaveBeenCalledWith("Asia/Kolkata");
});

it("offers to add something on an empty day", async () => {
  load.mockResolvedValue(
    dashboard({ todos: { items: [], hasMore: false }, habits: { items: [], hasMore: false } }),
  );
  renderPage();

  expect(await screen.findByRole("heading", { name: "Sun 22 November" })).toBeInTheDocument();
  expect(screen.getByText("Nothing due today")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Add a todo" }));
  await userEvent.click(screen.getByRole("button", { name: "Add a habit" }));
  expect(openAdd.mock.calls).toEqual([["todo"], ["habit"]]);
});

it("says when a list is longer than shown, and never calls that day done", async () => {
  load.mockResolvedValue(
    dashboard({
      todos: { items: [todo({ completed: true })], hasMore: true },
      habits: { items: [], hasMore: true },
    }),
  );
  renderPage();

  expect(await screen.findByRole("link", { name: "See more todos" })).toHaveAttribute(
    "href",
    "/todos",
  );
  expect(screen.getByRole("link", { name: "See more habits" })).toHaveAttribute("href", "/habits");
  expect(screen.queryByText("All done")).not.toBeInTheDocument();
});

it("finishes a todo at once, keeps it in place, and undoes it with a second tap", async () => {
  update.mockResolvedValueOnce(saved({ completed: true })).mockResolvedValueOnce(saved({}));
  renderPage();
  const button = await tile("Water the plants");

  await userEvent.click(button);
  expect(button).toHaveAttribute("aria-pressed", "true");
  expect(update).toHaveBeenLastCalledWith("t1", { completed: true });

  await userEvent.click(button);
  expect(button).toHaveAttribute("aria-pressed", "false");
  expect(update).toHaveBeenLastCalledWith("t1", { completed: false });
  expect(load).toHaveBeenCalledOnce();
});

it("puts a refused tick back and says why", async () => {
  update.mockRejectedValue(new ApiError(503, "unavailable", "Try again later."));
  renderPage();
  const button = await tile("Water the plants");

  await userEvent.click(button);

  expect(button).toHaveAttribute("aria-pressed", "false");
  expect(screen.getByRole("alert")).toHaveTextContent("The todo was not ticked off");
});

it("reloads when a todo is gone", async () => {
  update.mockRejectedValue(new ApiError(404, "not_found", "Not found."));
  renderPage();
  const button = await tile("Water the plants");
  load.mockResolvedValue(dashboard({ todos: { items: [], hasMore: false } }));

  await userEvent.click(button);

  expect(await screen.findByRole("heading", { name: "Sun 22: 1 to go" })).toBeInTheDocument();
  expect(button).not.toBeInTheDocument();
});

it("checks in, shows the server's streak and says when the day is done", async () => {
  update.mockResolvedValue(saved({ completed: true }));
  renderPage();
  await userEvent.click(await tile("Water the plants"));
  load.mockResolvedValue(
    dashboard({
      todos: { items: [], hasMore: false },
      habits: { items: [habit({ checkedToday: true, currentStreak: 3 })], hasMore: false },
    }),
  );

  await userEvent.click(await tile("Read"));

  expect(await screen.findByRole("heading", { name: "Sun 22: all done" })).toBeInTheDocument();
  expect(screen.getByText("1 todo and 1 habit finished today.")).toBeInTheDocument();
  expect(check).toHaveBeenCalledWith("h1", TODAY, true);
  // The finished tiles are folded away, and a wrong tap can still be undone.
  await userEvent.click(screen.getByRole("button", { name: /^Done today: 2/ }));
  expect(await tile("Read")).toHaveTextContent("3 in a row");
  expect(await tile("Water the plants")).toHaveAttribute("aria-pressed", "true");
});

it("shows a check-in at once, and an older answer cannot take it away", async () => {
  const two = { items: [habit(), habit({ habitId: "h2", name: "Walk" })], hasMore: false };
  load.mockResolvedValue(dashboard({ habits: two }));
  let done!: () => void;
  check.mockResolvedValueOnce(undefined).mockReturnValueOnce(
    new Promise<void>((resolve) => {
      done = resolve;
    }),
  );
  renderPage();
  await userEvent.click(await tile("Read"));
  await userEvent.click(await tile("Walk"));

  // The answer read after "Read" was saved does not know about "Walk" yet.
  expect(load).toHaveBeenCalledTimes(2);
  expect(await tile("Walk")).toHaveAttribute("aria-pressed", "true");
  expect(await tile("Walk")).toBeDisabled();
  await act(async () => {
    done();
    await Promise.resolve();
  });
  expect(load).toHaveBeenCalledTimes(3);
});

it("says when a check-in was refused, and reads the habits again", async () => {
  check.mockRejectedValue(new ApiError(409, "conflict", "It changed."));
  renderPage();

  await userEvent.click(await tile("Read"));

  expect(await screen.findByRole("alert")).toHaveTextContent("The check-in was not saved");
  expect(load).toHaveBeenCalledTimes(2);
});

it("shows a new item without losing the todos finished a moment ago", async () => {
  update.mockResolvedValue(saved({ completed: true }));
  const { rerender } = renderPage();
  await userEvent.click(await tile("Water the plants"));
  load.mockResolvedValue(
    dashboard({ todos: { items: [todo({ todoId: "t2", title: "Buy stamps" })], hasMore: false } }),
  );

  rerender(page({ todo: 1, habit: 0 }));

  expect(await tile("Buy stamps")).toHaveAttribute("aria-pressed", "false");
  expect(await tile("Water the plants")).toHaveAttribute("aria-pressed", "true");
});

it("folds what was already finished on a busy day, but not a tile finished now", async () => {
  const many = Array.from({ length: 9 }, (_, i) =>
    todo({ todoId: `t${String(i)}`, title: `Task ${String(i)}` }),
  );
  load.mockResolvedValue(
    dashboard({
      todos: { items: many, hasMore: false },
      habits: { items: [habit({ checkedToday: true })], hasMore: false },
    }),
  );
  update.mockResolvedValue(saved({ todoId: "t0", title: "Task 0", completed: true }));
  renderPage();

  await userEvent.click(await tile("Task 0"));

  expect(await tile("Task 0")).toHaveAttribute("aria-pressed", "true");
  expect(screen.queryByRole("button", { name: /^Read/ })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: /^Done today: 1/ }));
  expect(await tile("Read")).toBeInTheDocument();
});

it("offers another try when loading fails", async () => {
  load.mockRejectedValueOnce(new ApiError(0, "network_error", "Could not reach the server."));
  renderPage();

  expect(await screen.findByRole("alert")).toHaveTextContent("Your day could not be loaded");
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

  expect(await screen.findByText("Mon 23")).toBeInTheDocument();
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
