import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { ApiError } from "../api/client";
import {
  checkHabit,
  createHabit,
  listHabits,
  updateHabit,
  type Habit,
  type HabitPage,
} from "../api/habits";
import { AuthProvider } from "../auth/AuthProvider";
import { FakeAuth } from "../auth/fakeAuth";
import { Layout } from "../components/Layout";
import { RequireAuth } from "../components/RequireAuth";
import { HabitsPage } from "./HabitsPage";

vi.mock("../api/habits", async (original) => ({
  ...(await original<typeof import("../api/habits")>()),
  listHabits: vi.fn(),
  createHabit: vi.fn(),
  updateHabit: vi.fn(),
  checkHabit: vi.fn(),
}));
const list = vi.mocked(listHabits);
const create = vi.mocked(createHabit);
const update = vi.mocked(updateHabit);
const check = vi.mocked(checkHabit);
const TODAY = "2026-12-11";
function habit(overrides: Partial<Habit> = {}): Habit {
  return {
    habitId: "01JD0000000000000000000000",
    name: "Read",
    schedule: "daily",
    archived: false,
    version: 1,
    createdDate: "2026-11-01",
    createdAt: "2026-11-01T00:00:00Z",
    updatedAt: "2026-11-01T00:00:00Z",
    dueToday: true,
    checkedToday: false,
    currentStreak: 2,
    longestStreak: 8,
    history: Array.from({ length: 30 }, (_, i) => ({
      date: new Date(Date.UTC(2026, 10, 12 + i)).toISOString().slice(0, 10),
      state: i === 29 ? "pending" : "checked",
      scheduled: true,
    })),
    ...overrides,
  };
}
function page(items = [habit()], overrides: Partial<HabitPage> = {}): HabitPage {
  return { items, nextCursor: null, today: TODAY, timeZone: "Asia/Kolkata", ...overrides };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function renderHabits(path = "/habits", auth = new FakeAuth()) {
  return render(
    <AuthProvider service={auth}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route element={<RequireAuth />}>
            <Route element={<Layout />}>
              <Route path="/habits" element={<HabitsPage />} />
            </Route>
          </Route>
        </Routes>
      </MemoryRouter>
    </AuthProvider>,
  );
}
async function ready() {
  return screen.findByRole("article", { name: "Read" });
}
async function editPanel() {
  await userEvent.click(within(await ready()).getByRole("button", { name: "Edit Read" }));
  return within(screen.getByRole("dialog", { name: "Edit habit" }));
}
beforeEach(() => {
  vi.clearAllMocks();
  list.mockReset();
  create.mockReset();
  update.mockReset();
  check.mockReset();
  list.mockResolvedValue(page());
  create.mockResolvedValue({});
  update.mockResolvedValue({});
  check.mockResolvedValue(undefined);
});
afterEach(() => {
  vi.useRealTimers();
});

it("shows the schedule, streaks and 30 labelled days", async () => {
  renderHabits();
  const card = await ready();
  expect(within(card).getByText(/Current streak/).parentElement).toHaveTextContent("2");
  expect(within(card).getByText("Every day, best 8")).toBeVisible();
  const cells = within(within(card).getByRole("list", { name: "Last 30 days" })).getAllByRole(
    "listitem",
  );
  expect(cells).toHaveLength(30);
  expect(cells[29]).toHaveAccessibleName(`${TODAY}: Pending today`);
  expect(within(card).getByRole("list", { name: "Last 30 days" })).toBeVisible();
});

it("renders HTML-looking names as text", async () => {
  list.mockResolvedValue(page([habit({ name: '<img src=x onerror="alert(1)">' })]));
  const { container } = renderHabits();
  expect(
    await screen.findByRole("heading", { name: '<img src=x onerror="alert(1)">' }),
  ).toBeVisible();
  expect(container.querySelector("img")).toBeNull();
});

it("waits for check-in then refreshes all server-derived values; other habits remain usable", async () => {
  const second = habit({ habitId: "other", name: "Walk" });
  list.mockResolvedValueOnce(page([habit(), second]));
  const held = deferred<undefined>();
  check.mockReturnValueOnce(held.promise);
  renderHabits();
  const card = await ready();
  const user = userEvent.setup();
  await user.click(within(card).getByRole("button", { name: "Check in: Read" }));
  expect(within(card).getByRole("button", { name: "Check in: Read" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Check in: Walk" })).toBeEnabled();
  expect(within(card).getByText(/Current streak/).parentElement).toHaveTextContent("2");
  list.mockResolvedValue(page([habit({ checkedToday: true, currentStreak: 3 }), second]));
  await act(async () => {
    held.resolve(undefined);
    await held.promise;
  });
  expect(await within(card).findByRole("button", { name: "Undo: Read" })).toBeEnabled();
  expect(within(card).getByText(/Current streak/).parentElement).toHaveTextContent("3");
  expect(check).toHaveBeenCalledWith(expect.objectContaining({ name: "Read" }), TODAY);
});

it("allows undo on an off-schedule day but disallows a new check-in", async () => {
  list.mockResolvedValue(page([habit({ dueToday: false, checkedToday: true })]));
  renderHabits();
  const card = await ready();
  await userEvent.click(within(card).getByRole("button", { name: "Undo: Read" }));
  expect(check).toHaveBeenCalled();
  list.mockResolvedValue(page([habit({ dueToday: false })]));
  fireEvent.focus(window);
  await waitFor(() =>
    expect(within(card).getByRole("button", { name: "Not scheduled today: Read" })).toBeDisabled(),
  );
});

it("keeps the refresh line in place so a focus refresh cannot move the buttons", async () => {
  renderHabits();
  await ready();
  const line = screen.getByText("", { selector: "[role=status]" });
  expect(line).toBeEmptyDOMElement();
  const held = deferred<HabitPage>();
  list.mockReturnValueOnce(held.promise);
  fireEvent.focus(window);
  await waitFor(() => expect(line).toHaveTextContent("Refreshing habits..."));
  // Heard by screen readers, but it takes no place on the page.
  expect(line).toHaveClass("visually-hidden");
  await act(async () => {
    held.resolve(page());
    await held.promise;
  });
  expect(line).toBeEmptyDOMElement();
});

it("asks before a schedule change, and keeps the edit when the server refuses", async () => {
  update.mockRejectedValueOnce(new ApiError(503, "service_unavailable", "Try later."));
  renderHabits();
  const panel = await editPanel();
  const user = userEvent.setup();
  await user.click(panel.getByRole("radio", { name: "Some days" }));
  await user.click(panel.getByRole("checkbox", { name: "Monday" }));
  await user.click(panel.getByRole("button", { name: "Save" }));
  expect(update).not.toHaveBeenCalled();
  expect(panel.getByRole("group", { name: "Confirm schedule change" })).toHaveTextContent(
    "all historical streaks",
  );
  // Another change after the question: it has to be asked again.
  await user.click(panel.getByRole("checkbox", { name: "Tuesday" }));
  expect(panel.queryByRole("group", { name: "Confirm schedule change" })).toBeNull();
  await user.click(panel.getByRole("button", { name: "Save" }));
  await user.click(panel.getByRole("button", { name: "Yes, change it" }));

  // The reason is inside the panel, which covers the page.
  expect(await panel.findByText("Try later.")).toBeVisible();
  expect(update).toHaveBeenCalledWith(expect.objectContaining({ version: 1 }), {
    name: "Read",
    schedule: [1, 2],
  });
  expect(panel.getByRole("checkbox", { name: "Monday" })).toBeChecked();
});

it("saves a new name without a question and closes the panel", async () => {
  renderHabits();
  const panel = await editPanel();
  list.mockResolvedValue(page([habit({ name: "Read more" })]));
  await userEvent.type(panel.getByLabelText("Habit name"), " more{Enter}");

  expect(await screen.findByRole("article", { name: "Read more" })).toBeVisible();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(update).toHaveBeenCalledWith(expect.anything(), { name: "Read more", schedule: "daily" });
});

it("keeps the edit's original version through a focus refresh and explains conflicts", async () => {
  renderHabits();
  const panel = await editPanel();
  list.mockResolvedValue(page([habit({ version: 2 })]));
  fireEvent.focus(window);
  await waitFor(() => {
    expect(list).toHaveBeenCalledTimes(2);
  });
  update.mockRejectedValueOnce(new ApiError(409, "conflict", "Changed"));
  await userEvent.click(panel.getByRole("button", { name: "Save" }));
  expect(await panel.findByText(/Close any edit and open it again/)).toBeVisible();
  expect(update).toHaveBeenCalledWith(expect.objectContaining({ version: 1 }), expect.anything());
});

it("lists the last 30 days in words in the edit panel", async () => {
  renderHabits();
  const panel = await editPanel();
  await userEvent.click(panel.getByText("Last 30 days in words"));
  expect(panel.getAllByRole("listitem")).toHaveLength(30);
  expect(panel.getAllByRole("listitem")[29]).toHaveTextContent(`${TODAY}: Pending today`);
});

it("confirms archiving and restores from the Archived view", async () => {
  renderHabits();
  const panel = await editPanel();
  const user = userEvent.setup();
  await user.click(panel.getByRole("button", { name: "Archive" }));
  expect(update).not.toHaveBeenCalled();
  expect(panel.getByText(/does not pause streaks/)).toBeVisible();
  list.mockResolvedValue(page([]));
  await user.click(panel.getByRole("button", { name: "Yes, archive" }));
  expect(await screen.findByText("No active habits")).toBeVisible();
  expect(screen.queryByRole("dialog")).toBeNull();
  list.mockResolvedValue(page([habit({ archived: true })]));
  await user.click(screen.getByRole("link", { name: "Archived" }));
  const archived = await ready();
  expect(within(archived).queryByRole("button", { name: /^Check in/ })).not.toBeInTheDocument();
  await user.click(within(archived).getByRole("button", { name: "Restore Read" }));
  expect(update).toHaveBeenLastCalledWith(expect.objectContaining({ archived: true }), {
    archived: false,
  });
});

it("reads the habits again after the + button added one", async () => {
  renderHabits();
  await ready();
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Add a todo or habit" }));
  await user.keyboard("Write");
  list.mockResolvedValue(page([habit(), habit({ habitId: "new", name: "Write" })]));
  await user.click(screen.getByRole("button", { name: "Add habit" }));

  expect(await screen.findByRole("article", { name: "Write" })).toBeVisible();
  expect(create).toHaveBeenCalledExactlyOnceWith({ name: "Write", schedule: "daily" });
});

it("distinguishes a successful save from a failed refresh and never repeats it", async () => {
  renderHabits();
  const card = await ready();
  const user = userEvent.setup();
  list.mockRejectedValueOnce(new Error("offline"));
  await user.click(within(card).getByRole("button", { name: "Check in: Read" }));
  expect(await screen.findByText(/Saved; couldn't refresh/)).toBeVisible();
  expect(within(card).getByRole("button", { name: "Check in: Read" })).toBeDisabled();
  await user.click(screen.getByRole("button", { name: "Retry refresh" }));
  await waitFor(() =>
    expect(within(card).getByRole("button", { name: "Check in: Read" })).toBeEnabled(),
  );
  expect(check).toHaveBeenCalledTimes(1);
});

it("can paginate past an empty filtered page and refreshes every loaded page", async () => {
  list.mockResolvedValueOnce(page([], { nextCursor: "next" })).mockResolvedValueOnce(page());
  renderHabits();
  expect(await screen.findByText(/No matching habits/)).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Load more" }));
  await ready();
  expect(list).toHaveBeenLastCalledWith(false, "next", expect.any(AbortSignal));
  list
    .mockResolvedValueOnce(page([], { nextCursor: "next" }))
    .mockResolvedValueOnce(page([habit({ currentStreak: 5 })]));
  fireEvent.focus(window);
  await waitFor(() =>
    expect(
      within(screen.getByRole("article")).getByText(/Current streak/).parentElement,
    ).toHaveTextContent("5"),
  );
  expect(list).toHaveBeenCalledTimes(4);
});

it("ignores late list and mutation responses after switching views", async () => {
  const held = deferred<undefined>();
  check.mockReturnValueOnce(held.promise);
  renderHabits();
  const card = await ready();
  const user = userEvent.setup();
  await user.click(within(card).getByRole("button", { name: "Check in: Read" }));
  list.mockResolvedValue(page([]));
  await user.click(screen.getByRole("link", { name: "Archived" }));
  expect(await screen.findByText("No archived habits")).toBeVisible();
  const count = list.mock.calls.length;
  await act(async () => {
    held.resolve(undefined);
    await held.promise;
  });
  expect(list).toHaveBeenCalledTimes(count);
  expect(screen.queryByRole("article")).not.toBeInTheDocument();
});

it("ignores an aborted initial response even when the transport resolves it", async () => {
  const held = deferred<HabitPage>();
  list.mockReturnValueOnce(held.promise).mockResolvedValue(page([]));
  renderHabits();
  await waitFor(() => {
    expect(list).toHaveBeenCalled();
  });
  await userEvent.click(screen.getByRole("link", { name: "Archived" }));
  expect(await screen.findByText("No archived habits")).toBeVisible();
  await act(async () => {
    held.resolve(page());
    await held.promise;
  });
  expect(screen.queryByRole("article")).not.toBeInTheDocument();
});

it("shows a retry for initial failure", async () => {
  list.mockRejectedValueOnce(new Error("offline"));
  renderHabits();
  expect(await screen.findByText(/Couldn't refresh habits/)).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Retry refresh" }));
  await ready();
});

it("refreshes when the profile-zone calendar day changes", async () => {
  renderHabits();
  await ready();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-11T18:29:50Z"));
  // A fresh response re-installs the observer under the controlled clock.
  list.mockResolvedValue(page());
  await act(async () => {
    fireEvent.focus(window);
    await Promise.resolve();
  });
  const before = list.mock.calls.length;
  list.mockResolvedValue(page([habit()], { today: "2026-12-12" }));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(15_000);
  });
  expect(list.mock.calls.length).toBeGreaterThan(before);
  vi.useRealTimers();
  await userEvent.click(screen.getByRole("button", { name: "Check in: Read" }));
  expect(check).toHaveBeenCalledWith(expect.anything(), "2026-12-12");
});

it("discards a pending response when the session ends", async () => {
  const held = deferred<HabitPage>();
  list.mockReturnValueOnce(held.promise);
  const auth = new FakeAuth();
  renderHabits("/habits", auth);
  await waitFor(() => {
    expect(list).toHaveBeenCalled();
  });
  await act(async () => {
    auth.endSession();
    await Promise.resolve();
  });
  expect(screen.getByText("Going to the sign-in page...")).toBeVisible();
  await act(async () => {
    held.resolve(page());
    await held.promise;
  });
  expect(screen.queryByRole("article")).not.toBeInTheDocument();
  expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
});

it("does not append history from a different calendar day while loading more", async () => {
  list.mockResolvedValueOnce(page([habit()], { nextCursor: "next" }));
  renderHabits();
  await ready();
  list
    .mockResolvedValueOnce(
      page([habit({ habitId: "tomorrow", name: "Tomorrow" })], { today: "2026-12-12" }),
    )
    .mockResolvedValueOnce(page([habit()], { today: "2026-12-12" }));
  await userEvent.click(screen.getByRole("button", { name: "Load more" }));
  await waitFor(() => {
    expect(list).toHaveBeenCalledTimes(3);
  });
  await userEvent.click(await screen.findByRole("button", { name: "Check in: Read" }));
  expect(check).toHaveBeenCalledWith(expect.anything(), "2026-12-12");
  expect(screen.queryByRole("article", { name: "Tomorrow" })).not.toBeInTheDocument();
});
