import { useRef, useState, type ReactNode, type SyntheticEvent } from "react";

import type { Priority } from "../api/todos";
import { addDays } from "../dates";
import { Button } from "../ui/Button";
import { Choices } from "../ui/Choices";
import { Field } from "../ui/Field";

export interface TodoFields {
  title: string;
  dueDate: string | null;
  priority: Priority | null;
}

type Due = "today" | "tomorrow" | "pick" | "none";

const DUE = [
  { value: "today", label: "Today" },
  { value: "tomorrow", label: "Tomorrow" },
  { value: "pick", label: "Pick", name: "Pick a date" },
  { value: "none", label: "None", name: "No date" },
] as const;

const PRIORITY = [
  { value: "high", label: "High" },
  { value: "medium", label: "Medium" },
  { value: "low", label: "Low" },
  { value: "none", label: "None", name: "No priority" },
] as const;

/** Which choice a date belongs to when an existing todo is opened. */
function dueChoice(dueDate: string | null, today: string): Due {
  if (dueDate === null) return "none";
  if (dueDate === today) return "today";
  return dueDate === addDays(today, 1) ? "tomorrow" : "pick";
}

const NEW_TODO: Omit<TodoFields, "dueDate"> = { title: "", priority: "medium" };

interface TodoFormProps {
  today: string;
  titleLabel: string;
  /** The due date a new todo starts with. Without it: today. */
  startDate?: string;
  /** The todo being edited. Without it the form starts as a new todo. */
  initial?: TodoFields;
  /** More fields, under the title. */
  children?: ReactNode;
  /** More buttons, beside the submit button. */
  actions?: ReactNode;
  submitLabel: string;
  busy: boolean;
  onSubmit: (fields: TodoFields) => void;
}

/** The fields of a todo, in the add and edit panels. */
export function TodoForm({
  today,
  titleLabel,
  startDate = today,
  initial,
  children,
  actions,
  submitLabel,
  busy,
  onSubmit,
}: TodoFormProps) {
  const start = initial ?? { ...NEW_TODO, dueDate: startDate };
  const [title, setTitle] = useState(start.title);
  const [due, setDue] = useState<Due>(() => dueChoice(start.dueDate, today));
  const [picked, setPicked] = useState(due === "pick" ? (start.dueDate ?? "") : "");
  const [priority, setPriority] = useState<Priority | "none">(start.priority ?? "none");
  const [error, setError] = useState<{ field: "title" | "date"; text: string } | null>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const dateRef = useRef<HTMLInputElement>(null);

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) {
      setError({ field: "title", text: "Write a title first." });
      titleRef.current?.focus();
      return;
    }
    // A half-typed date reads as "" too, so it is never dropped without a word.
    if (due === "pick" && !dateRef.current?.validity.valid) {
      setError({ field: "date", text: "Pick a date from 2000 to 2100." });
      dateRef.current?.focus();
      return;
    }
    setError(null);
    const dates = { today, tomorrow: addDays(today, 1), pick: picked, none: null };
    onSubmit({
      title: trimmed,
      dueDate: dates[due],
      priority: priority === "none" ? null : priority,
    });
  };

  return (
    <form className="form" onSubmit={submit} noValidate>
      <Field label={titleLabel}>
        {(id) => (
          <input
            id={id}
            ref={titleRef}
            className="input"
            data-autofocus
            value={title}
            maxLength={200}
            autoComplete="off"
            aria-invalid={error?.field === "title" ? true : undefined}
            onChange={(e) => {
              setTitle(e.target.value);
            }}
          />
        )}
      </Field>
      {children}
      <Choices legend="Due" options={DUE} selected={[due]} onPick={setDue} />
      {due === "pick" && (
        <Field label="Date">
          {(id) => (
            <input
              id={id}
              ref={dateRef}
              className="input"
              type="date"
              required
              min="2000-01-01"
              max="2100-12-31"
              value={picked}
              aria-invalid={error?.field === "date" ? true : undefined}
              onChange={(e) => {
                setPicked(e.target.value);
              }}
            />
          )}
        </Field>
      )}
      <Choices legend="Priority" options={PRIORITY} selected={[priority]} onPick={setPriority} />
      {error && (
        <p className="field-error" role="alert">
          {error.text}
        </p>
      )}
      <div className="form-actions">
        {actions}
        <Button type="submit" variant="primary" disabled={busy}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
