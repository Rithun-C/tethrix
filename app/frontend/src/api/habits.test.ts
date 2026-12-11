import {
  checkHabit,
  createHabit,
  listHabits,
  profileDate,
  updateHabit,
  type Habit,
} from "./habits";
import { setAuthHooks } from "./client";

beforeEach(() => {
  setAuthHooks(undefined);
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 204 })));
});
afterEach(() => {
  vi.useRealTimers();
});
it("encodes cursor and archive view and passes abort signals", async () => {
  const signal = new AbortController().signal;
  await listHabits(true, "a+b/c", signal);
  expect(fetch).toHaveBeenCalledWith(
    "/api/v1/habits?archived=true&cursor=a%2Bb%2Fc",
    expect.objectContaining({ signal }),
  );
});
it("sends versioned edits and body-free check-in/undo through the shared auth client", async () => {
  setAuthHooks({ accessToken: () => "test-token", onUnauthorized: () => undefined });
  const habit = { habitId: "a/b", version: 4, checkedToday: false } as Habit;
  await updateHabit(habit, { archived: true });
  expect(fetch).toHaveBeenLastCalledWith(
    "/api/v1/habits/a%2Fb",
    expect.objectContaining({
      method: "PATCH",
      body: JSON.stringify({ archived: true, version: 4 }),
      headers: { Authorization: "Bearer test-token", "Content-Type": "application/json" },
    }),
  );
  await checkHabit(habit, "2026-12-11");
  expect(fetch).toHaveBeenLastCalledWith(
    "/api/v1/habits/a%2Fb/checkins/2026-12-11",
    expect.objectContaining({ method: "PUT", body: undefined }),
  );
  await checkHabit({ ...habit, checkedToday: true }, "2026-12-11");
  expect(fetch).toHaveBeenLastCalledWith(
    expect.any(String),
    expect.objectContaining({ method: "DELETE", body: undefined }),
  );
  await createHabit({ name: "Read", schedule: [1, 3] });
  expect(fetch).toHaveBeenLastCalledWith(
    "/api/v1/habits",
    expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ name: "Read", schedule: [1, 3] }),
    }),
  );
});
it("uses the profile zone across positive, negative and daylight-saving offsets", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-11T18:30:00Z"));
  expect(profileDate("Asia/Kolkata")).toBe("2026-12-12");
  expect(profileDate("America/Los_Angeles")).toBe("2026-12-11");
  vi.setSystemTime(new Date("2026-03-08T07:01:00Z"));
  expect(profileDate("America/New_York")).toBe("2026-03-08");
});
