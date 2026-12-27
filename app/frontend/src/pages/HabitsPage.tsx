import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { ApiError } from "../api/client";
import {
  checkHabit,
  listHabits,
  profileDate,
  updateHabit,
  type Habit,
  type HabitDay,
  type HabitPage,
} from "../api/habits";
import { useAuth } from "../auth/AuthProvider";
import { EditHabitPanel } from "../components/EditHabitPanel";
import { HabitBand } from "../components/HabitBand";
import { withTick } from "../components/habitDays";
import { useShell } from "../components/shell";
import { Alert } from "../ui/Alert";
import { Button } from "../ui/Button";
import { useToast } from "../ui/Toast";

function failure(error: unknown): string {
  if (error instanceof ApiError && (error.status === 409 || error.status === 404)) {
    return "This habit changed or is no longer available. Close any edit and open it again before trying again.";
  }
  return error instanceof ApiError ? error.message : "Could not reach the server. Try again.";
}

const tickKey = (habitId: string, day: string) => `${habitId}:${day}`;

/** The habit with some of its days ticked or not, before the server has said so. */
function withTicks(habit: Habit, ticks: ReadonlyMap<string, boolean>, today: string): Habit {
  return {
    ...habit,
    history: habit.history.map((day) => {
      const checked = ticks.get(tickKey(habit.habitId, day.date));
      return checked === undefined ? day : withTick(day, checked, today);
    }),
  };
}

export function HabitsPage() {
  const [params] = useSearchParams();
  const { user } = useAuth();
  const archived = params.get("archived") === "true";
  // A different view or account gets a fresh component: late responses and drafts
  // from the previous one cannot appear in the current account's screen.
  return <HabitView key={`${user?.userId ?? ""}:${String(archived)}`} archived={archived} />;
}

