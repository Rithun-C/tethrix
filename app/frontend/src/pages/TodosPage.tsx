import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";

import { ApiError } from "../api/client";
import {
  deleteTodo,
  listTodos,
  sortForView,
  updateTodo,
  type TodoChanges,
  type TodoSummary,
  type View,
} from "../api/todos";
import { EditTodoPanel } from "../components/EditTodoPanel";
import { useShell } from "../components/shell";
import { groupTodos } from "../components/todoGroups";
import { TodoRow } from "../components/TodoRow";
import { browserToday } from "../dates";
import { Alert } from "../ui/Alert";
import { Button } from "../ui/Button";
import { useToast } from "../ui/Toast";

// The Todos page (B5, US-10 to US-13; look: docs/bolts/redesign-blocks.md). Changes are optimistic (B5 decision 4): the list
// changes at once, and if the server refuses, the old copy is put back and a toast
// says why. Every piece of user text is rendered as React text, never as HTML (SR-35).

const VIEWS = {
  open: { label: "Open", api: "all" },
  done: { label: "Done", api: "completed" },
} as const;
type ViewName = keyof typeof VIEWS;

/** Old links used ?view=completed; every other old view is now part of Open. */
function viewFrom(requested: string | null): ViewName {
  return requested === "done" || requested === "completed" ? "done" : "open";
}

function errorText(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  return "Something went wrong.";
}

type LoadState = "loading" | "ready" | "error";

