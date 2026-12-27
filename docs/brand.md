# Brand: Tethrix

- Decided: name 2026-11-21, Blocks look 2026-12-26, this logo 2026-12-27, all by the owner
- Source: the owner's design canvas, page "Logo":
  https://claude.ai/artifact/FkSXo2UqdidJh8YSfzyiPx
- The name comes from Tethys, a moon of Saturn. Tethrix is a Satrix project.
- In the code: `app/frontend/src/brand/` (logo component and icons) and the design tokens
  at the top of `app/frontend/src/styles.css`

## Logo

The mark is "Tile T": a T built from three tiles, in tomato, yellow and violet. Why: it
says the first letter of the name and looks like the Today page. The word "tethrix" is
Sansation Bold in one colour, because the mark already carries the colour.

| File | Use |
|---|---|
| [brand/tethrix-mark.svg](brand/tethrix-mark.svg) | The mark, on light and dark backgrounds |
| [brand/tethrix-favicon.svg](brand/tethrix-favicon.svg) | Browser tab icon. Two tiles instead of three, so it stays a clear T at 16 px |
| [brand/tethrix-app-icon.svg](brand/tethrix-app-icon.svg) | Home screen icon on a phone, on ink. The app serves it as a 180 px PNG, because iPhones do not accept SVG here |

In the app, the logo is drawn by `TethrixLogo`, `TethrixMark` and `TethrixWord` as inline
SVG with the colour tokens. Screen readers hear "Tethrix" once; the drawing itself is
hidden from them.

It replaced the first logo (the moon Tethys on an orbit arc, 2026-11-21 to 2026-12-27),
which had thin lines and did not match the blocks. The old files are in the git history.

## Colours

Since 2026-12-26 the app has the Blocks look (`docs/bolts/redesign-blocks.md`): flat
coloured blocks, where the colour says what kind of thing it is.

The same in light and dark:

| Token | Value | Use | Text on it | Contrast |
|---|---|---|---|---|
| `--tomato` | `#FF6B4A` | High priority, the main action, and the logo | Ink | 6.5:1 |
| `--yellow` | `#FFC93C` | Medium priority, and the logo | Ink | 11.9:1 |
| `--yellow-pale` | `#FFE3A3` | Low priority | Ink | 14.6:1 |
| `--yellow-faint` | `#FFF3D6` | No priority | Ink | 16.6:1 |
| `--violet` | `#7C3AED` | Habits, and the logo | White | 5.7:1 |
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

Contrast is the difference in brightness between text and what is behind it. WCAG 2.2 asks
for at least 4.5:1. Colour is never the only sign: priority and lateness are also written
in words.

## Type

Alegreya, for all text (owner's choice, 2026-12-27; it replaced Sansation). Weights 400
(Regular) and 700 (Bold), Latin only. It has serifs, the small feet on the letters. Its
letters are small for their size, so every text size is about 2 to 3 px larger than it was
with Sansation. Numbers use its full-height version (`lining-nums`).

The word "tethrix" in the logo stays in Sansation Bold, because it is part of the logo.

Both fonts have the SIL Open Font Licence.

They are Google Fonts, served from our own `/assets` through the pinned npm packages
`@fontsource/alegreya` 5.3.1 and `@fontsource/sansation` 5.3.0, not from Google's
servers. These are the same font files Google serves. Linking Google Fonts directly
would mean two things: the Content Security Policy would have to allow
`fonts.googleapis.com` and `fonts.gstatic.com`, and every visitor's browser would tell
Google each time the app opens. Self-hosting avoids both.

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
