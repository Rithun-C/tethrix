// Where oidc-client-ts keeps the signed-in user (ADR-0003, update 2026-12-27, SR-53).
//
// - The full user, with the access token, lives in memory only.
// - The device's localStorage keeps a copy without the access token and the ID token, so
//   the app can use the refresh token to get a new access token after it was closed. An
//   iPhone closes apps in the background, and sessionStorage would be empty after that.
// - The stored copy is marked as expired, so after a start the app always refreshes
//   instead of trusting a token it no longer has.
// - All tabs share the stored copy, so it decides: signing out in one tab ends the
//   session in the others too, at their next renewal.

import type { StateStore } from "oidc-client-ts";

const REMOVED: readonly string[] = ["access_token", "id_token"];

export function withoutTokens(json: string): string {
  try {
    const data = JSON.parse(json) as Record<string, unknown>;
    const kept = Object.entries(data).filter(([name]) => !REMOVED.includes(name));
    return JSON.stringify({ ...Object.fromEntries(kept), expires_at: 0 });
  } catch {
    // Not a user record: store nothing rather than something unknown.
    return "{}";
  }
}

export class SessionUserStore implements StateStore {
  private readonly memory = new Map<string, string>();
  private readonly storage: Storage;

  constructor(storage: Storage) {
    this.storage = storage;
  }

  set(key: string, value: string): Promise<void> {
    this.memory.set(key, value);
    this.storage.setItem(key, withoutTokens(value));
    return Promise.resolve();
  }

  get(key: string): Promise<string | null> {
    const stored = this.storage.getItem(key);
    const full = this.memory.get(key);
    // The full copy counts only while it belongs to the stored session.
    return Promise.resolve(full !== undefined && withoutTokens(full) === stored ? full : stored);
  }

  remove(key: string): Promise<string | null> {
    const previous = this.storage.getItem(key);
    this.memory.delete(key);
    this.storage.removeItem(key);
    return Promise.resolve(previous);
  }

  getAllKeys(): Promise<string[]> {
    const keys: string[] = [];
    for (let i = 0; i < this.storage.length; i++) {
      const key = this.storage.key(i);
      if (key !== null) keys.push(key);
    }
    return Promise.resolve(keys);
  }
}
