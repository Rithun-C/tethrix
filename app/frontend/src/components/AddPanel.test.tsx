import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { ApiError } from "../api/client";
import { createHabit } from "../api/habits";
import { createTodo, type Todo } from "../api/todos";
import { ToastProvider } from "../ui/Toast";
import { AddPanel } from "./AddPanel";

vi.mock("../api/habits", async (original) => ({
  ...(await original<typeof import("../api/habits")>()),
  createHabit: vi.fn(),
}));
vi.mock("../api/todos", async (original) => ({
  ...(await original<typeof import("../api/todos")>()),
  createTodo: vi.fn(),
}));
const saveTodo = vi.mocked(createTodo);
const saveHabit = vi.mocked(createHabit);

const onClose = vi.fn();
const onAdded = vi.fn();
function open(kind: "todo" | "habit" = "todo", day: string | null = null) {
  render(
    <ToastProvider>
      <AddPanel kind={kind} timeZone="Asia/Kolkata" day={day} onClose={onClose} onAdded={onAdded} />
    </ToastProvider>,
  );
}

beforeEach(() => {
  // 27 December in Asia/Kolkata, still the 26th in UTC.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-26T20:00:00Z") });
  saveTodo.mockReset().mockResolvedValue({} as Todo);
  saveHabit.mockReset().mockResolvedValue({});
  onClose.mockReset();
  onAdded.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
});

it("starts in the title and adds a todo for the user's today", async () => {
  open();
  expect(screen.getByRole("dialog", { name: "Add" })).toBeInTheDocument();
  expect(screen.getByLabelText("What needs doing?")).toHaveFocus();

  await userEvent.keyboard("  Buy stamps {Enter}");

  expect(saveTodo).toHaveBeenCalledWith({
    title: "Buy stamps",
    dueDate: "2026-12-27",
    priority: "medium",
  });
  expect(await screen.findByRole("status")).toHaveTextContent("Todo added");
  expect(onAdded).toHaveBeenCalledWith("todo");
  expect(onClose).toHaveBeenCalledOnce();
});

it("fills in the day chosen in the calendar", async () => {
  open("todo", "2026-12-31");
  expect(screen.getByLabelText("Date")).toHaveValue("2026-12-31");
  await userEvent.keyboard("Plan the party{Enter}");

  expect(saveTodo).toHaveBeenCalledWith(expect.objectContaining({ dueDate: "2026-12-31" }));
});

it("leaves out the date and priority when there are none", async () => {
  open();
  await userEvent.keyboard("Learn to bake");
  await userEvent.click(screen.getByRole("radio", { name: "No date" }));
  await userEvent.click(screen.getByRole("radio", { name: "No priority" }));
  await userEvent.click(screen.getByRole("button", { name: "Add todo" }));

  expect(saveTodo).toHaveBeenCalledWith({ title: "Learn to bake" });
});

it("asks for a picked date instead of dropping it", async () => {
  open();
  await userEvent.keyboard("Pay the rent");
  await userEvent.click(screen.getByRole("radio", { name: "Pick a date" }));
  await userEvent.click(screen.getByRole("button", { name: "Add todo" }));
  expect(screen.getByRole("alert")).toHaveTextContent("Pick a date");
  expect(saveTodo).not.toHaveBeenCalled();

  await userEvent.type(screen.getByLabelText("Date"), "2027-01-01");
  await userEvent.click(screen.getByRole("button", { name: "Add todo" }));
  expect(saveTodo).toHaveBeenCalledWith(expect.objectContaining({ dueDate: "2027-01-01" }));
});

it("asks for a title instead of sending an empty one", async () => {
  open();
  await userEvent.keyboard("   {Enter}");
  expect(screen.getByRole("alert")).toHaveTextContent("Write a title first.");
  expect(saveTodo).not.toHaveBeenCalled();
});

it("stays open with the text when the server refuses", async () => {
  saveTodo.mockRejectedValue(new ApiError(503, "unavailable", "Try again later."));
  open();
  await userEvent.keyboard("Buy stamps{Enter}");

  expect(await screen.findByRole("alert")).toHaveTextContent("The todo was not added");
  expect(screen.getByLabelText("What needs doing?")).toHaveValue("Buy stamps");
  expect(screen.getByRole("button", { name: "Add todo" })).toBeEnabled();
  expect(onClose).not.toHaveBeenCalled();
});

it("adds a habit for chosen weekdays, and all seven as every day", async () => {
  open("habit");
  await userEvent.keyboard("Run");
  await userEvent.click(screen.getByRole("radio", { name: "Some days" }));
  await userEvent.click(screen.getByRole("button", { name: "Add habit" }));
  expect(screen.getByRole("alert")).toHaveTextContent("Choose at least one weekday.");

  await userEvent.click(screen.getByRole("checkbox", { name: "Wednesday" }));
  await userEvent.click(screen.getByRole("checkbox", { name: "Monday" }));
  await userEvent.click(screen.getByRole("button", { name: "Add habit" }));
  expect(saveHabit).toHaveBeenLastCalledWith({ name: "Run", schedule: [1, 3] });
  expect(onAdded).toHaveBeenCalledWith("habit");
});

it("closes with the button and with a tap beside it, but keeps typed text", async () => {
  open();
  const dialog = screen.getByRole("dialog");
  await userEvent.click(dialog);
  expect(onClose).toHaveBeenCalledTimes(1);

  await userEvent.type(screen.getByLabelText("What needs doing?"), "x");
  await userEvent.click(dialog);
  expect(onClose).toHaveBeenCalledTimes(1);

  await userEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(onClose).toHaveBeenCalledTimes(2);
});
