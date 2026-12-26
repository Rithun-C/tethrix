import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router";

import { ApiError } from "../api/client";
import { getDashboard, type Dashboard, type DashboardHabit } from "../api/dashboard";
import { checkHabit, profileDate } from "../api/habits";
import { updateTodo, type TodoSummary } from "../api/todos";
import { TodoRow } from "../components/TodoRow";
import { Alert } from "../ui/Alert";
import { Button } from "../ui/Button";
import { useToast } from "../ui/Toast";

// The dashboard (B9, US-50): today's todos and habits, from one request. Each section
// behaves like its own page: a todo tick shows at once and is put back if the server
// refuses (B5), a habit check-in waits for the server, which works out the streak (B7).

const longDate = new Intl.DateTimeFormat("en-GB", {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

function errorText(error: unknown): string {
  return error instanceof ApiError ? error.message : "Something went wrong.";
}

export function DashboardPage() {
  const toast = useToast();
  const [data, setData] = useState<Dashboard | null>(null);
  const [failed, setFailed] = useState(false);
  // Todos and habits the server has not confirmed yet; their controls wait.
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const request = useRef<AbortController | null>(null);

  /** `keepTodos` leaves the todos on screen as they are, so a todo ticked a moment ago
   * can still be unticked after a habit check-in. A new day replaces everything. */
  const load = useCallback(async (keepTodos = false): Promise<void> => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    try {
      const next = await getDashboard(controller.signal);
      if (controller.signal.aborted) return;
      setData((old) =>
        keepTodos && old?.today === next.today ? { ...next, todos: old.todos } : next,
      );
      setFailed(false);
    } catch {
      if (!controller.signal.aborted) setFailed(true);
    }
  }, []);

  useEffect(() => {
    // Started asynchronously: the first render already shows "loading".
    void Promise.resolve().then(() => load());
    return () => {
      request.current?.abort();
    };
  }, [load]);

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

  const toggleHabit = async (habit: DashboardHabit, day: string) => {
    markPending(habit.habitId, true);
    try {
      await checkHabit(habit, day);
    } catch (error) {
      toast({
        tone: "danger",
        title: habit.checkedToday ? "The check-in was not undone" : "The check-in was not saved",
        text: errorText(error),
      });
    }
    // After a refusal too: the habit or the date may have changed.
    await load(true);
    markPending(habit.habitId, false);
  };

  return (
    <div className="dashboard">
      <h1>Dashboard</h1>

      {data && (
        <p className="dashboard-date">
          <time dateTime={data.today}>{longDate.format(new Date(`${data.today}T00:00:00Z`))}</time>{" "}
          ({data.timeZone})
        </p>
      )}

      {!data && !failed && (
        <p className="todos-loading" role="status">
          Loading your day...
        </p>
      )}

      {failed && (
        <Alert
          tone="danger"
          title={data ? "The dashboard could not be updated" : "The dashboard could not be loaded"}
          action={
            <Button size="sm" onClick={() => void load()}>
              Try again
            </Button>
          }
        >
          {data ? "What you see may be out of date." : "Check your connection, then try again."}
        </Alert>
      )}

      {data && (
        <div className="dashboard-sections">
          <section aria-labelledby="dashboard-todos">
            <div className="dashboard-heading">
              <h2 id="dashboard-todos">Todos</h2>
              <Link to="/todos">{data.todos.hasMore ? "See more todos" : "Open todos"}</Link>
            </div>
            {data.todos.items.length === 0 ? (
              <p className="todos-empty">Nothing due today or overdue.</p>
            ) : (
              <ul className="todo-list" aria-label="Todos due today or overdue">
                {data.todos.items.map((todo) => (
                  <TodoRow
                    key={todo.todoId}
                    todo={todo}
                    today={data.today}
                    busy={pending.has(todo.todoId)}
                    onToggle={() => void toggleTodo(todo)}
                  />
                ))}
              </ul>
            )}
          </section>

          <section aria-labelledby="dashboard-habits">
            <div className="dashboard-heading">
              <h2 id="dashboard-habits">Habits</h2>
              <Link to="/habits">{data.habits?.hasMore ? "See more habits" : "Open habits"}</Link>
            </div>
            {data.habits === null ? (
              <Alert tone="danger" title="Your habits could not be loaded">
                Your todos are up to date.
              </Alert>
            ) : data.habits.items.length === 0 ? (
              <p className="todos-empty">
                {data.habits.hasMore
                  ? "Not every habit could be checked here. Open habits to see them all."
                  : "No habits scheduled today."}
              </p>
            ) : (
              <ul className="todo-list" aria-label="Habits due today">
                {data.habits.items.map((habit) => (
                  <li key={habit.habitId} className="todo-item">
                    <span className="todo-title todo-title-text">{habit.name}</span>
                    <span className="dashboard-streak">Streak: {habit.currentStreak}</span>
                    <Button
                      size="sm"
                      variant={habit.checkedToday ? "secondary" : "primary"}
                      disabled={pending.has(habit.habitId) || failed}
                      aria-label={`${habit.checkedToday ? "Undo check-in" : "Check in"}: ${habit.name}`}
                      onClick={() => void toggleHabit(habit, data.today)}
                    >
                      {habit.checkedToday ? "Undo" : "Check in"}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
