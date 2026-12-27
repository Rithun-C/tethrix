import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router";

import { ApiError } from "../api/client";
import { getDashboard, type Dashboard, type DashboardHabit } from "../api/dashboard";
import { checkHabit, profileDate } from "../api/habits";
import { sortForView, updateTodo, type TodoSummary } from "../api/todos";
import { TethrixLogo } from "../brand/Logo";
import { useShell } from "../components/shell";
import {
  PRIORITY_WORDS,
  ROOMY_LIMIT,
  toRows,
  toTiles,
  weight,
  type Tile,
} from "../components/tiles";
import { dueText, longDay, shortDay } from "../dates";
import { Alert } from "../ui/Alert";
import { Button } from "../ui/Button";
import { useToast } from "../ui/Toast";

// The Today page (US-50; look: docs/bolts/redesign-blocks.md): today's todos and habits
// as tiles, from one request. A todo tick shows at once and is put back if the server
// refuses (B5). So does a habit check-in; its streak follows when the server has it.

function errorText(error: unknown): string {
  return error instanceof ApiError ? error.message : "Something went wrong.";
}

export function TodayPage() {
  const toast = useToast();
  const { openAdd, openAccount, added, setTimeZone } = useShell();
  const [data, setData] = useState<Dashboard | null>(null);
  const [failed, setFailed] = useState(false);
  // Todos and habits the server has not confirmed yet; their controls wait.
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const request = useRef<AbortController | null>(null);
  const shownDay = useRef<string | null>(null);
  // Check-ins on their way to the server. An answer read before one of them was saved must
  // not take its tick away.
  const checking = useRef(new Map<string, boolean>());
  // Habits already checked when the day was loaded. On a busy day these fold into one
  // row; a tile finished now stays in its place, so a wrong tap is easy to undo.
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const [showDone, setShowDone] = useState(false);

  /**
   * "day" starts the page again. "checkIn" and "added" keep the todos finished a moment
   * ago on screen (the server no longer sends them), so they can still be undone. A new
   * day always starts again.
   */
  const load = useCallback(
    async (reason: "day" | "checkIn" | "added" = "day"): Promise<void> => {
      request.current?.abort();
      const controller = new AbortController();
      request.current = controller;
      try {
        const answer = await getDashboard(controller.signal);
        if (controller.signal.aborted) return;
        const next: Dashboard = {
          ...answer,
          habits: answer.habits && {
            ...answer.habits,
            items: answer.habits.items.map((h) => ({
              ...h,
              checkedToday: checking.current.get(h.habitId) ?? h.checkedToday,
            })),
          },
        };
        const old = shownDay.current;
        const fresh = reason === "day" || old !== next.today;
        shownDay.current = next.today;
        setData((before) => {
          if (fresh || !before) return next;
          if (reason === "checkIn") return { ...next, todos: before.todos };
          const finished = before.todos.items.filter((t) => t.completed);
          const items = sortForView([...next.todos.items, ...finished], "today");
          return { ...next, todos: { ...next.todos, items } };
        });
        if (fresh) {
          const checked = next.habits?.items.filter((h) => h.checkedToday) ?? [];
          setFolded(new Set(checked.map((h) => h.habitId)));
          setShowDone(false);
        }
        setTimeZone(next.timeZone);
        setFailed(false);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    },
    [setTimeZone],
  );

  // Reads the day at the start, and again after the + button saved something.
  const addedCount = added.todo + added.habit;
  useEffect(() => {
    // Started asynchronously: the first render already shows "loading".
    void Promise.resolve().then(() => load(addedCount > 0 ? "added" : "day"));
    return () => {
      request.current?.abort();
    };
  }, [load, addedCount]);

  // A tab left open overnight would show yesterday. Only a new day reloads the page on
  // return: reloading every time could move a row under the pointer mid-click.
  const today = data?.today;
  const timeZone = data?.timeZone;
  useEffect(() => {
    const focused = () => {
      if (timeZone && profileDate(timeZone) !== today) void load();
    };
    window.addEventListener("focus", focused);
    return () => {
      window.removeEventListener("focus", focused);
    };
  }, [today, timeZone, load]);

  const markPending = (id: string, on: boolean) => {
    setPending((current) => {
      const copy = new Set(current);
      if (on) copy.add(id);
      else copy.delete(id);
      return copy;
    });
  };

  const replaceTodo = (todo: TodoSummary) => {
    setData(
      (current) =>
        current && {
          ...current,
          todos: {
            ...current.todos,
            items: current.todos.items.map((t) => (t.todoId === todo.todoId ? todo : t)),
          },
        },
    );
  };

  const toggleTodo = async (todo: TodoSummary) => {
    replaceTodo({ ...todo, completed: !todo.completed });
    markPending(todo.todoId, true);
    try {
      replaceTodo(await updateTodo(todo.todoId, { completed: !todo.completed }));
    } catch (error) {
      replaceTodo(todo);
      toast({
        tone: "danger",
        title: todo.completed ? "The todo was not unticked" : "The todo was not ticked off",
        text: errorText(error),
      });
      // Changed or deleted somewhere else: show what is there now.
      if (error instanceof ApiError && (error.status === 404 || error.status === 409)) await load();
    } finally {
      markPending(todo.todoId, false);
    }
  };

  const showChecked = (habitId: string, checked: boolean) => {
    setData(
      (current) =>
        current && {
          ...current,
          habits: current.habits && {
            ...current.habits,
            items: current.habits.items.map((h) =>
              h.habitId === habitId ? { ...h, checkedToday: checked } : h,
            ),
          },
        },
    );
  };

  const toggleHabit = async (habit: DashboardHabit, day: string) => {
    const { habitId } = habit;
    const checked = !habit.checkedToday;
    checking.current.set(habitId, checked);
    showChecked(habitId, checked);
    markPending(habitId, true);
    try {
      await checkHabit(habitId, day, checked);
      checking.current.delete(habitId);
    } catch (error) {
      checking.current.delete(habitId);
      showChecked(habitId, !checked);
      toast({
        tone: "danger",
        title: habit.checkedToday ? "The check-in was not undone" : "The check-in was not saved",
        text: errorText(error),
      });
    }
    markPending(habitId, false);
    // For the streak, and after a refusal too: the habit or the date may have changed.
    await load("checkIn");
  };

  const todos = data?.todos.items ?? [];
  const habits = data?.habits?.items ?? [];
  const tiles = toTiles(todos, habits);
  const left = tiles.filter((t) => !t.done).length;
  const more = Boolean(data?.todos.hasMore) || Boolean(data?.habits?.hasMore);
  // Only when the whole day is on screen: a list that is cut or missing may hide work.
  const complete = data !== null && data.habits !== null && !more;
  const allDone = complete && tiles.length > 0 && left === 0;
  const busy = tiles.length > ROOMY_LIMIT;
  const hidden = allDone ? tiles : busy ? tiles.filter((t) => t.done && folded.has(t.id)) : [];
  const shown = showDone ? tiles : tiles.filter((t) => !hidden.includes(t));

  const toggle = (tile: Tile, day: string) => {
    if (tile.kind === "todo") void toggleTodo(tile.todo);
    else void toggleHabit(tile.habit, day);
  };

  return (
    <div className="today">
      {/* The logo is what people see; screen readers still get the day and the count. */}
      <h1 className="visually-hidden">
        {data ? (
          <time dateTime={data.today}>
            {tiles.length > 0 ? shortDay(data.today) : longDay(data.today)}
          </time>
        ) : (
          "Today"
        )}
        {tiles.length > 0 &&
          (left > 0 ? `: ${String(left)}${more ? "+" : ""} to go` : allDone ? ": all done" : "")}
      </h1>
      <header className="page-heading today-heading">
        <TethrixLogo size={36} />
        <Button variant="ink" className="account-button" aria-label="Account" onClick={openAccount}>
          <AccountIcon />
        </Button>
      </header>

      {!data && !failed && (
        <p className="page-note" role="status">
          Loading your day...
        </p>
      )}

      {failed && (
        <Alert
          tone="danger"
          title={data ? "Your day could not be updated" : "Your day could not be loaded"}
          action={<Button onClick={() => void load()}>Try again</Button>}
        >
          {data ? "What you see may be out of date." : "Check your connection, then try again."}
        </Alert>
      )}

      {data?.habits === null && (
        <Alert tone="danger" title="Your habits could not be loaded">
          Your todos are up to date.
        </Alert>
      )}

      {data && tiles.length === 0 && (
        <div className="tiles">
          {!data.todos.hasMore && (
            <section className="empty-tile empty-todos">
              <h2>Nothing due today</h2>
              <Button
                variant="ink"
                onClick={() => {
                  openAdd("todo");
                }}
              >
                Add a todo
              </Button>
            </section>
          )}
          {data.habits && !data.habits.hasMore && (
            <section className="empty-tile empty-habits">
              <h2>No habits scheduled today</h2>
              <Button
                onClick={() => {
                  openAdd("habit");
                }}
              >
                Add a habit
              </Button>
            </section>
          )}
        </div>
      )}

      {data && tiles.length > 0 && (
        <div className={`tiles${busy ? " tiles-busy" : ""}`} role="group" aria-label="Due today">
          {allDone && !showDone && (
            <section className="empty-tile empty-habits" role="status">
              <h2>All done</h2>
              <p>{doneLine(todos.length, habits.length)}</p>
            </section>
          )}
          {toRows(shown).map((row) => (
            <div key={row[0]?.id} className={`tile-row tile-row-${weight(row)}`}>
              {row.map((tile) => (
                <TileButton
                  key={tile.id}
                  tile={tile}
                  today={data.today}
                  wide={row.length === 1}
                  disabled={pending.has(tile.id) || (tile.kind === "habit" && failed)}
                  onClick={() => {
                    toggle(tile, data.today);
                  }}
                />
              ))}
            </div>
          ))}
          {hidden.length > 0 && (
            <button
              type="button"
              className="done-row"
              aria-expanded={showDone}
              onClick={() => {
                setShowDone(!showDone);
              }}
            >
              <span>Done today: {hidden.length}</span>
              <span>{showDone ? "Hide" : "Show"}</span>
            </button>
          )}
        </div>
      )}

      {more && (
        <p className="more-links">
          {data?.todos.hasMore && <Link to="/todos">See more todos</Link>}
          {data?.habits?.hasMore && <Link to="/habits">See more habits</Link>}
        </p>
      )}
    </div>
  );
}

function doneLine(todos: number, habits: number): string {
  const count = (n: number, word: string) => `${String(n)} ${word}${n === 1 ? "" : "s"}`;
  const parts = [todos && count(todos, "todo"), habits && count(habits, "habit")].filter(Boolean);
  return `${parts.join(" and ")} finished today.`;
}

function AccountIcon() {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" className="line-icon">
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21c1-5 4-7 8-7s7 2 8 7" />
    </svg>
  );
}

