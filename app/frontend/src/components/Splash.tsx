import type { ReactNode } from "react";

import { TethrixMark, TethrixWord } from "../brand/Logo";

/** What someone sees before they are signed in: the logo, one message and four blocks. */
export function Splash({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <main className="splash">
      <div className="splash-message">
        <TethrixMark size={72} />
        <div>
          {title ? <h1>{title}</h1> : <TethrixWord />}
          {children}
        </div>
      </div>
      <div className="block-high" />
      <div className="block-habit-0" />
      <div className="block-habit-1" />
      <div className="block-medium" />
    </main>
  );
}
