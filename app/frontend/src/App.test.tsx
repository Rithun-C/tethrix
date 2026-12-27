import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";

import { App } from "./App";
import { AuthProvider } from "./auth/AuthProvider";
import { FakeAuth } from "./auth/fakeAuth";
import { lastPage } from "./lastPage";

/** Answers the API like the backend would for alice. */
function backend(overrides: Record<string, Response> = {}) {
  const fetchMock = vi.fn((url: string) => {
    if (url in overrides) return Promise.resolve(overrides[url]);
    if (url === "/api/v1/dashboard") {
      return Promise.resolve(
        Response.json({
          today: "2026-11-22",
          timeZone: "Asia/Kolkata",
          todos: { items: [], hasMore: false },
          habits: { items: [], hasMore: false },
        }),
      );
    }
    return Promise.reject(new Error(`unexpected request ${url}`));
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function renderAt(path: string, auth = new FakeAuth(), idleLimitMs?: number) {
  render(
    <AuthProvider service={auth} idleLimitMs={idleLimitMs}>
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </AuthProvider>,
  );
  return auth;
}

async function openAccount() {
  const menu = screen.getByRole("navigation", { name: "Main" });
  await userEvent.click(within(menu).getByRole("button", { name: "Account" }));
}

describe("App, signed in", () => {
  it("shows the day, and who is signed in in the account panel", async () => {
    backend();
    renderAt("/");

    expect(await screen.findByRole("heading", { name: "Sun 22 November" })).toBeInTheDocument();
    await openAccount();
    const panel = screen.getByRole("dialog", { name: "Account" });
    expect(panel).toHaveTextContent("Signed in as alice@example.com");
    expect(panel).toHaveTextContent("Your day follows Asia/Kolkata time");
  });

  it("opens the add panel for the page's own kind", async () => {
    backend();
    renderAt("/habits");

    await userEvent.click(await screen.findByRole("button", { name: "Add a todo or habit" }));

    expect(screen.getByRole("dialog", { name: "Add" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Habit" })).toBeChecked();
  });

  it("sends the access token with API calls", async () => {
    const fetchMock = backend();
    renderAt("/");
    await screen.findByRole("heading", { name: "Sun 22 November" });

    const call = fetchMock.mock.calls.find(([url]) => url === "/api/v1/dashboard") as unknown as [
      string,
      RequestInit,
    ];
    expect(call[1].headers).toEqual({ Authorization: "Bearer test-access-token" });
  });

  it("no longer has Journal and Pages", async () => {
    backend();
    renderAt("/journal");

    expect(await screen.findByRole("heading", { name: "Page not found" })).toBeInTheDocument();
    const menu = screen.getByRole("navigation", { name: "Main" });
    expect(
      within(menu)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual(["Today", "Todos", "Habits", "Calendar"]);
  });

  it("shows the Tethrix logo in the menu, named for screen readers", async () => {
    backend();
    renderAt("/");

    const menu = await screen.findByRole("navigation", { name: "Main" });
    expect(within(menu).getByRole("img", { name: "Tethrix" })).toBeInTheDocument();
  });

  it("moves between pages through the menu", async () => {
    backend();
    const user = userEvent.setup();
    renderAt("/");

    await user.click(await screen.findByRole("link", { name: "Habits" }));

    expect(screen.getByRole("heading", { name: "Habits" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Habits" })).toHaveClass("active");
  });

  it("shows the not-found page for an unknown address", async () => {
    backend();
    renderAt("/no-such-page");

    expect(await screen.findByRole("heading", { name: "Page not found" })).toBeInTheDocument();
  });

  it("signs out with the button", async () => {
    backend();
    const user = userEvent.setup();
    const auth = renderAt("/");

    await screen.findByRole("navigation", { name: "Main" });
    await openAccount();
    await user.click(screen.getByRole("button", { name: "Sign out" }));

    expect(auth.signOut).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    // A new sign-in must not start before the sign-out has reached the server.
    expect(screen.getByRole("status")).toHaveTextContent("Signing out...");
    expect(auth.signIn).not.toHaveBeenCalled();
    expect(lastPage()).toBeNull();
  });

  it("goes back to sign-in when the API answers 401", async () => {
    backend({
      "/api/v1/dashboard": Response.json(
        { error: { code: "unauthorized", message: "x" } },
        { status: 401 },
      ),
    });
    const auth = renderAt("/");

    await vi.waitFor(() => {
      expect(auth.signIn).toHaveBeenCalledWith("/");
    });
    expect(auth.forget).toHaveBeenCalledOnce();
  });

  it("goes back to sign-in when the session ends by itself", async () => {
    backend();
    const auth = renderAt("/habits");
    await screen.findByRole("heading", { name: "Habits" });

    act(() => {
      auth.endSession();
    });

    expect(auth.signIn).toHaveBeenCalledWith("/habits");
    expect(screen.queryByRole("heading", { name: "Habits" })).not.toBeInTheDocument();
  });
});

describe("App, signed out", () => {
  it("sends the user to sign-in, remembering the page", async () => {
    backend();
    const auth = renderAt("/todos?view=all", new FakeAuth(null));

    await vi.waitFor(() => {
      expect(auth.signIn).toHaveBeenCalledWith("/todos?view=all");
    });
    expect(screen.queryByRole("heading", { name: "Todos" })).not.toBeInTheDocument();
  });

  it("shows a message when sign-in cannot start", async () => {
    backend();
    const auth = new FakeAuth(null);
    auth.init.mockRejectedValueOnce(new Error("down"));
    renderAt("/", auth);

    expect(
      await screen.findByRole("heading", { name: "Sign-in is not available" }),
    ).toBeInTheDocument();
  });
});

describe("Callback page", () => {
  it("finishes sign-in and goes to the page the user wanted", async () => {
    backend();
    const auth = new FakeAuth(null);
    auth.returnTo = "/habits";
    const original = window.location.pathname;
    window.history.replaceState(null, "", "/auth/callback?code=abc&state=xyz");
    renderAt("/auth/callback?code=abc&state=xyz", auth);

    expect(await screen.findByRole("heading", { name: "Habits" })).toBeInTheDocument();
    expect(auth.completeSignIn).toHaveBeenCalledOnce();
    expect(auth.init).not.toHaveBeenCalled();
    window.history.replaceState(null, "", original);
  });

  it("explains a failed sign-in", async () => {
    backend();
    const auth = new FakeAuth(null);
    auth.completeSignIn.mockRejectedValueOnce(new Error("No matching state"));
    window.history.replaceState(null, "", "/auth/callback?code=old");
    renderAt("/auth/callback?code=old", auth);

    expect(
      await screen.findByRole("heading", { name: "Sign-in did not finish" }),
    ).toBeInTheDocument();
    window.history.replaceState(null, "", "/");
  });
});

describe("Idle sign-out (SR-05)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("signs out after the idle limit without activity", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    backend();
    const auth = renderAt("/habits", new FakeAuth(), 5 * 60 * 1000);
    await screen.findByRole("navigation", { name: "Main" });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(6 * 60 * 1000);
    });

    expect(auth.signOut).toHaveBeenCalledOnce();
    // Unlike the button: after signing in again the app opens where it was.
    expect(lastPage()).toBe("/habits");
  });

  it("stays signed in while the user is active", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    backend();
    const auth = renderAt("/", new FakeAuth(), 5 * 60 * 1000);
    await screen.findByRole("navigation", { name: "Main" });

    for (let minute = 0; minute < 8; minute++) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(60 * 1000);
        window.dispatchEvent(new Event("keydown"));
      });
    }

    expect(auth.signOut).not.toHaveBeenCalled();
  });
});
