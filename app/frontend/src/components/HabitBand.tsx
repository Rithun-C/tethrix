import type { Habit, HabitDay, HistoryState, Schedule } from "../api/habits";
import { shortDay, weekdayName } from "../dates";
import { Button } from "../ui/Button";
import { canTap } from "./habitDays";
import { WEEKDAYS } from "./HabitForm";
import { HABIT_COLOURS } from "./tiles";

// One habit on the Habits page: name, streak and the last seven days. A tap on a day checks
// it in; a tap on the name opens the edit panel.

const SHOWN_DAYS = 7;

const STATES: Record<HistoryState, string> = {
  beforeCreation: "Before creation",
  checked: "Checked",
  notScheduled: "Not scheduled",
  pending: "Pending today",
  missed: "Missed",
  upcoming: "Planned",
};

/** "Missed", or "Checked (off schedule)" for a check-in on a day that was not planned. */
export function dayText(cell: HabitDay): string {
  const extra = cell.state === "checked" && !cell.scheduled ? " (off schedule)" : "";
  return `${STATES[cell.state]}${extra}`;
}

function scheduleText(schedule: Schedule): string {
  if (schedule === "daily") return "Every day";
  return schedule.map((d) => WEEKDAYS[d - 1]?.slice(0, 3)).join(", ");
}

interface HabitBandProps {
  habit: Habit;
  today: string;
  /** The first day that can still be checked in. */
  checkInFrom: string;
  /** Its place in the list; the colours take turns. */
  index: number;
  /** Editing and restoring wait; checking in does not. */
  busy: boolean;
  onTick: (day: HabitDay) => void;
  onRestore: () => void;
  onEdit: () => void;
}

export function HabitBand({
  habit,
  today,
  checkInFrom,
  index,
  busy,
  onTick,
  onRestore,
  onEdit,
}: HabitBandProps) {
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
        {/* Lies over the whole heading, so all of it can be tapped. */}
        <button
          type="button"
          className="band-edit"
          disabled={busy}
          aria-label={`Edit ${habit.name}`}
          onClick={onEdit}
        />
      </div>
      <ol className="week" aria-label={`Last ${String(SHOWN_DAYS)} days`}>
        {habit.history.slice(-SHOWN_DAYS).map((day) => {
          const square = (
            <>
              <span className="week-name" aria-hidden="true">
                {weekdayName(day.date, today)}
              </span>
              <span className={`week-box day-${day.state}`} aria-hidden="true">
                {day.state === "checked" && (
                  <svg viewBox="0 0 24 24" width="24" height="24" className="line-icon">
                    <path d="M5 13l5 5 9-11" />
                  </svg>
                )}
              </span>
            </>
          );
          return (
            <li key={day.date}>
              {!habit.archived && canTap(day, checkInFrom, today) ? (
                <button
                  type="button"
                  className="week-day"
                  aria-pressed={day.state === "checked"}
                  aria-label={`${habit.name}, ${day.date === today ? "today" : shortDay(day.date)}`}
                  onClick={() => {
                    onTick(day);
                  }}
                >
                  {square}
                </button>
              ) : (
                <span className="week-day">
                  {square}
                  <span className="visually-hidden">
                    {shortDay(day.date)}: {dayText(day)}
                  </span>
                </span>
              )}
            </li>
          );
        })}
      </ol>
      {habit.archived && (
        <Button disabled={busy} aria-label={`Restore ${habit.name}`} onClick={onRestore}>
          Restore
        </Button>
      )}
    </article>
  );
}
