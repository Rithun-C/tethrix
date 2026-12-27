import { forgetPage, lastPage, openLastPage, rememberPage } from "./lastPage";

const KEY = "tethrix.lastPage";

beforeEach(() => {
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});

afterEach(() => {
  vi.useRealTimers();
});

it("opens the app on the last page when it starts at /", () => {
  rememberPage("/todos?view=done");
  openLastPage();
  expect(window.location.pathname + window.location.search).toBe("/todos?view=done");
});

it("leaves any other address alone", () => {
  rememberPage("/habits");
  window.history.replaceState(null, "", "/auth/callback?code=x");
  openLastPage();
  expect(window.location.pathname).toBe("/auth/callback");
});

it("starts a new day on Today", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 27, 23, 50));
  rememberPage("/habits");
  expect(lastPage()).toBe("/habits");
  vi.setSystemTime(new Date(2026, 11, 28, 0, 10));
  expect(lastPage()).toBeNull();
});

it("forgets the page on sign-out", () => {
  rememberPage("/habits");
  forgetPage();
  expect(lastPage()).toBeNull();
});

it("never stores or opens an address that is not one of the pages", () => {
  rememberPage("/todos?view=done&note=private");
  expect(window.localStorage.getItem(KEY)).toBeNull();
  for (const bad of ["//evil.example", "https://evil.example", "/api/v1/me", ""]) {
    window.localStorage.setItem(KEY, `${new Date().toDateString()}|${bad}`);
    expect(lastPage()).toBeNull();
  }
});

it("starts on Today when the browser refuses storage", () => {
  vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
    throw new Error("denied");
  });
  rememberPage("/habits");
  expect(lastPage()).toBeNull();
});
