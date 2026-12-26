import { useEffect, useState } from "react";

import { getTodo, type Todo, type TodoChanges, type TodoSummary } from "../api/todos";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { Field } from "../ui/Field";
import { TodoForm, type TodoFields } from "./TodoForm";

interface EditTodoPanelProps {
  todo: TodoSummary;
  today: string;
  onClose: () => void;
  onSave: (changes: TodoChanges) => void;
  onDelete: () => void;
}

/** The panel behind a row on the Todos page (US-12). It sends only what changed. */
export function EditTodoPanel({ todo, today, onClose, onSave, onDelete }: EditTodoPanelProps) {
  const [detail, setDetail] = useState<Todo | null>(null);
  const [failed, setFailed] = useState(false);
  const [notes, setNotes] = useState("");
  const [confirming, setConfirming] = useState(false);

  // The list has no notes (I-08), so the panel fetches the one todo (B5 decision 1).
  useEffect(() => {
    const controller = new AbortController();
    getTodo(todo.todoId, controller.signal).then(
      (full) => {
        if (controller.signal.aborted) return;
        setDetail(full);
        setNotes(full.notes ?? "");
      },
      () => {
        if (!controller.signal.aborted) setFailed(true);
      },
    );
    return () => {
      controller.abort();
    };
  }, [todo.todoId]);

  const submit = ({ title, dueDate, priority }: TodoFields) => {
    const changes: TodoChanges = {};
    if (title !== todo.title) changes.title = title;
    if (dueDate !== todo.dueDate) changes.dueDate = dueDate;
    if (priority !== todo.priority) changes.priority = priority;
    if (detail && notes !== (detail.notes ?? "")) changes.notes = notes || null;
    if (Object.keys(changes).length === 0) onClose();
    else onSave(changes);
  };

  return (
    <Dialog title="Edit todo" onClose={onClose}>
      <TodoForm
        today={today}
        titleLabel="Title"
        initial={todo}
        submitLabel="Save"
        busy={false}
        onSubmit={submit}
        actions={
          !confirming && (
            <Button
              className="btn-danger-text"
              onClick={() => {
                setConfirming(true);
              }}
            >
              Delete
            </Button>
          )
        }
      >
        <Field label="Notes" optional>
          {(id) => (
            <textarea
              id={id}
              className="input textarea"
              value={notes}
              maxLength={2000}
              rows={3}
              disabled={!detail}
              placeholder={
                detail ? undefined : failed ? "Notes could not be loaded." : "Loading..."
              }
              onChange={(e) => {
                setNotes(e.target.value);
              }}
            />
          )}
        </Field>
      </TodoForm>
      {confirming && (
        <div className="confirm" role="group" aria-label="Confirm delete">
          <p>Delete this todo for good?</p>
          <div className="form-actions">
            {/* The safe answer takes the focus, now that the Delete button is gone. */}
            <Button
              autoFocus
              onClick={() => {
                setConfirming(false);
              }}
            >
              No
            </Button>
            <Button variant="danger" onClick={onDelete}>
              Yes, delete
            </Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}
