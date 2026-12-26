import { useRef, useState, type SyntheticEvent } from "react";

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

interface TodoFormProps {
  today: string;
  submitLabel: string;
  busy: boolean;
  onSubmit: (fields: TodoFields) => void;
}

/** The fields of a todo, in the add panel. */
export function TodoForm({ today, submitLabel, busy, onSubmit }: TodoFormProps) {
  const [title, setTitle] = useState("");
  const [due, setDue] = useState<Due>("today");
  const [picked, setPicked] = useState("");
  const [priority, setPriority] = useState<Priority | "none">("medium");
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
      <Field label="What needs doing?">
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
      <Button type="submit" variant="primary" disabled={busy}>
        {submitLabel}
      </Button>
    </form>
  );
}
