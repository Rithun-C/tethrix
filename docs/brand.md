# Brand: Tethrix

- Decided: 2026-11-21 by the owner
- Source: the owner's logo canvas "Satrix & Tethrix Logos" (a private design artifact).
  Tethrix is a Satrix project, named after Tethys, a moon of Saturn.
- In the code: `app/frontend/src/brand/` (logo component, favicon) and the design tokens
  at the top of `app/frontend/src/styles.css`

## Logo

The mark is the moon Tethys with its large crater and canyon, on an orbit arc. The
wordmark is "teth" in ink and "rix" in violet, set in Sansation Bold (the canvas used
Sora SemiBold; the owner changed the font on 2026-11-22).

| File | Use |
|---|---|
| [brand/tethrix-mark.svg](brand/tethrix-mark.svg) | The mark on light backgrounds |
| [brand/tethrix-mark-dark.svg](brand/tethrix-mark-dark.svg) | The mark on dark backgrounds: orbit line off-white, canyon cut out in the background colour |
| [brand/tethrix-favicon.svg](brand/tethrix-favicon.svg) | Browser tab icon, simplified for 16 and 32 px, on an ink square |

In the app, the logo is drawn by `TethrixLogo` and `TethrixMark` as inline SVG. Its
colours come from the tokens, so it reverses in dark mode by itself. Screen readers hear
"Tethrix" once; the drawing itself is hidden from them.

## Colours

Since 2026-12-26 the app has the Blocks look (`docs/bolts/redesign-blocks.md`): flat
coloured blocks, where the colour says what kind of thing it is.

The same in light and dark:

| Token | Value | Use | Text on it | Contrast |
|---|---|---|---|---|
| `--tomato` | `#FF6B4A` | High priority, and the main action | Ink | 6.5:1 |
| `--yellow` | `#FFC93C` | Medium priority | Ink | 11.9:1 |
| `--yellow-pale` | `#FFE3A3` | Low priority | Ink | 14.6:1 |
| `--yellow-faint` | `#FFF3D6` | No priority | Ink | 16.6:1 |
| `--violet` | `#7C3AED` | Habits, and "rix" in the logo on light | White | 5.7:1 |
| `--lilac` | `#CDB5FF` | Habits | Ink | 10.1:1 |
| `--block-ink` | `#17131F` | Text on the blocks | | |

Different in light and dark:

| Token | Light | Dark | Use |
|---|---|---|---|
| `--bg` | `#FFFFFF` | `#17131F` | Page |
| `--text` | `#17131F` | `#FFFFFF` | Text, the current menu item, the third habit colour |
| `--text-muted` | `#5B5762` | `#BDB5CB` | Secondary text |
| `--quiet` | `#EAE6EF` | `#2D2838` | Menu items and finished blocks |
| `--quiet-text` | `#5B5762` | `#BDB5CB` | Text on finished blocks (5.7:1 light, 7.2:1 dark) |
| `--panel` | `#FFFFFF` | `#241F2E` | Add, edit and account panels |
| `--ring` | `#7C3AED` | `#CDB5FF` | Focus ring |
| `--danger-text` | `#B91C1C` | `#FF9A84` | Delete, error words |

`--violet-deep` (`#592AAB`) and `--lavender` (`#AA7FF3`) are only used in the logo.

Contrast is the difference in brightness between text and what is behind it. WCAG 2.2 asks
for at least 4.5:1. Colour is never the only sign: priority and lateness are also written
in words.

## Type

Sansation, for all text and the wordmark (owner's choice, 2026-11-22; it replaced Sora
from the canvas). Weights 400 (Regular) and 700 (Bold), Latin only. Licence: SIL Open
Font Licence.

It is a Google Font, served from our own `/assets` through the pinned npm package
`@fontsource/sansation` 5.3.0, not from Google's servers. These are the same font files
Google serves. Linking Google Fonts directly would mean two things: the Content Security
Policy would have to allow `fonts.googleapis.com` and `fonts.gstatic.com`, and every
visitor's browser would tell Google each time the app opens. Self-hosting avoids both.

## What is not renamed

The app is called Tethrix everywhere a person sees it. The Terraform project name stays
`productivity-app` (resource names such as `productivity-app-api`): renaming would make
Terraform replace the table, the user pool and the ECR repository, losing data and user
accounts, for no gain.

## Components

The React components are in `app/frontend/src/ui/` and `app/frontend/src/components/`.
Shapes, spacing and sizes are tokens in `styles.css`: 14 px corners on blocks, 10 px on
controls, 6 px between blocks, and every control at least 44 px high. The first version
(B5) followed the owner's library Satrix UI; the Blocks look replaced it on 2026-12-26.
