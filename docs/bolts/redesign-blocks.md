# Design: the Blocks redesign

- Status: approved by the owner on 2026-12-26 with all four decisions. Built the same
  day (section 9). The Today page is deployed; Todos and Habits follow with the last pull
  request.
- Asked for: a unique look for the whole app, best on a phone, with the best UX. The owner
  chose the direction "Blocks" from three (Orbit, Blocks, Punch card).
- Screens: private design canvas, page "Blocks design":
  https://claude.ai/artifact/FkSXo2UqdidJh8YSfzyiPx
- Scope: frontend only. No change to the API, the database, Terraform or cost, and no new
  package.

## 1. The idea

The day fills the screen. Each todo and habit due today is a coloured tile, and a more
important one is bigger. Finishing a tile makes it small and grey, so the others grow.

Why: a list makes every item look equal. Here the size answers "what should I do first?"
before you read a word, and the whole tile is the button.

## 2. What it fixes on a phone

Measured on the current app at 375 x 812:

| Problem now | In Blocks |
|---|---|
| Logo, menu and sign-out take the top quarter of every screen | One title line. The menu is at the bottom, near the thumb |
| The add form sits above the todos and habits and pushes them down | A + button opens a panel from the bottom |
| Small tick boxes and links | Every control is at least 44 px high |

## 3. Screens

| Screen | What it does |
|---|---|
| Today (was Dashboard) | Tiles for overdue and due todos and for habits scheduled today. Tap a tile to finish it, tap again to undo |
| Todos | Two views: Open (grouped Late, Today, Next 7 days, Later, No date) and Done. The box on the left finishes a todo; the rest of the row opens it for editing |
| Habits | One band for each habit: streak, last 30 days, check in, edit. Two views: Active and Archived |
| Panel | Add or edit a todo or habit. Slides up on a phone, centred on a computer |
| Account | Email, time zone, sign out |
| Signing in | Shown by our app while it goes to Cognito. The Cognito page itself does not change |

## 4. Rules

Tiles on Today:

- Order: todos by due date, as the API returns them, paired with habits. The first todo
  gets the full width.
- Up to 8 items: the tiles share the screen height.
- More than 8: tiles get a small fixed minimum height, finished ones fold into one "Done
  today" row, and the page scrolls. The limits stay 50 todos and 20 habits, with "See more".
- Long titles are cut after three lines on a tile. The full title is in the edit panel and
  is read by screen readers.
- A finished tile stays in its place until the page is opened again, so a wrong tap is
  easy to undo.

Colours (text on them is ink `#17131F`, or white on violet):

| Colour | Use |
|---|---|
| Tomato `#FF6B4A` | High priority, and the main action |
| Yellow `#FFC93C` | Medium priority |
| Pale yellow `#FFE3A3`, `#FFF3D6` | Low priority, no priority |
| Violet `#7C3AED`, lilac `#CDB5FF`, ink | Habits, in turn |
| Grey `#EAE6EF`, dark `#2D2838` | Finished |

Warm means todo, violet means habit. Colour is never the only sign: tile labels and the
edit panel also give the priority in words, and lateness is written out.

The dark version keeps the same tiles on an ink background. The app follows the phone's
setting, as it does now. The font stays Sansation and the logo does not change.

Computer: the menu becomes a column on the left and the tiles use four columns.

## 5. What stays the same

- A todo tick shows at once and is put back if the server refuses. A habit check-in waits
  for the server.
- Delete, archive and a schedule change still ask first.
- "Load more", error messages with "Try again", and the text version of the habit history.
- Old links such as `/todos?view=today` still open Todos.

## 6. How it is built

- Colours, sizes and spacing are tokens in `styles.css`; `docs/brand.md` is updated.
- Tile sizes come from CSS classes, because the Content Security Policy blocks inline
  style attributes in HTML.
- The panel uses the browser's `<dialog>` element. Why: it keeps keyboard focus inside and
  closes with Escape without a library.
- Everything a user types is still shown as text, never as HTML (stored XSS, SR-35).
- Movement is off when the phone asks for reduced motion.

## 7. Work plan

Three pull requests, and one deploy after the third. Why: deploying in between would show
a half-changed app.

