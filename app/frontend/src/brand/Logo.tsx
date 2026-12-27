/**
 * The Tethrix logo (docs/brand.md): a T built from three tiles, like the blocks in the app.
 *
 * Drawn as inline SVG so its colours are the block tokens in styles.css. They are the same
 * in light and dark, so the mark never needs a second version; only the word changes with
 * the text colour around it.
 */

type MarkProps = {
  /** Width and height in pixels. */
  size?: number;
};

/** The mark alone. */
export function TethrixMark({ size = 32 }: MarkProps) {
  return (
    <svg viewBox="0 0 120 120" width={size} height={size} aria-hidden="true" className="logo-mark">
      <rect className="logo-tomato" x="8" y="8" width="66" height="44" rx="11" />
      <rect className="logo-yellow" x="80" y="8" width="32" height="44" rx="11" />
      <rect className="logo-violet" x="38" y="58" width="44" height="54" rx="11" />
    </svg>
  );
}

/** The word alone, large. */
export function TethrixWord() {
  return (
    <span className="logo-word" role="img" aria-label="Tethrix">
      tethrix
    </span>
  );
}

/** Mark plus word. Screen readers hear "Tethrix" once. */
export function TethrixLogo({ size = 32 }: MarkProps) {
  return (
    <span className="logo" role="img" aria-label="Tethrix">
      <TethrixMark size={size} />
      <span className="logo-word" aria-hidden="true">
        tethrix
      </span>
    </span>
  );
}
