import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router";

import { getCalendar, type Calendar } from "../api/calendar";
import { ApiError } from "../api/client";
import { checkHabit, profileDate } from "../api/habits";
import { updateTodo } from "../api/todos";
import { canTap, withTick } from "../components/habitDays";
import { dayItems, summarize, type DayItem } from "../components/monthDays";
import { useShell } from "../components/shell";
import { PRIORITY_WORDS } from "../components/tiles";
import { addMonths, dayHeading, longDay, monthDays, monthTitle, weekdayIndex } from "../dates";
import { Alert } from "../ui/Alert";
import { Button } from "../ui/Button";
import { useToast } from "../ui/Toast";

// The Calendar page (docs/bolts/calendar.md): a month, and the todos and habits of the
// chosen day. A tick shows at once and is put back if the server refuses.

const WEEKDAYS = ["M", "T", "W", "T", "F", "S", "S"];
// The server answers for these years only.
const FIRST_MONTH = "2000-01";
const LAST_MONTH = "2099-12";

export function CalendarPage() {
  const toast = useToast();
  const { added, setAddDay, setTimeZone } = useShell();
  // null: today, whichever day that is for the server.
  const [picked, setPicked] = useState<string | null>(null);
  const [data, setData] = useState<Calendar | null>(null);
  const [failed, setFailed] = useState(false);
  // Items the server has not confirmed yet; another tap on them waits.
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const request = useRef<AbortController | null>(null);

  const month = picked?.slice(0, 7) ?? null;
  const load = useCallback(async (): Promise<void> => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    try {
      const next = await getCalendar(month, controller.signal);
      if (controller.signal.aborted) return;
      setData(next);
      setTimeZone(next.timeZone);
      setFailed(false);
    } catch {
      if (!controller.signal.aborted) setFailed(true);
    }
  }, [month, setTimeZone]);

  // At the start, for another month, and after the + button saved something.
  const addedCount = added.todo + added.habit;
  useEffect(() => {
    void Promise.resolve().then(load);
    return () => {
      request.current?.abort();
    };
  }, [load, addedCount]);

  const today = data?.today;
  const timeZone = data?.timeZone;
  useEffect(() => {
    // As on Today: only a new day reloads, so nothing moves under a finger.
    const focused = () => {
      if (timeZone && profileDate(timeZone) !== today) void load();
    };
    window.addEventListener("focus", focused);
    return () => {
      window.removeEventListener("focus", focused);
    };
  }, [today, timeZone, load]);

  const selected = picked ?? today ?? null;
  // The + button fills in the chosen day.
  useEffect(() => {
    setAddDay(selected);
    return () => {
      setAddDay(null);
    };
  }, [selected, setAddDay]);

  /** Puts `item` in place of the one with the same id (and day, for a habit). */
  const put = (item: DayItem) => {
    setData((current) => {
      if (!current) return current;
      if (item.kind === "todo") {
        const items = current.todos.items.map((t) => (t.todoId === item.id ? item.todo : t));
        return { ...current, todos: { ...current.todos, items } };
      }
      if (!current.habits) return current;
      const items = current.habits.items.map((h) =>
        h.habitId === item.id
          ? { ...h, days: h.days.map((d) => (d.date === item.cell.date ? item.cell : d)) }
          : h,
      );
      return { ...current, habits: { ...current.habits, items } };
    });
  };

  const toggle = async (item: DayItem, now: string) => {
    const key = itemKey(item);
    if (pending.has(key)) return;
    setPending((current) => new Set([...current, key]));
    const done = !item.done;
    // A finished todo stays on this day until the month is read again, so a wrong tap is
    // easy to undo.
    put(
      item.kind === "todo"
        ? { ...item, todo: { ...item.todo, completed: done } }
        : { ...item, cell: withTick(item.cell, done, now) },
    );
    try {
      if (item.kind === "todo") await updateTodo(item.id, { completed: done });
      else await checkHabit(item.id, item.cell.date, done);
    } catch (error) {
      put(item);
      toast({
        tone: "danger",
        title: done ? "The tick was not saved" : "The tick was not undone",
        text: error instanceof ApiError ? error.message : "Something went wrong.",
      });
      // Changed or deleted somewhere else: show what is there now.
      if (error instanceof ApiError && (error.status === 404 || error.status === 409)) await load();
    } finally {
      setPending((current) => {
        const copy = new Set(current);
        copy.delete(key);
        return copy;
      });
    }
  };

  const failure = failed && (
    <Alert
      tone="danger"
      title="Your calendar could not be loaded"
      action={<Button onClick={() => void load()}>Try again</Button>}
    >
      Check your connection, then try again.
    </Alert>
  );

  if (!data || !today || !selected) {
    return (
      <div className="page">
        <header className="page-heading">
          <h1>Calendar</h1>
        </header>
        {failure ||
          (!failed && (
            <p className="page-note" role="status">
              Loading your calendar...
            </p>
          ))}
      </div>
    );
  }

  const shownMonth = selected.slice(0, 7);
  // Another month on its way: its days are there at once, without colours.
  const shown = data.month === shownMonth ? data : null;
  const items = shown ? dayItems(shown, selected) : [];
  const goTo = (to: string) => {
    setPicked(to === today.slice(0, 7) ? today : `${to}-01`);
  };

  return (
    <div className="page calendar">
      <header className="page-heading">
        <h1>{monthTitle(shownMonth, today)}</h1>
        <nav className="views" aria-label="Month">
          {shownMonth !== today.slice(0, 7) && (
            <Button
              variant="quiet"
              className="month-button"
              onClick={() => {
                setPicked(today);
              }}
            >
              Today
            </Button>
          )}
          <Button
            variant="quiet"
            className="month-button"
            aria-label="Previous month"
            disabled={shownMonth <= FIRST_MONTH}
            onClick={() => {
              goTo(addMonths(shownMonth, -1));
            }}
          >
            <Arrow path="M15 5l-7 7 7 7" />
          </Button>
          <Button
            variant="quiet"
            className="month-button"
            aria-label="Next month"
            disabled={shownMonth >= LAST_MONTH}
            onClick={() => {
              goTo(addMonths(shownMonth, 1));
            }}
          >
            <Arrow path="M9 5l7 7-7 7" />
          </Button>
        </nav>
      </header>
      {failure}
      <div className="calendar-parts">
        <div className="month" role="group" aria-label="Days">
          {WEEKDAYS.map((name, i) => (
            <span key={i} className="month-weekday" aria-hidden="true">
              {name}
            </span>
          ))}
          {monthDays(shownMonth).map((day, i) => {
            const summary = shown && summarize(shown, day);
            const look = summary && summary.look !== "none" ? summary.look : "plain";
            const classes = ["day", `day-look-${look}`];
            if (i === 0) classes.push(`day-column-${String(weekdayIndex(day))}`);
            if (day > today) classes.push("day-to-come");
            const words = [longDay(day)];
            if (summary && summary.total > 0)
              words.push(`${String(summary.done)} of ${String(summary.total)} done`);
            if (summary && summary.openTodos > 0)
              words.push(
                `${String(summary.openTodos)} open todo${summary.openTodos > 1 ? "s" : ""}`,
              );
            return (
              <button
                key={day}
                type="button"
                className={classes.join(" ")}
                aria-label={words.join(", ")}
                aria-pressed={day === selected}
                aria-current={day === today ? "date" : undefined}
                onClick={() => {
                  setPicked(day);
                }}
              >
                <span className="day-number">{Number(day.slice(8))}</span>
                {look === "full" && <Tick />}
                {summary !== null && summary.openTodos > 0 && <span className="day-open" />}
              </button>
            );
          })}
        </div>

        <section className="day-list" aria-label={longDay(selected)}>
          <h2>
            <span>{dayHeading(selected, today)}</span>
            {items.length > 0 && (
              <span className="day-count">
                {items.filter((i) => i.done).length} of {items.length} done
              </span>
            )}
          </h2>
          {!shown && !failed && (
            <p className="page-note" role="status">
              Loading...
            </p>
          )}
          {shown && items.length === 0 && <p className="page-note">Nothing on this day.</p>}
          {shown && items.length > 0 && (
            <ul>
              {items.map((item) => (
                <li key={itemKey(item)}>
                  <DayRow
                    item={item}
                    today={today}
                    locked={
                      item.kind === "habit" && !canTap(item.cell, shown.checkInFrom, shown.today)
                    }
                    onClick={() => void toggle(item, today)}
                  />
                </li>
              ))}
            </ul>
          )}
          {shown?.habits === null && (
            <Alert tone="danger" title="Your habits could not be loaded">
              Your todos are up to date.
            </Alert>
          )}
          {(shown?.todos.hasMore || shown?.habits?.hasMore) && (
            <p className="more-links">
              This month has more than fits here.
              {shown.todos.hasMore && <Link to="/todos">All todos</Link>}
              {shown.habits?.hasMore && <Link to="/habits">All habits</Link>}
            </p>
          )}
        </section>
      </div>
    </div>
  );
}

