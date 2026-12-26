import { useCallback, useEffect, useRef, useState, type SyntheticEvent } from "react";
import { Link, useSearchParams } from "react-router";
import { ApiError } from "../api/client";
import {
  checkHabit,
  createHabit,
  listHabits,
  profileDate,
  updateHabit,
  type Habit,
  type HabitFields,
  type HabitPage,
  type HistoryState,
  type Schedule,
} from "../api/habits";
import { useAuth } from "../auth/AuthProvider";
import { useShell } from "../components/shell";
import { Alert } from "../ui/Alert";
import { Button } from "../ui/Button";
import { Checkbox } from "../ui/Checkbox";
import { Field } from "../ui/Field";

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const STATES: Record<HistoryState, string> = {
  beforeCreation: "Before creation",
  checked: "Checked",
  notScheduled: "Not scheduled",
  pending: "Pending today",
  missed: "Missed",
};
const SYMBOLS: Record<HistoryState, string> = {
  beforeCreation: "–",
  checked: "✓",
  notScheduled: "·",
  pending: "○",
  missed: "×",
};
function scheduleText(schedule: Schedule): string {
  return schedule === "daily" ? "Every day" : schedule.map((d) => WEEKDAYS[d - 1]).join(", ");
}
function sameSchedule(a: Schedule, b: Schedule): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
function failure(error: unknown): string {
  if (error instanceof ApiError && (error.status === 409 || error.status === 404)) {
    return "This habit changed or is no longer available. Refresh the list before trying again. Cancel and reopen any edit before trying again.";
  }
  return error instanceof ApiError ? error.message : "Could not reach the server. Try again.";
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
  const { added, setTimeZone } = useShell();
  const [page, setPage] = useState<HabitPage | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [stale, setStale] = useState(false);
  const [formKey, setFormKey] = useState(0);
  const lifecycle = useRef({
    live: true,
    generation: 0,
    pages: 1,
    savedPending: false,
    controller: new AbortController(),
  });

  // Replace all loaded pages after a change; appending the first page would leave
  // duplicate cards and stale history in pages the user has already opened.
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

  const mutate = async (id: string, operation: () => Promise<unknown>): Promise<boolean> => {
    setBusy((current) => new Set([...current, id]));
    try {
      await operation();
      if (!lifecycle.current.live) return true;
      lifecycle.current.savedPending = true;
      if (id === "new") setFormKey((n) => n + 1);
      await refresh(true);
      return true;
    } catch (error) {
      if (!lifecycle.current.live) return false;
      if (error instanceof ApiError && (error.status === 409 || error.status === 404))
        await refresh();
      if (isLive()) setMessage(failure(error));
      return false;
    } finally {
      if (lifecycle.current.live)
        setBusy((current) => {
          const next = new Set(current);
          next.delete(id);
          return next;
        });
    }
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
    <div className="habits-page">
      <header className="todos-heading">
        <div>
          <h1>Habits</h1>
          <p>Small routines, one day at a time.</p>
        </div>
      </header>
      <nav className="view-tabs" aria-label="Habit views">
        <Link className="view-tab" to="/habits" aria-current={!archived ? "page" : undefined}>
          Active
        </Link>
        <Link
          className="view-tab"
          to="/habits?archived=true"
          aria-current={archived ? "page" : undefined}
        >
          Archived
        </Link>
      </nav>
      {page && (
        <p className="habit-calendar">
          Today: <time dateTime={page.today}>{page.today}</time> ({page.timeZone})
        </p>
      )}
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
      {!archived && (
        <section className="habit-add" aria-label="Add habit">
          <h2>Add habit</h2>
          <HabitForm
            key={formKey}
            disabled={!page || stale || busy.has("new")}
            submitLabel="Add habit"
            onSave={(fields) => mutate("new", () => createHabit(fields))}
          />
        </section>
      )}
      {!page && !message && <p role="status">Loading habits...</p>}
      {page && (
        <>
          <p className="habit-legend">
            Last 30 days, oldest first. ✓ Checked · Not scheduled × Missed ○ Pending today – Before
            creation. Off-schedule check-ins stay visible.
          </p>
          {/* Always present, so its line never pushes the cards down. Returning to the
              window starts a refresh in the middle of the click; if the page moved then,
              the click would land on something else. */}
          <p role="status" className="habit-refresh">
            {refreshing ? "Refreshing habits..." : ""}
          </p>
          {page.items.length === 0 && (
            <p className="todos-empty">
              {page.nextCursor
                ? "No matching habits on this page. Load more to keep looking."
                : archived
                  ? "No archived habits."
                  : "No active habits. Add one above."}
            </p>
          )}
          <div className="habit-list">
            {page.items.map((habit) => (
              <HabitCard
                key={habit.habitId}
                habit={habit}
                today={page.today}
                busy={stale || busy.has(habit.habitId)}
                mutate={(operation) => mutate(habit.habitId, operation)}
              />
            ))}
          </div>
          {page.nextCursor && (
            <Button onClick={() => void loadMore()} disabled={loadingMore || refreshing || stale}>
              {loadingMore ? "Loading..." : "Load more"}
            </Button>
          )}
        </>
      )}
    </div>
  );
}