export function TodosPage() {
  const [params] = useSearchParams();
  const viewName = viewFrom(params.get("view"));
  const view = VIEWS[viewName].api;
  const toast = useToast();
  const { added, openAdd } = useShell();

  const [items, setItems] = useState<TodoSummary[]>([]);
  const [today, setToday] = useState(browserToday);
  const [cursor, setCursor] = useState<string | null>(null);
  // Which load the list on screen belongs to. The same view read again keeps the old list
  // on screen until the new one is there; another view shows "loading".
  const [loaded, setLoaded] = useState<{ key: string; view: View; ok: boolean } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [reloadCount, setReloadCount] = useState(0);
  // Items the server has not confirmed yet; their controls wait.
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());

  const reload = useCallback(() => {
    setReloadCount((n) => n + 1);
  }, []);

  // Also reads again after the + button added a todo.
  const loadKey = `${view}#${String(reloadCount)}#${String(added.todo)}`;
  const current = loaded?.key === loadKey || (loaded?.view === view && loaded.ok);
  const state: LoadState = !current ? "loading" : loaded.ok ? "ready" : "error";

  useEffect(() => {
    const controller = new AbortController();
    listTodos(view, undefined, controller.signal).then(
      (page) => {
        setItems(page.items);
        setCursor(page.nextCursor);
        setToday(page.today);
        setLoaded({ key: loadKey, view, ok: true });
      },
      () => {
        if (!controller.signal.aborted) {
          setLoaded({ key: loadKey, view, ok: false });
        }
      },
    );
    return () => {
      controller.abort();
    };
  }, [view, loadKey]);

  const markPending = (id: string, on: boolean) => {
    setPending((current) => {
      const copy = new Set(current);
      if (on) copy.add(id);
      else copy.delete(id);
      return copy;
    });
  };

  /** Shown when the server refuses a change: the change has been undone. */
  const refused = (title: string, error: unknown) => {
    toast({ tone: "danger", title, text: errorText(error) });
    if (error instanceof ApiError && (error.status === 404 || error.status === 409)) reload();
  };

  // ---- Tick and untick (US-11) ----

  const toggle = async (todo: TodoSummary) => {
    const flipped: TodoSummary = {
      ...todo,
      completed: !todo.completed,
      completedAt: todo.completed ? null : new Date().toISOString(),
    };
    // The todo stays where it is until the view reloads, so a mistaken tick can be
    // unticked in the same place.
    setItems((current) => current.map((t) => (t.todoId === todo.todoId ? flipped : t)));
    markPending(todo.todoId, true);
    try {
      const saved = await updateTodo(todo.todoId, { completed: flipped.completed });
      setItems((current) => current.map((t) => (t.todoId === todo.todoId ? saved : t)));
    } catch (error) {
      setItems((current) => current.map((t) => (t.todoId === todo.todoId ? todo : t)));
      refused(
        flipped.completed ? "The todo was not ticked off" : "The todo was not unticked",
        error,
      );
    } finally {
      markPending(todo.todoId, false);
    }
  };

  // ---- Edit and delete (US-12) ----

  const save = async (before: TodoSummary, changes: TodoChanges) => {
    const after: TodoSummary = { ...before, ...changes };
    setItems((current) =>
      sortForView(
        current.map((t) => (t.todoId === before.todoId ? after : t)),
        view,
      ),
    );
    setEditing(null);
    markPending(before.todoId, true);
    try {
      const saved = await updateTodo(before.todoId, changes);
      setItems((current) =>
        sortForView(
          current.map((t) => (t.todoId === before.todoId ? saved : t)),
          view,
        ),
      );
    } catch (error) {
      setItems((current) =>
        sortForView(
          current.map((t) => (t.todoId === before.todoId ? before : t)),
          view,
        ),
      );
      refused("Your changes were not saved", error);
    } finally {
      markPending(before.todoId, false);
    }
  };

  const remove = async (todo: TodoSummary) => {
    const index = items.findIndex((t) => t.todoId === todo.todoId);
    setItems((current) => current.filter((t) => t.todoId !== todo.todoId));
    setEditing(null);
    try {
      await deleteTodo(todo.todoId);
      toast({ tone: "info", title: "Todo deleted" });
    } catch (error) {
      setItems((current) => {
        if (current.some((t) => t.todoId === todo.todoId)) return current;
        const copy = [...current];
        copy.splice(Math.max(index, 0), 0, todo);
        return copy;
      });
      refused("The todo was not deleted", error);
    }
  };

  // ---- Load more (SR-32) ----

  const loadMore = async () => {
    if (!cursor) return;
    setLoadingMore(true);
    try {
      const page = await listTodos(view, cursor);
      setItems((current) => {
        const known = new Set(current.map((t) => t.todoId));
        return [...current, ...page.items.filter((t) => !known.has(t.todoId))];
      });
      setCursor(page.nextCursor);
    } catch (error) {
      toast({ tone: "danger", title: "Could not load more", text: errorText(error) });
    } finally {
      setLoadingMore(false);
    }
  };

  const edited = items.find((t) => t.todoId === editing);
  const rows = (todos: TodoSummary[], label: string) => (
    <ul className="todo-rows" aria-label={label}>
      {todos.map((todo) => (
        <TodoRow
          key={todo.todoId}
          todo={todo}
          today={today}
          busy={pending.has(todo.todoId)}
          onToggle={() => void toggle(todo)}
          onEdit={() => {
            setEditing(todo.todoId);
          }}
        />
      ))}
    </ul>
  );

  return (
    <div className="page">
      <header className="page-heading">
        <h1>Todos</h1>
        <nav className="views" aria-label="Todo views">
          {(Object.keys(VIEWS) as ViewName[]).map((name) => (
            <Link
              key={name}
              to={name === "open" ? "/todos" : `/todos?view=${name}`}
              className="view-link"
              aria-current={name === viewName ? "page" : undefined}
            >
              {VIEWS[name].label}
            </Link>
          ))}
        </nav>
      </header>

      {state === "loading" && (
        <p className="page-note" role="status">
          Loading your todos...
        </p>
      )}

      {state === "error" && (
        <Alert
          tone="danger"
          title="Your todos could not be loaded"
          action={<Button onClick={reload}>Try again</Button>}
        >
          Check your connection, then try again.
        </Alert>
      )}

      {state === "ready" && items.length === 0 && (
        <section className="empty-tile empty-todos">
          <h2>{viewName === "open" ? "No open todos" : "Nothing finished yet"}</h2>
          {viewName === "open" && (
            <Button
              variant="ink"
              onClick={() => {
                openAdd("todo");
              }}
            >
              Add a todo
            </Button>
          )}
        </section>
      )}

      {state === "ready" &&
        viewName === "open" &&
        groupTodos(items, today).map((group) => (
          <section key={group.name} className="todo-group">
            <h2>{group.name}</h2>
            {rows(group.todos, `${group.name} todos`)}
          </section>
        ))}
      {state === "ready" && viewName === "done" && items.length > 0 && rows(items, "Done todos")}

      {state === "ready" && cursor && (
        <Button className="load-more" onClick={() => void loadMore()} disabled={loadingMore}>
          {loadingMore ? "Loading..." : "Load more"}
        </Button>
      )}

      {edited && (
        <EditTodoPanel
          key={edited.todoId}
          todo={edited}
          today={today}
          onClose={() => {
            setEditing(null);
          }}
          onSave={(changes) => void save(edited, changes)}
          onDelete={() => void remove(edited)}
        />
      )}
    </div>
  );
}
