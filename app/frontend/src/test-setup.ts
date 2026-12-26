// Runs before every test file.

import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";

// jsdom has the <dialog> element but not its methods. Only opening and closing are copied
// here; the focus trap and Escape are the browser's own work, checked by hand.
HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
  this.open = false;
};

// A test that forgets to replace fetch must fail loudly, not call a real server.
beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.reject(new Error("fetch was called without a mock"))),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
