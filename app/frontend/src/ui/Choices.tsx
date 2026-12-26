import { useId } from "react";

// A row of choices drawn as buttons. Underneath they are real radio buttons (pick one)
// or checkboxes (pick several), so the keyboard and screen readers work as usual.

interface Option<T> {
  value: T;
  label: string;
  /** The full words, where the label is short. */
  name?: string;
}

interface ChoicesProps<T> {
  legend: string;
  /** For screen readers only, where the choices explain themselves. */
  hideLegend?: boolean;
  options: readonly Option<T>[];
  selected: readonly T[];
  onPick: (value: T) => void;
  multiple?: boolean;
}

export function Choices<T extends string | number>({
  legend,
  hideLegend = false,
  options,
  selected,
  onPick,
  multiple = false,
}: ChoicesProps<T>) {
  const group = useId();
  return (
    <fieldset className="choices">
      <legend className={hideLegend ? "visually-hidden" : undefined}>{legend}</legend>
      <div className="choices-row">
        {options.map((option) => (
          <label key={option.value} className="choice">
            <input
              type={multiple ? "checkbox" : "radio"}
              name={group}
              aria-label={option.name ?? option.label}
              checked={selected.includes(option.value)}
              onChange={() => {
                onPick(option.value);
              }}
            />
            <span aria-hidden="true">{option.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
