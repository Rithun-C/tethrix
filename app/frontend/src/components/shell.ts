import { createContext, useContext } from "react";

import { profileDate } from "../api/habits";
import { browserToday } from "../dates";

// What every page can ask of the frame around it (Layout.tsx): open the add panel or the
// account panel, and know when something was added so it can read its list again.

export type AddKind = "todo" | "habit";

export interface Shell {
  openAdd: (kind: AddKind) => void;
  openAccount: () => void;
  /** The calendar tells which day a new todo gets. null: today. */
  setAddDay: (day: string | null) => void;
  /** Goes up by one each time the add panel saved something of this kind. */
  added: Record<AddKind, number>;
  /** Pages report the time zone of the user's profile as soon as the server says it. */
  setTimeZone: (timeZone: string) => void;
}

export const ShellContext = createContext<Shell>({
  openAdd: () => undefined,
  openAccount: () => undefined,
  setAddDay: () => undefined,
  added: { todo: 0, habit: 0 },
  setTimeZone: () => undefined,
});

export function useShell(): Shell {
  return useContext(ShellContext);
}

/** The user's date. Until a page has heard their time zone, the browser's date. */
export function userToday(timeZone: string | null): string {
  return timeZone ? profileDate(timeZone) : browserToday();
}
