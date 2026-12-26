import type { Priority, TodoSummary } from "../api/todos";
import { Badge } from "../ui/Badge";
import { Checkbox } from "../ui/Checkbox";

// One todo in a list, on the Todos page and on the dashboard.

const PRIORITY_LABEL: Record<Priority, string> = { high: "High", medium: "Medium", low: "Low" };

const dateFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});

/** "2026-11-20" -> "20 Nov". The date has no time zone, so it is read and shown as UTC. */
function shortDate(isoDate: string): string {
  return dateFormat.format(new Date(`${isoDate}T00:00:00Z`));
}

interface TodoRowProps {
  todo: TodoSummary;
  today: string;
  busy: boolean;
  onToggle: () => void;
  /** Without it the title is plain text. */
  onEdit?: () => void;
}

export function TodoRow({ todo, today, busy, onToggle, onEdit }: TodoRowProps) {
  const overdue = !todo.completed && todo.dueDate !== null && todo.dueDate < today;
  return (
    <li className={`todo-item${todo.completed ? " todo-item-done" : ""}`}>
      <Checkbox
        checked={todo.completed}
        onChange={onToggle}
        disabled={busy}
        aria-label={`Done: ${todo.title}`}
      />
      {onEdit ? (
        <button type="button" className="todo-title" onClick={onEdit} disabled={busy}>
          {todo.title}
        </button>
      ) : (
        <span className="todo-title todo-title-text">{todo.title}</span>
      )}
      <span className="todo-meta">
        {overdue && <Badge tone="danger">Overdue</Badge>}
        {todo.priority && (
          <Badge tone={todo.priority === "high" ? "default" : "outline"}>
            {PRIORITY_LABEL[todo.priority]}
          </Badge>
        )}
        {todo.dueDate && (
          <time className="todo-date" dateTime={todo.dueDate}>
            {shortDate(todo.dueDate)}
          </time>
        )}
      </span>
    </li>
  );
}