function HabitCard({
  habit,
  today,
  busy,
  mutate,
}: {
  habit: Habit;
  today: string;
  busy: boolean;
  mutate: (operation: () => Promise<unknown>) => Promise<boolean>;
}) {
  const [editHabit, setEditHabit] = useState<Habit | null>(null);
  const [confirmArchive, setConfirmArchive] = useState(false);
  return (
    <article className="habit-card" aria-label={habit.name} aria-busy={busy}>
      <div className="habit-heading">
        <h2>{habit.name}</h2>
        <span>{scheduleText(habit.schedule)}</span>
      </div>
      <p>{habit.archived ? "Archived" : habit.dueToday ? "Due today" : "Not scheduled today"}</p>
      <p className="habit-streaks">
        <span>
          Current streak: <strong>{habit.currentStreak}</strong>
        </span>
        <span>
          Longest streak: <strong>{habit.longestStreak}</strong>
        </span>
      </p>
      <ol className="habit-history" aria-label="Last 30 days">
        {habit.history.map((cell) => {
          const label = `${cell.date}: ${STATES[cell.state]}${cell.state === "checked" && !cell.scheduled ? " (off schedule)" : ""}`;
          return (
            <li
              key={cell.date}
              className={`habit-day habit-day-${cell.state}`}
              aria-label={label}
              title={label}
            >
              <span aria-hidden="true">{SYMBOLS[cell.state]}</span>
              <span className="habit-day-date">{cell.date.slice(8)}</span>
            </li>
          );
        })}
      </ol>
      <details className="habit-history-text">
        <summary>History dates and states</summary>
        <ul>
          {habit.history.map((cell) => (
            <li key={cell.date}>
              <time dateTime={cell.date}>{cell.date}</time>: {STATES[cell.state]}
              {cell.state === "checked" && !cell.scheduled ? " (off schedule)" : ""}
            </li>
          ))}
        </ul>
      </details>
      <div className="todo-edit-actions">
        {!habit.archived && (
          <Button
            variant={habit.checkedToday ? "secondary" : "primary"}
            disabled={busy || (!habit.dueToday && !habit.checkedToday)}
            onClick={() => void mutate(() => checkHabit(habit, today))}
          >
            {habit.checkedToday ? "Undo today's check-in" : "Check in today"}
          </Button>
        )}
        <Button
          disabled={busy || editHabit !== null}
          onClick={() => {
            setEditHabit(habit);
          }}
        >
          Edit
        </Button>
        {habit.archived ? (
          <Button
            disabled={busy}
            onClick={() => void mutate(() => updateHabit(habit, { archived: false }))}
          >
            Restore
          </Button>
        ) : (
          <Button
            disabled={busy}
            onClick={() => {
              setConfirmArchive(true);
            }}
          >
            Archive
          </Button>
        )}
      </div>
      {confirmArchive && (
        <div className="habit-confirm">
          <p>
            Archive this habit? It will be hidden from Active and check-ins will be locked. Missed
            scheduled days still count; archiving does not pause streaks.
          </p>
          <Button
            disabled={busy}
            onClick={() => void mutate(() => updateHabit(habit, { archived: true }))}
          >
            Confirm archive
          </Button>
          <Button
            disabled={busy}
            onClick={() => {
              setConfirmArchive(false);
            }}
          >
            Cancel archive
          </Button>
        </div>
      )}
      {editHabit && (
        <HabitForm
          initial={editHabit}
          disabled={busy}
          submitLabel="Save habit"
          onCancel={() => {
            setEditHabit(null);
          }}
          onSave={async (fields) => {
            const saved = await mutate(() => updateHabit(editHabit, fields));
            if (saved) setEditHabit(null);
            return saved;
          }}
        />
      )}
    </article>
  );
}

