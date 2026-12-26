import type { Habit, HistoryState, Schedule } from "../api/habits";
import { Button } from "../ui/Button";
import { WEEKDAYS } from "./HabitForm";
import { HABIT_COLOURS } from "./tiles";

// One habit on the Habits page: name, streak, the last 30 days and the buttons.

const STATES: Record<HistoryState, string> = {
  beforeCreation: "Before creation",
  checked: "Checked",
  notScheduled: "Not scheduled",
  pending: "Pending today",
  missed: "Missed",
};

/** "Missed", or "Checked (off schedule)" for a check-in on a day that was not planned. */
export function dayText(cell: Habit["history"][number]): string {
  const extra = cell.state === "checked" && !cell.scheduled ? " (off schedule)" : "";
  return `${STATES[cell.state]}${extra}`;
}

function scheduleText(schedule: Schedule): string {
  if (schedule === "daily") return "Every day";
  return schedule.map((d) => WEEKDAYS[d - 1]?.slice(0, 3)).join(", ");
}

interface HabitBandProps {
  habit: Habit;
  /** Its place in the list; the colours take turns. */
  index: number;
  busy: boolean;
  onCheck: () => void;
  onRestore: () => void;
  onEdit: () => void;
}

export function HabitBand({ habit, index, busy, onCheck, onRestore, onEdit }: HabitBandProps) {
  const colour = habit.archived ? "done" : `habit-${String(index % HABIT_COLOURS)}`;
  return (
    <article className={`band block-${colour}`} aria-label={habit.name} aria-busy={busy}>
      <div className="band-heading">
        <div>
          <h2>{habit.name}</h2>
          <p>
            {scheduleText(habit.schedule)}, best {habit.longestStreak}
          </p>
        </div>
        <p className="band-streak">
          <span className="visually-hidden">Current streak: </span>
          {habit.currentStreak}
        </p>
      </div>
      <ol className="history" aria-label="Last 30 days">
        {habit.history.map((cell) => {
          const label = `${cell.date}: ${dayText(cell)}`;
          return (
            <li key={cell.date} className={`day-${cell.state}`} aria-label={label} title={label} />
          );
        })}
      </ol>
      <div className="band-actions">
        {habit.archived ? (
          <Button disabled={busy} aria-label={`Restore ${habit.name}`} onClick={onRestore}>
            Restore
          </Button>
        ) : (
          <Button
            className={habit.checkedToday ? "" : "band-check"}
            disabled={busy || (!habit.dueToday && !habit.checkedToday)}
            aria-label={`${checkText(habit)}: ${habit.name}`}
            onClick={onCheck}
          >
            {checkText(habit)}
          </Button>
        )}
        <Button
          className="band-edit"
          disabled={busy}
          aria-label={`Edit ${habit.name}`}
          onClick={onEdit}
        >
          Edit
        </Button>
      </div>
    </article>
  );
}

function checkText(habit: Habit): string {
  if (habit.checkedToday) return "Undo";
  return habit.dueToday ? "Check in" : "Not scheduled today";
}