function HabitView({ archived }: { archived: boolean }) {
  const { added, openAdd, setTimeZone } = useShell();
  const [page, setPage] = useState<HabitPage | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const toast = useToast();
  // Taps the server has not confirmed yet. They are laid over whatever list is on screen, so
  // a refresh for one tap cannot take away the tick of the next one.
  const [ticks, setTicks] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [stale, setStale] = useState(false);
  // A copy from when Edit was tapped: a refresh behind the panel must not change it.
  const [editing, setEditing] = useState<Habit | null>(null);
  const lifecycle = useRef({
    live: true,
    generation: 0,
    pages: 1,
    savedPending: false,
    controller: new AbortController(),
  });

  // Replace all loaded pages after a change; appending the first page would leave
  // duplicate habits and stale history in pages the user has already opened.
  const refresh = useCallback(
    async (saved = false): Promise<void> => {
      const life = lifecycle.current;
      life.controller.abort();
      life.controller = new AbortController();
      const { signal } = life.controller;
      const generation = ++life.generation;
      setRefreshing(true);
      try {
        let result = await listHabits(archived, undefined, signal);
        let count = 1;
        while (count < life.pages && result.nextCursor) {
          const next = await listHabits(archived, result.nextCursor, signal);
          if (next.today !== result.today || next.timeZone !== result.timeZone)
            throw new Error("Calendar changed during refresh");
          result = { ...next, items: [...result.items, ...next.items] };
          count += 1;
        }
        if (!life.live || generation !== life.generation) return;
        life.pages = count;
        setPage(result);
        setTimeZone(result.timeZone);
        setStale(false);
        life.savedPending = false;
        setMessage(null);
      } catch {
        if (!life.live || generation !== life.generation) return;
        setStale(true);
        setMessage(
          saved || life.savedPending
            ? "Saved; couldn't refresh. Retry to see the latest history."
            : "Couldn't refresh habits. Retry to load the latest data.",
        );
      } finally {
        if (life.live && generation === life.generation) setRefreshing(false);
      }
    },
    [archived, setTimeZone],
  );

  useEffect(() => {
    const life = lifecycle.current;
    life.live = true;
    // Start asynchronously so initial loading is the render's own state.
    void Promise.resolve().then(() => {
      if (life.live) void refresh();
    });
    return () => {
      life.live = false;
      life.generation += 1;
      life.controller.abort();
    };
    // Again after the + button saved a habit.
  }, [refresh, added.habit]);

  useEffect(() => {
    const focused = () => {
      void refresh();
    };
    window.addEventListener("focus", focused);
    // Compare date transitions in the profile zone. The server date remains the
    // authority for mutations; a skewed browser clock must not cause a refresh loop.
    let observed = page ? profileDate(page.timeZone) : null;
    const timer = window.setInterval(() => {
      if (!page) return;
      const next = profileDate(page.timeZone);
      if (observed !== null && observed !== next) void refresh();
      observed = next;
    }, 15_000);
    return () => {
      window.removeEventListener("focus", focused);
      window.clearInterval(timer);
    };
  }, [page, refresh]);

  const isLive = () => lifecycle.current.live;

  /**
   * Sends a change, then reads the habits again: the server works out streaks and history.
   * Answers with the reason when the server refused, or null when it saved. The edit panel
   * shows that reason itself, because it covers the page's own message.
   */
  const mutate = async (
    id: string,
    operation: () => Promise<unknown>,
    inPanel = false,
  ): Promise<string | null> => {
    setBusy((current) => new Set([...current, id]));
    try {
      await operation();
      if (!lifecycle.current.live) return null;
      lifecycle.current.savedPending = true;
      await refresh(true);
      return null;
    } catch (error) {
      const reason = failure(error);
      if (!lifecycle.current.live) return reason;
      if (error instanceof ApiError && (error.status === 409 || error.status === 404))
        await refresh();
      if (isLive() && !inPanel) setMessage(reason);
      return reason;
    } finally {
      if (lifecycle.current.live)
        setBusy((current) => {
          const next = new Set(current);
          next.delete(id);
          return next;
        });
    }
  };

  /** Shows the tick at once; the server then works out the streak. */
  const tick = async (habit: Habit, day: HabitDay, today: string) => {
    const key = tickKey(habit.habitId, day.date);
    if (ticks.has(key)) return;
    const checked = day.state !== "checked";
    setTicks((current) => new Map(current).set(key, checked));
    const settle = () => {
      setTicks((current) => {
        const next = new Map(current);
        next.delete(key);
        return next;
      });
    };
    try {
      await checkHabit(habit.habitId, day.date, checked);
    } catch (error) {
      if (!isLive()) return;
      settle();
      toast({
        tone: "danger",
        title: checked ? "The check-in was not saved" : "The check-in was not undone",
        text: failure(error),
      });
      if (error instanceof ApiError && (error.status === 409 || error.status === 404))
        await refresh();
      return;
    }
    if (!isLive()) return;
    // Saved: it becomes part of the list, so it stays if the refresh fails.
    setPage(
      (current) =>
        current && {
          ...current,
          items: current.items.map((h) =>
            h.habitId === habit.habitId ? withTicks(h, new Map([[key, checked]]), today) : h,
          ),
        },
    );
    settle();
    lifecycle.current.savedPending = true;
    await refresh(true);
  };

  const loadMore = async () => {
    if (!page?.nextCursor) return;
    const life = lifecycle.current;
    const generation = life.generation;
    setLoadingMore(true);
    try {
      const next = await listHabits(archived, page.nextCursor, life.controller.signal);
      if (!life.live || generation !== life.generation) return;
      // If midnight passes between pages, replace the list with one date's history.
      if (next.today !== page.today || next.timeZone !== page.timeZone) {
        await refresh();
        return;
      }
      life.pages += 1;
      setPage({ ...next, items: [...page.items, ...next.items] });
      setMessage(null);
    } catch {
      if (life.live && generation === life.generation)
        setMessage("Couldn't load more habits. Try again.");
    } finally {
      if (life.live) setLoadingMore(false);
    }
  };

  return (
    <div className="page">
      <header className="page-heading">
        <h1>Habits</h1>
        <nav className="views" aria-label="Habit views">
          <Link className="view-link" to="/habits" aria-current={!archived ? "page" : undefined}>
            Active
          </Link>
          <Link
            className="view-link"
            to="/habits?archived=true"
            aria-current={archived ? "page" : undefined}
          >
            Archived
          </Link>
        </nav>
      </header>
      {/* Only heard, never seen: a visible line would push the habits down. Coming back to
          the window starts a refresh in the middle of the click; if the page moved then,
          the click would land on something else. */}
      <p role="status" className="visually-hidden">
        {page && refreshing ? "Refreshing habits..." : ""}
      </p>
      {message && (
        <Alert
          tone="danger"
          title={message}
          action={
            <Button onClick={() => void refresh()} disabled={refreshing}>
              Retry refresh
            </Button>
          }
        />
      )}
      {!page && !message && <p className="page-note">Loading habits...</p>}
      {page?.items.length === 0 &&
        (page.nextCursor ? (
          <p className="page-note">No matching habits on this page. Load more to keep looking.</p>
        ) : (
          <section className="empty-tile empty-habits">
            <h2>{archived ? "No archived habits" : "No active habits"}</h2>
            {!archived && (
              <Button
                onClick={() => {
                  openAdd("habit");
                }}
              >
                Add a habit
              </Button>
            )}
          </section>
        ))}
      {page && page.items.length > 0 && (
        <div className="bands">
          {page.items.map((habit, index) => (
            <HabitBand
              key={habit.habitId}
              habit={withTicks(habit, ticks, page.today)}
              today={page.today}
              checkInFrom={page.checkInFrom}
              index={index}
              busy={stale || busy.has(habit.habitId)}
              onTick={(day) => void tick(habit, day, page.today)}
              onRestore={() =>
                void mutate(habit.habitId, () => updateHabit(habit, { archived: false }))
              }
              onEdit={() => {
                setEditing(habit);
              }}
            />
          ))}
        </div>
      )}
      {page?.nextCursor && (
        <Button
          className="load-more"
          onClick={() => void loadMore()}
          disabled={loadingMore || refreshing || stale}
        >
          {loadingMore ? "Loading..." : "Load more"}
        </Button>
      )}
      {editing && (
        <EditHabitPanel
          habit={editing}
          busy={stale || busy.has(editing.habitId)}
          onClose={() => {
            setEditing(null);
          }}
          onSave={(fields) => mutate(editing.habitId, () => updateHabit(editing, fields), true)}
          onArchive={() =>
            mutate(editing.habitId, () => updateHabit(editing, { archived: true }), true)
          }
        />
      )}
    </div>
  );
}
