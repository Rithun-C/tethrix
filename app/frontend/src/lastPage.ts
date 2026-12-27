// Opens the app on the page that was open last.
//
// A normal reload keeps the address. But a phone drops an app that was in the background
// for a while, and starts a home screen app again at "/". The sign-out after an hour
// without activity comes back to "/" too. So the last page is kept on the device.
//
// Only the address of one of our own pages is stored, from a fixed list, with the day:
// never a todo, a habit or a token (SR-53). It lasts until midnight, because a new day
// starts on Today. Signing out with the button removes it.

const KEY = "tethrix.lastPage";
const PAGES: readonly string[] = [
  "/",
  "/todos",
  "/todos?view=done",
  "/habits",
  "/habits?archived=true",
  "/calendar",
];

const day = () => new Date().toDateString();

/** Storage can be switched off in the browser; then the app starts on Today. */
function withStorage<T>(action: (storage: Storage) => T): T | null {
  try {
    return action(window.localStorage);
  } catch {
    return null;
  }
}

export function rememberPage(page: string): void {
  if (!PAGES.includes(page)) return;
  withStorage((storage) => {
    storage.setItem(KEY, `${day()}|${page}`);
  });
}

export function forgetPage(): void {
  withStorage((storage) => {
    storage.removeItem(KEY);
  });
}

/** The page to open instead of "/", or null. What was stored is checked like any input. */
export function lastPage(): string | null {
  const [storedDay, page] = (withStorage((storage) => storage.getItem(KEY)) ?? "").split("|");
  return storedDay === day() && page !== undefined && PAGES.includes(page) ? page : null;
}

/** Runs once, before React starts: only a start at "/" is changed. */
export function openLastPage(): void {
  if (window.location.pathname !== "/" || window.location.search) return;
  const page = lastPage();
  if (page) window.history.replaceState(null, "", page);
}
