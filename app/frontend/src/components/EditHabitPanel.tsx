import { useState } from "react";

import type { Habit, HabitFields } from "../api/habits";
import { Alert } from "../ui/Alert";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { dayText } from "./HabitBand";
import { HabitForm } from "./HabitForm";

interface EditHabitPanelProps {
  /** As it was when the panel opened: its version tells the server if it changed since. */
  habit: Habit;
  busy: boolean;
  /** Both answer with the reason when the server refused, or null when it saved. */
  onSave: (fields: HabitFields) => Promise<string | null>;
  onArchive: () => Promise<string | null>;
  onClose: () => void;
}

/** The panel behind Edit on a habit. It stays open, with the text, until the server saved. */
export function EditHabitPanel({ habit, busy, onSave, onArchive, onClose }: EditHabitPanelProps) {
  const [question, setQuestion] = useState<"archive" | HabitFields | null>(null);
  const [refused, setRefused] = useState<string | null>(null);

  const run = async (operation: () => Promise<string | null>) => {
    setQuestion(null);
    setRefused(null);
    const reason = await operation();
    if (reason === null) onClose();
    else setRefused(reason);
  };

  const submit = (fields: HabitFields) => {
    const sameSchedule = JSON.stringify(fields.schedule) === JSON.stringify(habit.schedule);
    if (sameSchedule) void run(() => onSave(fields));
    else setQuestion(fields);
  };

  return (
    <Dialog title="Edit habit" onClose={onClose}>
      {refused && (
        <Alert tone="danger" title="The habit was not saved">
          {refused}
        </Alert>
      )}
      {/* An answer belongs to what was on screen: any change takes the question away. */}
      <div
        onInput={() => {
          setQuestion(null);
        }}
      >
        <HabitForm
          nameLabel="Habit name"
          initial={habit}
          submitLabel="Save"
          busy={busy}
          onSubmit={submit}
          actions={
            !habit.archived && (
              <Button
                disabled={busy}
                onClick={() => {
                  setQuestion("archive");
                }}
              >
                Archive
              </Button>
            )
          }
        />
      </div>
      {question && (
        <div
          key={question === "archive" ? "archive" : "schedule"}
          className="confirm"
          role="group"
          aria-label={question === "archive" ? "Confirm archive" : "Confirm schedule change"}
        >
          <p>{question === "archive" ? "Archive this habit?" : "Change the schedule?"}</p>
          <p className="confirm-detail">
            {question === "archive"
              ? "It moves to Archived and check-ins are locked. Missed scheduled days still count; archiving does not pause streaks."
              : "This recalculates all historical streaks. Check-ins on days that are no longer scheduled are kept."}
          </p>
          <div className="form-actions">
            <Button
              autoFocus
              onClick={() => {
                setQuestion(null);
              }}
            >
              No
            </Button>
            <Button
              variant="ink"
              onClick={() =>
                void run(() => (question === "archive" ? onArchive() : onSave(question)))
              }
            >
              {question === "archive" ? "Yes, archive" : "Yes, change it"}
            </Button>
          </div>
        </div>
      )}
      <details className="history-text">
        <summary>Last 30 days in words</summary>
        <ul>
          {habit.history.map((cell) => (
            <li key={cell.date}>
              <time dateTime={cell.date}>{cell.date}</time>: {dayText(cell)}
            </li>
          ))}
        </ul>
      </details>
    </Dialog>
  );
}
