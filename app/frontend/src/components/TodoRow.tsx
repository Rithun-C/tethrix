import type { TodoSummary } from "../api/todos";
import { dueText } from "../dates";
import { PRIORITY_WORDS } from "./tiles";

// One todo on the Todos page: the box finishes it, the rest of the row opens it.

interface TodoRowProps {
  todo: TodoSummary;
  today: string;
  busy: boolean;
  onToggle: () => void;
  onEdit: () => void;
}

export function TodoRow({ todo, today, busy, onToggle, onEdit }: TodoRowProps) {
  const colour = todo.completed ? "done" : (todo.priority ?? "none");
  return (
    <li className={`todo-row block-${colour}${colour === "high" ? " todo-row-high" : ""}`}>
      <span className="todo-tick">
        <input
          type="checkbox"
          checked={todo.completed}
          onChange={onToggle}
          disabled={busy}
          aria-label={`Done: ${todo.title}`}
        />
        <span className="tile-box" aria-hidden="true" />
      </span>
      <button type="button" className="todo-open" onClick={onEdit} disabled={busy}>
        <span className="visually-hidden">Edit</span>{" "}
        <span className="todo-title">{todo.title}</span>{" "}
        <span className="todo-due">{todo.completed ? "Done" : dueText(todo.dueDate, today)}</span>{" "}
        {todo.priority && <span className="visually-hidden">{PRIORITY_WORDS[todo.priority]}</span>}
      </button>
    </li>
  );
}