function HabitForm({
  initial,
  disabled,
  submitLabel,
  onSave,
  onCancel,
}: {
  initial?: Habit;
  disabled: boolean;
  submitLabel: string;
  onSave: (fields: HabitFields) => Promise<boolean>;
  onCancel?: () => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [daily, setDaily] = useState(!initial || initial.schedule === "daily");
  const [days, setDays] = useState<number[]>(
    initial && initial.schedule !== "daily" ? initial.schedule : [],
  );
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  // Keep the version shown when editing began, even if focus refresh updates props.
  const [original] = useState(initial);
  const schedule: Schedule = daily || days.length === 7 ? "daily" : days;
  const submit = async (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (
      !name.trim() ||
      Array.from(name.trim()).length > 100 ||
      Array.from(name.trim()).some(
        (character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
      )
    ) {
      setError("Use a name of 1 to 100 characters on one line.");
      return;
    }
    if (!daily && days.length === 0) {
      setError("Choose at least one weekday.");
      return;
    }
    if (original && !sameSchedule(original.schedule, schedule) && !confirm) {
      setConfirm(true);
      return;
    }
    setError(null);
    await onSave({ name: name.trim(), schedule });
  };
  return (
    <form className="habit-form" onSubmit={(event) => void submit(event)}>
      <fieldset disabled={disabled}>
        <Field label="Habit name">
          {(id) => (
            <input
              id={id}
              className="input"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setConfirm(false);
              }}
              maxLength={200}
              required
            />
          )}
        </Field>
        <label className="habit-choice">
          <Checkbox
            checked={daily}
            onChange={(e) => {
              setDaily(e.target.checked);
              setConfirm(false);
            }}
          />
          Every day
        </label>
        {!daily && (
          <fieldset className="habit-weekdays">
            <legend>Scheduled weekdays</legend>
            {WEEKDAYS.map((day, i) => (
              <label className="habit-choice" key={day}>
                <Checkbox
                  checked={days.includes(i + 1)}
                  onChange={(e) => {
                    setDays((previous) =>
                      e.target.checked
                        ? [...previous, i + 1].sort((a, b) => a - b)
                        : previous.filter((d) => d !== i + 1),
                    );
                    setConfirm(false);
                  }}
                />
                {day}
              </label>
            ))}
          </fieldset>
        )}
        {error && <p role="alert">{error}</p>}
        {confirm && (
          <p role="alert">
            Changing the schedule recalculates all historical streaks. Existing off-schedule
            check-ins are kept. Confirm to save this schedule.
          </p>
        )}
        <div className="todo-edit-actions">
          <Button type="submit" variant="primary">
            {confirm ? "Confirm schedule change" : submitLabel}
          </Button>
          {onCancel && <Button onClick={onCancel}>Cancel edit</Button>}
        </div>
      </fieldset>
    </form>
  );
}
