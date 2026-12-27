// What the app needs from sign-in, and the real implementation with oidc-client-ts.
//
// The React code only sees the AuthService interface, so tests use a fake and never
// talk to a sign-in server.

import { ErrorResponse, UserManager, type User } from "oidc-client-ts";

import { API_PREFIX } from "../api/client";
import { safeReturnTo } from "./returnTo";
import { buildSettings, isAuthConfig } from "./settings";

export interface SessionUser {
  userId: string;
  email: string | undefined;
}

export interface AuthService {
  /**
   * Restores a session (refreshing if needed); null if nobody is signed in. Fails when the
   * sign-in server cannot be reached: the session is kept, and calling it again retries.
   */
  init(): Promise<SessionUser | null>;
  /** Sends the browser to the sign-in page. `returnTo` is where to come back to. */
  signIn(returnTo: string): Promise<void>;
  /** Finishes sign-in on the callback page. */
  completeSignIn(): Promise<{ user: SessionUser; returnTo: string }>;
  /** Revokes the refresh token, forgets the session, and signs out at the sign-in server. */
  signOut(): Promise<void>;
  /** Forgets the session on this device (used when the API says 401). */
  forget(): Promise<void>;
  /**
   * A valid access token, renewed first if it is about to expire. Undefined if nobody is
   * signed in; fails when the sign-in server cannot be reached.
   */
  accessToken(): Promise<string | undefined>;
  /** Called when the session ends by itself (the sign-in server refused to renew it). */
  onSessionEnded(listener: () => void): () => void;
}

function toSessionUser(user: User): SessionUser {
  const email = user.profile.email;
  return { userId: user.profile.sub, email: typeof email === "string" ? email : undefined };
}

// Renew this long before the access token expires, so it cannot expire on the way.
const RENEW_BEFORE_SECONDS = 60;

// Without a limit, a dead connection would show "Loading..." for minutes.
const TIMEOUT_SECONDS = 10;

// The sign-in server's answers that mean "this session is over" (RFC 6749, 5.2): the
// refresh token expired (90 days) or was revoked, or the app client changed. Everything
// else (no network, a timeout, a server error, too many requests) may work a moment
// later, so it must never cost the user their session.
const REFUSED: readonly string[] = [
  "invalid_grant",
  "invalid_client",
  "unauthorized_client",
  "invalid_request",
];

function isRefused(error: unknown): boolean {
  return error instanceof ErrorResponse && REFUSED.includes(error.error ?? "");
}

function isFresh(user: User): boolean {
  return Boolean(user.access_token) && (user.expires_in ?? 0) > RENEW_BEFORE_SECONDS;
}

export class OidcAuthService implements AuthService {
  private manager: UserManager | undefined;
  private user: User | null = null;
  private renewing: Promise<User | null> | undefined;
  private readonly listeners = new Set<() => void>();

  private async getManager(): Promise<UserManager> {
    if (this.manager) return this.manager;
    const response = await fetch(`${API_PREFIX}/auth/config`, {
      signal: AbortSignal.timeout(TIMEOUT_SECONDS * 1000),
    });
    const config: unknown = response.ok ? await response.json() : undefined;
    if (!isAuthConfig(config)) throw new Error("Sign-in is not available right now.");
    this.manager = new UserManager(
      buildSettings(config, window.location.origin, window.localStorage, window.sessionStorage),
    );
    return this.manager;
  }

  async init(): Promise<SessionUser | null> {
    // After a start the access token is gone (it was never stored), so get a new one.
    const user = await this.renew();
    return user && toSessionUser(user);
  }

  /** A new access token from the stored refresh token; null if there is no session. */
  private renew(): Promise<User | null> {
    // One at a time: a page that loads three things needs only one renewal, and React's
    // StrictMode starts components twice in development.
    this.renewing ??= this.renewNow().finally(() => {
      this.renewing = undefined;
    });
    return this.renewing;
  }

  private async renewNow(): Promise<User | null> {
    const manager = await this.getManager();
    const stored = await manager.getUser();
    let renewed: User | null = null;
    if (stored?.refresh_token) {
      try {
        // The limit is given here because the library drops its own default for refreshes.
        renewed = await manager.signinSilent({ silentRequestTimeoutInSeconds: TIMEOUT_SECONDS });
      } catch (error) {
        if (!isRefused(error)) throw error;
      }
    }
    if (!renewed) await manager.removeUser();
    this.user = renewed;
    return renewed;
  }

  async signIn(returnTo: string): Promise<void> {
    const manager = await this.getManager();
    await manager.signinRedirect({ state: { returnTo: safeReturnTo(returnTo) } });
  }

  async completeSignIn(): Promise<{ user: SessionUser; returnTo: string }> {
    const manager = await this.getManager();
    const user = await manager.signinRedirectCallback();
    this.user = user;
    const state = user.state as { returnTo?: unknown } | undefined;
    return { user: toSessionUser(user), returnTo: safeReturnTo(state?.returnTo) };
  }

  /** A renewal that is still running would store the session again after it was removed. */
  private async renewalDone(): Promise<void> {
    try {
      await this.renewing;
    } catch {
      // Only the end of it matters here.
    }
  }

  async signOut(): Promise<void> {
    const manager = await this.getManager();
    await this.renewalDone();
    try {
      await manager.revokeTokens(["refresh_token"]);
    } catch {
      // Revoking can fail if the token already expired; sign-out continues.
    }
    this.user = null;
    await manager.removeUser();
    const home = `${window.location.origin}/`;
    // Cognito's /logout reads `logout_uri`; the local server reads the standard
    // `post_logout_redirect_uri`. Both are sent.
    await manager.signoutRedirect({ extraQueryParams: { logout_uri: home } });
  }

  async forget(): Promise<void> {
    await this.renewalDone();
    this.user = null;
    if (this.manager) await this.manager.removeUser();
  }

  async accessToken(): Promise<string | undefined> {
    const before = this.user;
    if (!before) return undefined;
    if (isFresh(before)) return before.access_token;
    const renewed = await this.renew();
    // Refused, signed out in another tab, or someone else signed in there: this tab still
    // shows the first person's screens, so its session is over.
    if (renewed?.profile.sub === before.profile.sub) return renewed.access_token;
    this.user = null;
    for (const listener of this.listeners) listener();
    return undefined;
  }

  onSessionEnded(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}