1. Tokens, menu, panel and the Today page.
2. Todos: groups, Done view, edit panel.
3. Habits, account, signing in, error pages, computer layout, `brand.md` and other docs.

Tests: the existing frontend tests are updated, with new ones for tile order and size, the
busy day, all done, the panel by keyboard, and HTML shown as text. Then a browser check at
360, 390, 768 and 1280 px, light and dark, and the owner's check on a real phone.

## 8. Decisions to approve

| # | Decision | Recommended | Other choice |
|---|---|---|---|
| 1 | Tapping a tile on Today | Finishes it. Editing is on Todos | Opens it, with a separate box to finish it |
| 2 | Name of the first page | Today | Keep Dashboard |
| 3 | Todos views | Open (grouped by date) and Done | Keep Today, Upcoming, All, Completed |
| 4 | Deploy | Once, after the third pull request | After each one |

## 9. Build notes

| Pull request | Branch | What |
|---|---|---|
| 78 | `claude/blocks-today` | Colours, menu, add and account panels, Today. Merged and deployed (`d451174`) |
| 79 | `claude/blocks-todos` | Todos: Open and Done, edit panel. Merged into the branch of 78, not into `main` |
| Last | `claude/blocks-habits` | Habits, signing in, error page, docs, and the Todos change from 79 |

- They were stacked: 79 started from 78's branch, so it showed only its own changes. Its
  merge therefore went into that branch, after 78 was already in `main`. The last pull
  request goes straight to `main` and carries the Todos change too. Lesson: with stacked
  pull requests, look at the base branch before merging, or use `main` as the base.
- So there are two deploys instead of the planned one. In between, Todos and Habits show
  their old layout in the new colours, and work as before.
- The panel opens in a layout effect. Why: React then closes it while it is still on the
  page, and only then does the browser give the keyboard focus back to the button that
  opened it. The first version lost the focus; found in the browser check.
- Adding waits for the server and keeps the text if it is refused. The old Todos form
  showed the new todo first and took it away again on a refusal.
- An edited todo still shows at once and is put back if refused (B5 decision 4). An edited
  habit waits, and the reason for a refusal is shown inside the panel.
- The text version of the 30-day history moved from the habit into its edit panel.
- A longer habit list or an unread one never shows "All done": the page cannot know.
- Security: no new API calls or stored data. Text a user types is only shown as text
  (tests on all three pages), and nothing is logged. The threat model does not change.

Checked by hand on the local stack: Today at 360, 375 and 1280 px, Todos and Habits at 375
and 1280 px, light and dark on a phone size, the panels, Escape, and the sign-in error
page. Still to do by the owner: a real phone.

## 10. Smaller sizes for a real phone (2026-12-27)

The owner has an iPhone 15 and everything looked too big on it. The checks in section 9
used the full height of the phone, but Safari's bars take part of it. The space for a page
is about 393 x 659 px. So that is now the size to design for.

| On 393 x 659 | Before | Now |
|---|---|---|
| Page title | 34 px | 24 px |
| Tile title, high priority | 26 px | 18 px |
| Tile title, other | 22 px | 17 px |
| Todo row, high priority | 80 px | 52 px |
| Todo row, other | 60 px | 44 px |
| Habit | 204 px | 144 px, its 30 days in one row |
| Menu buttons | 62 px | 46 px |
| Add panel | 490 px | 417 px |

Two limits stopped it getting smaller. Buttons and rows stay at least 44 px high, the size
Apple gives for a thumb. Text in a field stays 16 px, because an iPhone zooms the page into
anything smaller. Computers got smaller too, but less.

The app also opens where you left it. A plain reload always did. But a phone drops an app
that is in the background for a while, and starts it again at its first address, which is
Today. The sign-out after an hour did the same. Now `lastPage.ts` keeps the address of the
last page on the device until midnight. Why not longer: a new day should start on Today.
Only an address from a fixed list is stored, never a todo, a habit or a token. The Sign out
button removes it.

The top of Today shows the logo and the name "tethrix" instead of "Sun 27: 8 to go" (owner's
choice, 2026-12-27). Screen readers still hear the day and how much is left, as a hidden
heading. On a computer the menu already has the logo, so the tiles start at the top.
