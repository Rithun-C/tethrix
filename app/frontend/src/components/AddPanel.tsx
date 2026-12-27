import { useState } from "react";

import { ApiError } from "../api/client";
import { createHabit } from "../api/habits";
import { createTodo } from "../api/todos";
import { dueText } from "../dates";
import { Alert } from "../ui/Alert";
import { Choices } from "../ui/Choices";
import { Dialog } from "../ui/Dialog";
import { useToast } from "../ui/Toast";
import { HabitForm } from "./HabitForm";
import { userToday, type AddKind } from "./shell";
import { TodoForm } from "./TodoForm";

const KINDS = [
  { value: "todo", label: "Todo" },
  { value: "habit", label: "Habit" },
] as const;

interface AddPanelProps {
  kind: AddKind;
  timeZone: string | null;
  /** The day a new todo is for; null: today. */
  day: string | null;
  onClose: () => void;
  onAdded: (kind: AddKind) => void;
}

/**
 * The panel behind the + button. It stays open until the server has saved, so after a
 * refusal the text is still there to try again.
 */
export function AddPanel({ kind: first, timeZone, day, onClose, onAdded }: AddPanelProps) {
  const toast = useToast();
  const [kind, setKind] = useState<AddKind>(first);
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  // Fixed when the panel opens: "Today" must not change its meaning at midnight.
  const [today] = useState(() => userToday(timeZone));

  const save = async (operation: () => Promise<unknown>, title: string, text: string) => {
    setBusy(true);
    setRefused(null);
    try {
      await operation();
    } catch (error) {
      setRefused(error instanceof ApiError ? error.message : "Something went wrong.");
      setBusy(false);
      return;
    }
    toast({ tone: "info", title, text });
    onAdded(kind);
    onClose();
  };

  return (
    <Dialog title="Add" onClose={onClose}>
      <Choices
        legend="Kind"
        hideLegend
        options={KINDS}
        selected={[kind]}
        onPick={(next) => {
          setKind(next);
          setRefused(null);
        }}
      />
      {refused && (
        <Alert tone="danger" title={`The ${kind} was not added`}>
          {refused}
        </Alert>
      )}
      {kind === "todo" ? (
        <TodoForm
          today={today}
          startDate={day ?? today}
          titleLabel="What needs doing?"
          submitLabel="Add todo"
          busy={busy}
          onSubmit={({ title, dueDate, priority }) =>
            void save(
              () =>
                createTodo({
                  title,
                  ...(dueDate ? { dueDate } : {}),
                  ...(priority ? { priority } : {}),
                }),
              "Todo added",
              dueDate ? `Due: ${dueText(dueDate, today)}` : "It has no date, so find it in Todos.",
            )
          }
        />
      ) : (
        <HabitForm
          nameLabel="What will you repeat?"
          submitLabel="Add habit"
          busy={busy}
          onSubmit={(fields) => void save(() => createHabit(fields), "Habit added", "")}
        />
      )}
    </Dialog>
  );
}
