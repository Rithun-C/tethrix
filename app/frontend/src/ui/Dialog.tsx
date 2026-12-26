import { useId, useLayoutEffect, useRef, type ReactNode } from "react";

import { Button } from "./Button";

// A panel over the page: it slides up from the bottom on a phone and sits in the middle
// on a computer. The browser's own <dialog> keeps the keyboard focus inside, closes with
// Escape and gives the focus back afterwards, so no library is needed.

interface DialogProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
}

export function Dialog({ title, onClose, children }: DialogProps) {
  const titleId = useId();
  const ref = useRef<HTMLDialogElement>(null);
  // Something was typed or chosen: a tap beside the panel must not throw it away.
  const touched = useRef(false);

  // A layout effect, because its cleanup runs before React takes the panel off the page:
  // only a dialog that is still there gives the focus back to the button that opened it.
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    dialog.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    return () => {
      dialog.close();
    };
  }, []);

  return (
    <dialog
      ref={ref}
      className="dialog"
      aria-labelledby={titleId}
      onCancel={(event) => {
        // React removes the panel; the browser must not close it on its own first.
        event.preventDefault();
        onClose();
      }}
      onInput={() => {
        touched.current = true;
      }}
      onClick={(event) => {
        // The dark area around the panel belongs to the dialog element itself.
        if (event.target === ref.current && !touched.current) onClose();
      }}
    >
      <div className="dialog-panel">
        <div className="dialog-heading">
          <h2 id={titleId}>{title}</h2>
          <Button variant="quiet" onClick={onClose}>
            Close
          </Button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
