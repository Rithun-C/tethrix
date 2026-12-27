// The real OidcAuthService, with fetch mocked: proves it reads the backend's settings
// starts signed out without contacting any sign-in server, and keeps or ends a session at
// the right moments.

import { OidcAuthService } from "./service";

const CONFIG = {
  authority: "http://localhost:8090/local",
  clientId: "local-app",
  scope: "openid email",
  authorizationEndpoint: "http://localhost:8090/local/authorize",
  tokenEndpoint: "http://localhost:8090/local/token",
  revocationEndpoint: "http://localhost:8090/local/revoke",
  logoutEndpoint: "http://localhost:8090/local/endsession",
};

describe("OidcAuthService", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it("starts signed out when nothing is stored, after one settings request", async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve(new Response(JSON.stringify(CONFIG), { status: 200 })),
    );
    vi.stubGlobal("fetch", fetchMock);

    const service = new OidcAuthService();

    expect(await service.init()).toBeNull();
    expect(await service.accessToken()).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledWith("/api/v1/auth/config", expect.anything());
  });

  it("restores the session only once, however often it is asked", async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve(new Response(JSON.stringify(CONFIG), { status: 200 })),
    );
    vi.stubGlobal("fetch", fetchMock);
    const service = new OidcAuthService();

    const [first, second] = await Promise.all([service.init(), service.init()]);

    expect(first).toBeNull();
    expect(second).toBeNull();
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("fails when the backend has no sign-in settings", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(new Response("{}", { status: 503 }))),
    );

    await expect(new OidcAuthService().init()).rejects.toThrow("Sign-in is not available");
  });
});

describe("OidcAuthService with a session on the device (SR-05)", () => {
  const KEY = `user:${CONFIG.authority}:${CONFIG.clientId}`;
  const STORED = {
    refresh_token: "r1",
    token_type: "Bearer",
    scope: "openid email",
    profile: { sub: "alice", email: "alice@example.com" },
    expires_at: 0,
  };
  const settings = () => Response.json(CONFIG);
  const token = (name: string, expiresIn = 3600) =>
    Response.json({ access_token: name, token_type: "Bearer", expires_in: expiresIn });
  const oauthError = (status: number, error: string) => Response.json({ error }, { status });

  /** Answers the settings request, then the token requests in this order. */
  function server(...answers: (Response | Error)[]) {
    const tokenCalls = vi.fn();
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        if (url === "/api/v1/auth/config") return Promise.resolve(settings());
        tokenCalls(url);
        const next = answers.shift() ?? new Error("no more answers");
        return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
      }),
    );
    return tokenCalls;
  }

  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem(KEY, JSON.stringify(STORED));
  });

  it("restores it after the app was closed, without storing the access token", async () => {
    server(token("access-1"));
    const service = new OidcAuthService();

    expect(await service.init()).toEqual({ userId: "alice", email: "alice@example.com" });
    expect(await service.accessToken()).toBe("access-1");
    expect(localStorage.getItem(KEY)).toContain("r1");
    expect(JSON.stringify(localStorage)).not.toContain("access-1");
  });

  it.each([
    ["no network", new TypeError("Failed to fetch")],
    ["a server error", new Response("busy", { status: 503 })],
    ["too many requests", oauthError(429, "TooManyRequestsException")],
  ])("keeps it after %s, and a retry works", async (_, problem) => {
    server(problem, token("access-1"));
    const service = new OidcAuthService();

    await expect(service.init()).rejects.toThrow();
    expect(localStorage.getItem(KEY)).toContain("r1");
    expect(await service.init()).toMatchObject({ userId: "alice" });
  });

  it("gives up on a connection that never answers, and keeps the session", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init: RequestInit) =>
        url === "/api/v1/auth/config"
          ? Promise.resolve(settings())
          : new Promise((_, reject) => {
              init.signal?.addEventListener("abort", () => {
                reject(new DOMException("aborted", "AbortError"));
              });
            }),
      ),
    );
    const result = expect(new OidcAuthService().init()).rejects.toThrow();

    await vi.advanceTimersByTimeAsync(11_000);
    await result;
    expect(localStorage.getItem(KEY)).toContain("r1");
    vi.useRealTimers();
  });

  it("ends it when the sign-in server refuses the refresh token", async () => {
    server(oauthError(400, "invalid_grant"));

    expect(await new OidcAuthService().init()).toBeNull();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("renews an old access token once, when requests need it", async () => {
    const tokenCalls = server(token("access-1", 30), token("access-2"));
    const service = new OidcAuthService();
    await service.init();

    expect(await Promise.all([service.accessToken(), service.accessToken()])).toEqual([
      "access-2",
      "access-2",
    ]);
    expect(tokenCalls).toHaveBeenCalledTimes(2);
  });

  it("stays signed in when a renewal fails while the app is open", async () => {
    server(token("access-1", 30), new TypeError("Failed to fetch"), token("access-2"));
    const service = new OidcAuthService();
    const ended = vi.fn();
    service.onSessionEnded(ended);
    await service.init();

    await expect(service.accessToken()).rejects.toThrow();
    expect(ended).not.toHaveBeenCalled();
    expect(await service.accessToken()).toBe("access-2");
  });

  it("tells the app when a renewal is refused, or another tab signed out", async () => {
    server(token("access-1", 30));
    const service = new OidcAuthService();
    const ended = vi.fn();
    service.onSessionEnded(ended);
    await service.init();
    localStorage.clear();

    expect(await service.accessToken()).toBeUndefined();
    expect(ended).toHaveBeenCalledOnce();
  });
});