interface TileButtonProps {
  tile: Tile;
  today: string;
  wide: boolean;
  disabled: boolean;
  onClick: () => void;
}

/** One todo or habit. The whole tile is the button; pressed means finished. */
function TileButton({ tile, today, wide, disabled, onClick }: TileButtonProps) {
  const colour =
    tile.kind === "todo"
      ? `block-${tile.todo.priority ?? "none"} tile-${tile.todo.priority ?? "none"}`
      : `block-habit-${String(tile.colour)}`;
  const classes = ["tile", tile.done ? "block-done tile-done" : colour, wide ? "tile-wide" : ""];
  let meta: string;
  let hint: string;
  if (tile.kind === "todo") {
    meta = tile.done ? "Done" : dueText(tile.todo.dueDate, today);
    hint = tile.todo.priority ? `Todo, ${PRIORITY_WORDS[tile.todo.priority]}` : "Todo";
  } else {
    const streak = tile.habit.currentStreak;
    meta = streak > 0 ? `${String(streak)} in a row` : "No streak yet";
    hint = "Habit";
  }
  return (
    <button
      type="button"
      className={classes.filter(Boolean).join(" ")}
      aria-pressed={tile.done}
      disabled={disabled}
      onClick={onClick}
    >
      <span className="tile-title">{tile.kind === "todo" ? tile.todo.title : tile.habit.name}</span>
      {/* The spaces keep the words apart for screen readers. */}{" "}
      <span className="tile-foot">
        <span>{meta}</span> <span className="visually-hidden">{hint}</span>
        <span className="tile-box" aria-hidden="true" />
      </span>
    </button>
  );
}
