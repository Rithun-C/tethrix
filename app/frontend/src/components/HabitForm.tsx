import { useState, type ReactNode, type SyntheticEvent } from "react";

import type { HabitFields } from "../api/habits";
import { Button } from "../ui/Button";
import { Choices } from "../ui/Choices";
import { Field } from "../ui/Field";

export const WEEKDAYS = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
] as const;

const DAYS = WEEKDAYS.map((name, i) => ({ value: i + 1, label: name.slice(0, 3), name }));
const HOW_OFTEN = [
  { value: "daily", label: "Every day" },
  { value: "some", label: "Some days" },
] as const;

interface HabitFormProps {
  nameLabel: string;
  /** The habit being edited. Without it the form starts as a new daily habit. */
  initial?: HabitFields;
  /** More buttons, beside the submit button. */
  actions?: ReactNode;
  submitLabel: string;
  busy: boolean;
  onSubmit: (fields: HabitFields) => void;
}

/** The fields of a habit, in the add and edit panels. */
export function HabitForm({
  nameLabel,
  initial,
  actions,
  submitLabel,
  busy,
  onSubmit,
}: HabitFormProps) {
  const schedule = initial?.schedule ?? "daily";
  const [name, setName] = useState(initial?.name ?? "");
  const [often, setOften] = useState<"daily" | "some">(schedule === "daily" ? "daily" : "some");
  const [days, setDays] = useState<number[]>(schedule === "daily" ? [] : schedule);
  const [error, setError] = useState<string | null>(null);

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    const characters = Array.from(name.trim());
    if (
      characters.length === 0 ||
      characters.length > 100 ||
      characters.some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)
    ) {
      setError("Use a name of 1 to 100 characters on one line.");
      return;
    }
    if (often === "some" && days.length === 0) {
      setError("Choose at least one weekday.");
      return;
    }
    setError(null);
    onSubmit({
      name: name.trim(),
      schedule: often === "daily" || days.length === 7 ? "daily" : days,
    });
  };

  return (
    <form className="form" onSubmit={submit} noValidate>
      <Field label={nameLabel}>
        {(id) => (
          <input
            id={id}
            className="input"
            data-autofocus
            value={name}
            maxLength={200}
            autoComplete="off"
            onChange={(e) => {
              setName(e.target.value);
            }}
          />
        )}
      </Field>
      <Choices legend="How often" options={HOW_OFTEN} selected={[often]} onPick={setOften} />
      {often === "some" && (
        <Choices
          legend="Which days"
          multiple
          options={DAYS}
          selected={days}
          onPick={(day) => {
            setDays((old) =>
              old.includes(day)
                ? old.filter((d) => d !== day)
                : [...old, day].sort((a, b) => a - b),
            );
          }}
        />
      )}
      {error && (
        <p className="field-error" role="alert">
          {error}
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