function itemKey(item: DayItem): string {
  return item.kind === "todo" ? item.id : `${item.id}:${item.cell.date}`;
}

const HABIT_WORDS = {
  checked: "Habit, done",
  missed: "Habit, missed",
  pending: "Habit",
  upcoming: "Habit, planned",
  // Never listed; here so that a new state cannot be forgotten.
  notScheduled: "Habit",
  beforeCreation: "Habit",
} as const;

interface DayRowProps {
  item: DayItem;
  today: string;
  /** A habit too long ago or still to come: shown, but it cannot be changed. */
  locked: boolean;
  onClick: () => void;
}

function DayRow({ item, today, locked, onClick }: DayRowProps) {
  let colour: string;
  let title: string;
  let meta: string;
  if (item.kind === "todo") {
    const { dueDate, priority } = item.todo;
    colour = priority ?? "none";
    title = item.todo.title;
    meta = item.done ? "Done" : dueDate !== null && dueDate < today ? "Late" : "Todo";
  } else {
    colour = `habit-${String(item.colour)}`;
    title = item.habit.name;
    meta = HABIT_WORDS[item.cell.state];
  }
  return (
    <button
      type="button"
      className={`day-row block-${item.done ? "done" : colour}`}
      aria-pressed={item.done}
      disabled={locked}
      onClick={onClick}
    >
      <span className="day-row-parts">
        <span className="tile-box" aria-hidden="true" />
        <span className="day-row-title">{title}</span> <span className="day-row-meta">{meta}</span>
        {item.kind === "todo" && item.todo.priority && (
          <>
            {" "}
            <span className="visually-hidden">{PRIORITY_WORDS[item.todo.priority]}</span>
          </>
        )}
      </span>
    </button>
  );
}

function Arrow({ path }: { path: string }) {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" className="line-icon">
      <path d={path} />
    </svg>
  );
}

function Tick() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="line-icon day-tick">
      <path d="M5 13l5 5 9-11" />
    </svg>
  );
}
