import { SessionUserStore, withoutTokens } from "./sessionUserStore";

const USER = JSON.stringify({
  access_token: "secret-access",
  id_token: "secret-id",
  refresh_token: "refresh",
  expires_at: 9999999999,
  profile: { sub: "alice" },
});

describe("SessionUserStore (SR-53)", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("keeps the full user in memory", async () => {
    const store = new SessionUserStore(localStorage);
    await store.set("user:x", USER);

    expect(await store.get("user:x")).toBe(USER);
  });

  it("never writes the access token or ID token to storage", async () => {
    const store = new SessionUserStore(localStorage);
    await store.set("user:x", USER);

    const stored = localStorage.getItem("user:x") ?? "";
    expect(stored).not.toContain("secret-access");
    expect(stored).not.toContain("secret-id");
    expect(JSON.parse(stored)).toMatchObject({ refresh_token: "refresh", expires_at: 0 });
  });

  it("after a reload has only the stored copy, marked expired", async () => {
    await new SessionUserStore(localStorage).set("user:x", USER);
    const afterReload = new SessionUserStore(localStorage);

    const user = JSON.parse((await afterReload.get("user:x")) ?? "{}") as Record<string, unknown>;
    expect(user.access_token).toBeUndefined();
    expect(user.expires_at).toBe(0);
  });

  it("removes from memory and storage", async () => {
    const store = new SessionUserStore(localStorage);
    await store.set("user:x", USER);
    await store.remove("user:x");

    expect(await store.get("user:x")).toBeNull();
    expect(localStorage.length).toBe(0);
  });

  it("follows a sign-out in another tab", async () => {
    const thisTab = new SessionUserStore(localStorage);
    await thisTab.set("user:x", USER);
    await new SessionUserStore(localStorage).remove("user:x");

    expect(await thisTab.get("user:x")).toBeNull();
  });

  it("follows a new sign-in in another tab", async () => {
    const thisTab = new SessionUserStore(localStorage);
    await thisTab.set("user:x", USER);
    await new SessionUserStore(localStorage).set("user:x", USER.replace('refresh"', 'newer"'));

    expect(await thisTab.get("user:x")).toContain("newer");
  });

  it("stores nothing it cannot read", () => {
    expect(withoutTokens("not json")).toBe("{}");
  });
});
