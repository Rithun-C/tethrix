import type { ButtonHTMLAttributes } from "react";

// The button (docs/bolts/redesign-blocks.md): one primary per view, labels as verbs. "quiet"
// is the grey one used in the menu and beside headings.

export type ButtonVariant =
  "primary" | "secondary" | "outline" | "ghost" | "quiet" | "ink" | "danger";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: "sm" | "md";
}

export function Button({
  variant = "outline",
  size = "md",
  type = "button",
  className,
  ...rest
}: ButtonProps) {
  const classes = ["btn", `btn-${variant}`, size === "sm" ? "btn-sm" : "", className ?? ""]
    .filter(Boolean)
    .join(" ");
  return <button type={type} className={classes} {...rest} />;
}
