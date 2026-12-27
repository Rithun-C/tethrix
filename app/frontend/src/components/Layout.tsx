import { useCallback, useEffect, useMemo, useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router";

import { useAuth } from "../auth/AuthProvider";
import { TethrixLogo } from "../brand/Logo";
import { forgetPage, rememberPage } from "../lastPage";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { ToastProvider } from "../ui/Toast";
import { AddPanel } from "./AddPanel";
import { ShellContext, type AddKind, type Shell } from "./shell";

const LINKS = [
  { to: "/", label: "Today" },
  { to: "/todos", label: "Todos" },
  { to: "/habits", label: "Habits" },
  { to: "/calendar", label: "Calendar" },
] as const;

type Panel = AddKind | "account" | null;

/**
 * The frame around every screen. On a phone the menu is at the bottom, near the thumb;
 * on a computer it is a column on the left. The + button and the account panel work the
 * same on every page.
 */
export function Layout() {
  const { user, signOut } = useAuth();
  const { pathname, search } = useLocation();
  const [panel, setPanel] = useState<Panel>(null);
  const [timeZone, setTimeZone] = useState<string | null>(null);
  const [addDay, setAddDay] = useState<string | null>(null);
  const [added, setAdded] = useState<Record<AddKind, number>>({ todo: 0, habit: 0 });

  useEffect(() => {
    rememberPage(`${pathname}${search}`);
  }, [pathname, search]);

  const close = useCallback(() => {
    setPanel(null);
  }, []);
  const shell = useMemo<Shell>(
    () => ({
      openAdd: setPanel,
      openAccount: () => {
        setPanel("account");
      },
      setAddDay,
      added,
      setTimeZone,
    }),
    [added],
  );

  return (
    <ToastProvider>
      <ShellContext value={shell}>
        <div className="layout">
          <nav className="menu" aria-label="Main">
            <p className="menu-title">
              <TethrixLogo size={36} />
            </p>
            <ul>
              {LINKS.map((link) => (
                <li key={link.to}>
                  <NavLink className="menu-item" to={link.to} end={link.to === "/"}>
                    {link.label}
                  </NavLink>
                </li>
              ))}
              <li>
                <button
                  type="button"
                  className="menu-item menu-add"
                  aria-label="Add a todo or habit"
                  onClick={() => {
                    setPanel(pathname === "/habits" ? "habit" : "todo");
                  }}
                >
                  <svg viewBox="0 0 26 26" width="20" height="20" aria-hidden="true">
                    <path d="M13 3v20M3 13h20" />
                  </svg>
                  <span className="menu-add-word">Add</span>
                </button>
              </li>
            </ul>
            <button type="button" className="menu-item menu-account" onClick={shell.openAccount}>
              Account
            </button>
          </nav>
          <main className="content">
            {/* React Router puts the page for the current address here. */}
            <Outlet />
          </main>
        </div>

        {(panel === "todo" || panel === "habit") && (
          <AddPanel
            kind={panel}
            timeZone={timeZone}
            day={addDay}
            onClose={close}
            onAdded={(kind) => {
              setAdded((old) => ({ ...old, [kind]: old[kind] + 1 }));
            }}
          />
        )}
        {panel === "account" && (
          <Dialog title="Account" onClose={close}>
            <TethrixLogo size={40} />
            <p className="account-facts">
              {user?.email && <span>Signed in as {user.email}</span>}
              {timeZone && <span>Your day follows {timeZone} time</span>}
            </p>
            <Button
              onClick={() => {
                forgetPage();
                signOut();
              }}
            >
              Sign out
            </Button>
          </Dialog>
        )}
      </ShellContext>
    </ToastProvider>
  );
}
