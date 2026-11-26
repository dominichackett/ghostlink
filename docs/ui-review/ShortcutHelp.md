# UI Review Checklist

One pass/fail item for each testable criterion of Requirements 42 to 49 (65 items). Source: `.kiro/specs/radio-kiro/requirements.md`, gate rules in Requirement 50.

## How to use

1. Copy this file to `docs/ui-review/<screen-id>.md`. The screen ids are in `src/design/screens.ts`.
2. Set `Date:` and `Reviewer:` in the record.
3. Change `[ ]` to `[x]` in the Pass column of each item the screen meets. Every item must be ticked. Mark an item that does not apply to the screen as `[x]` and add the reason after the table row's last column (for example `[x] n/a: no tables on this screen`).
4. Run `npm run check:ui-review`. It fails when a registered screen whose module file exists has no record or has an unticked item.

Verification methods: `lint` (ESLint or Stylelint rule), `axe` (axe-core in Playwright), `visual` (Playwright screenshots), `layout` (Playwright layout checks), `manual` (reviewer inspection, Style Guide at `/styleguide`).

Screen: ShortcutHelp
Date: 2026-11-25
Reviewer: Kiro (automated checks and image review, task 20.13)

Evidence key. Spec: `tests/e2e/dashboard/shortcuts.spec.ts` (12 tests per project), passing without update in dash-dark, dash-light, dash-dark-compact and dash-light-compact. Images: `tests/e2e/__screenshots__/<project>/dashboard/shortcuts.spec.ts/help-overlay.png` and `focused-fleet.png`; viewed in dash-dark and dash-light. Unit tests: `tests/dashboard/shortcuts.test.ts`. The screen is a modal dialog (src/ui/alerts/ShortcutHelp.tsx) on the `Dialog` primitive, opened by `?` or the header button of the console. Its rows come from the shared list in src/ui/alerts/shortcuts.ts, which the handler in src/dashboard/console/shortcuts.ts also reads. The dialog is a Dashboard overlay, so the Driver App items are n/a.

## Requirement 42: Prohibited Template Patterns

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-42.1 | No purple, indigo or violet gradient background and no gradient-filled text | lint, visual | [x] | help-overlay.png (dash-dark and dash-light, viewed): flat surface, no gradient; ESLint no-raw-visuals passes (npm run lint, exit 0)
| UI-42.2 | No backdrop blur or frosted-glass effect on any surface | lint, visual | [x] | help-overlay.png (viewed): no blur; Stylelint passes on src/ui/alerts/ShortcutHelp.module.css (npm run lint, exit 0)
| UI-42.3 | No decorative blobs, orbs or mesh gradients | lint, visual | [x] | help-overlay.png (viewed): none
| UI-42.4 | No emoji in icons, labels, buttons or messages | lint | [x] | ESLint no-emoji passes (npm run lint, exit 0); none in help-overlay.png
| UI-42.5 | No hero section, marketing-style landing page or greeting such as "Welcome back!" | manual | [x] | help-overlay.png (viewed): title KEYBOARD SHORTCUTS, one line of guidance and the table
| UI-42.6 | Corner radius is only 0, 2, 4 or 6 px, except a circular status lamp | lint | [x] | Stylelint and ESLint token rules pass (npm run lint, exit 0); the dialog uses the Dialog primitive
| UI-42.7 | Shadows come from the elevation tokens (blur at most 8 px) and appear only on overlays | lint, visual | [x] | the dialog is an overlay and takes its shadow from the Dialog primitive (var(--elevation-overlay-2)); ShortcutHelp.module.css sets no box-shadow
| UI-42.8 | No lorem ipsum, placeholder or generic stock copy | lint, manual | [x] | ESLint no-placeholder-copy passes; the rows are the real shortcuts
| UI-42.9 | No sparkle icon and no generic "AI" icon | lint, manual | [x] | the only icon is the close X of the Dialog primitive
| UI-42.10 | Dashboard main screen is a multi-panel console, not a centred single column | visual, layout | [x] | n/a: this is an overlay on the multi-panel console (tests/e2e/dashboard/console-shell.spec.ts)
| UI-42.11 | All text renders in IBM Plex Sans or IBM Plex Mono, with no system-default font | lint, visual | [x] | help-overlay.png (viewed): Plex Sans text and Plex Mono key caps; the console font scan of console-shell.spec.ts passes

## Requirement 43: Typography

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-43.1 | Fonts are served from the GhostLink server and no request goes to a third-party font service | lint, layout | [x] | shortcuts.spec.ts asserts external.assertNone() (no request leaves the origin) in the focus and axe tests
| UI-43.2 | Text font is IBM Plex Sans and monospace font is IBM Plex Mono, taken from the tokens | lint | [x] | ShortcutHelp.module.css reads var(--font-...) tokens only; Stylelint and ESLint pass
| UI-43.3 | Only the named sizes of the type scale are used | lint | [x] | token rules pass (npm run lint, exit 0)
| UI-43.4 | Every number (tonnage, volume, time, coordinate, speed, countdown, Ticket ID) uses a monospace or tabular-figure setting | lint, visual | [x] | n/a: the digit keys 1 to 4 are key caps in Plex Mono (help-overlay.png, viewed); no other numbers
| UI-43.5 | Every Call Sign and every source, destination and load status code is monospace and uppercase | lint, visual | [x] | n/a: no call signs or status codes on this screen
| UI-43.6 | Numbers in table columns are right-aligned | visual, manual | [x] | n/a: the table has a key column and an action column, no number columns

## Requirement 44: Color and Status Semantics

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-44.1 | Palette is graphite and steel greys plus exactly one brand accent | lint, manual | [x] | help-overlay.png (dash-dark and dash-light, viewed): greys only; the focus ring is the focus token
| UI-44.2 | Status colours are used only for load status, Severity Level, `NO CONTACT`, hydration warning or expiry, Tonnage or Volume Review Alert, and Delivery State | manual | [x] | no status colour on this screen (help-overlay.png, viewed)
| UI-44.3 | Each status, Severity Level and alert has a distinct icon shape and a text label in addition to colour | visual, manual | [x] | n/a: no status, severity or alert on this screen
| UI-44.4 | Text contrast is at least 4.5:1 and non-text contrast at least 3:1 in every theme | axe, manual | [x] | shortcuts.spec.ts 'axe finds no serious or critical violation...' runs axe with the help open in dash-dark and dash-light in each project (axe color-contrast included), 0 violations
| UI-44.5 | Driver App primary text and button labels have contrast of at least 7:1 in Day Mode and Night Mode | axe, manual | [x] | n/a: Dashboard screen

## Requirement 45: Driver App In-Cab Design

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-45.1 | Status buttons are at least 64 by 64 px and every other touch target at least 48 by 48 px | layout | [x] | n/a: Dashboard screen
| UI-45.2 | At least 12 px between adjacent touch targets | layout | [x] | n/a: Dashboard screen
| UI-45.3 | Day Mode and Night Mode are both available | visual | [x] | n/a: Dashboard screen (dark and light themes: help-overlay.png in both)
| UI-45.4 | Automatic theme uses the ambient light sensor where present, otherwise local time with sunrise and sunset from System Configuration | manual | [x] | n/a: Dashboard screen
| UI-45.5 | Theme toggle switches Day and Night at once and persists the choice in localStorage | manual | [x] | n/a: Dashboard screen
| UI-45.6 | Night Mode has lower maximum luminance than Day Mode and no pure white fill larger than a status text label | visual, manual | [x] | n/a: Dashboard screen
| UI-45.7 | Every function works by tap and nothing depends on hover | manual | [x] | n/a: Dashboard screen
| UI-45.8 | Portrait and landscape layouts show every status button and the one-touch summary without page scrolling at 360x640 | layout, visual | [x] | n/a: Dashboard screen
| UI-45.9 | One-touch screen shows Call Sign, load status, route, Transport Indicator, GPS fix state, Beaconing State and Active Ticket summary | visual, manual | [x] | n/a: Dashboard screen
| UI-45.10 | Pressed state appears within 100 ms of a status button press | manual | [x] | n/a: Dashboard screen
| UI-45.11 | Confirmation state names the load status sent and the Transport Indicator | manual | [x] | n/a: Dashboard screen
| UI-45.12 | Vibrates once for 50 ms on confirmation where supported, with a setting to turn it off | manual | [x] | n/a: Dashboard screen
| UI-45.13 | Animation is limited to state changes of 200 ms or less with no looping decorative animation | lint, manual | [x] | the only motion is the Dialog primitive fade of 120 ms; no looping animation
| UI-45.14 | Primary labels are at least 24 px and status button labels at least 20 px bold | lint, layout | [x] | n/a: Dashboard screen (the Driver App has the primary labels)

## Requirement 46: Dispatch Dashboard Operations Console

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-46.1 | Map, fleet table, Alert Area, ticket list and inventory panel are visible together at 1920x1080 without page scrolling | layout | [x] | n/a: an overlay; the console layout is checked in console-shell.spec.ts, which still passes in the dashboard folder run
| UI-46.2 | Main screen is usable at 1366x768 with scrolling confined to individual panels | layout | [x] | shortcuts.spec.ts passes in dash-dark-compact and dash-light-compact (1366x768); the dialog fits (help-overlay.png is 512x546)
| UI-46.3 | Dark theme is the default, a light theme is selectable and the choice persists per browser | visual, manual | [x] | shortcuts.spec.ts 'D toggles the dark and light theme through the stored setting' asserts data-theme and localStorage ghostlink_dash_theme; help-overlay.png in both themes
| UI-46.4 | Data tables have sortable columns, a fixed header row, right-aligned tabular numbers and rows of at most 32 px | layout, manual | [x] | n/a: a key and action reference table, not a data grid
| UI-46.5 | Alert Area is displayed at all times on the main screen | layout | [x] | n/a: an overlay
| UI-46.6 | Each alert has one Severity Level, and `UNDELIVERED` tickets, `NO CONTACT` trucks, low stock, hydration expiry and Tonnage and Volume Review Alerts are listed | manual | [x] | n/a: no alerts on this screen
| UI-46.7 | Alerts stay until resolved or acknowledged and are never only a transient toast | manual | [x] | n/a: no alerts on this screen
| UI-46.8 | Keyboard shortcuts exist for the Alert Area, fleet table, ticket list, new ticket, acknowledge alert and theme toggle, and the `?` help overlay lists them | manual | [x] | shortcuts.spec.ts '? opens the help with every shortcut, and Esc closes it' compares each row (key and action) with the shared SHORTCUTS list (11 rows); the other tests press 1, 2, 3, 4, N, A, D and / and check the focus target, the acknowledged alert (alert-3, then alert-4) and the theme; tests/dashboard/shortcuts.test.ts checks the table is generated from the same list
| UI-46.9 | Each panel has designed empty, loading, error and offline states with text naming the panel and the condition | manual, visual | [x] | n/a: an overlay with one state
| UI-46.10 | A loading panel shows a placeholder with the layout of its content, not a spinner alone | visual, manual | [x] | n/a: static content, nothing loads
| UI-46.11 | When the Sync Server connection is lost, an offline indicator and the last update time of each panel are shown | manual | [x] | n/a: static content; the header of the console keeps the indicator

## Requirement 47: Offline Map

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-47.1 | Map renders from the self-hosted Vector Basemap with no request to a third-party tile service | layout, manual | [x] | n/a: no map on this screen (the `4` shortcut focuses the console map, tested with the self-hosted basemap in shortcuts.spec.ts)
| UI-47.2 | Map renders with the same Vector Basemap when the internet is down and the LAN is up | layout, manual | [x] | n/a: no map on this screen
| UI-47.3 | One truck marker per call sign, shape by Vehicle Class, fill by load status colour, labelled with the Call Sign | visual | [x] | n/a: no map on this screen
| UI-47.4 | Quarries, plants and Customer Pour Sites of open tickets have labelled markers with a distinct shape per site type | visual | [x] | n/a: no map on this screen
| UI-47.5 | A `NO CONTACT` truck marker shows the `NO CONTACT` indicator and the time of its last position | visual, manual | [x] | n/a: no map on this screen

## Requirement 48: Iconography and Operational Copy

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-48.1 | General icons come from one icon set at one stroke weight | lint | [x] | the close icon comes from src/ui/icons/registry.ts through IconButton; ESLint icon-registry-only passes
| UI-48.2 | Dump truck, ready-mix truck, quarry, hopper and silo use custom icons at the same stroke weight | lint, visual | [x] | n/a: none of these icons on this screen
| UI-48.3 | Each load status uses the operational term of the System Configuration | manual | [x] | n/a: no load status on this screen
| UI-48.4 | Every quantity has a unit (`t` for tonnes, `m³` for cubic metres) | lint, manual | [x] | n/a: no quantities
| UI-48.5 | Times are 24-hour in America/Port_of_Spain and every report and export header states the time zone | manual | [x] | n/a: no times
| UI-48.6 | Messages, labels and errors name the object and the condition, state the action, and use one term per Glossary concept | lint, manual | [x] | the guidance line states the rule and the table names each key and action; the terms are those of the panels (Alert Area, fleet table, ticket list)

## Requirement 49: Accessibility

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-49.1 | Screen conforms to WCAG 2.2 level AA | axe, manual | [x] | axe with tags wcag2a, wcag2aa, wcag21aa, wcag22aa on the open help in both themes, 0 serious or critical violations; the table has column headers (th scope=col). NVDA pass automated (Guidepup), 2026-11-26, see docs/screen-reader-pass.md (SH-1 to SH-9 pass with NVDA 2026.3, `tests/e2e-sr/shortcut-help.spec.ts`)
| UI-49.2 | Every Dashboard function works by keyboard alone with a logical tab order | manual | [x] | shortcuts.spec.ts: `?` opens the help, Esc closes it and focus returns; the header button opens it too; focus stays inside the dialog while it is open (test 'single keys are ignored...'); every shortcut and every grid (arrows, Home, End, Enter) works by keyboard alone
| UI-49.3 | Every focusable element has a visible focus indicator of at least 3:1 contrast and at least 2 px thickness | layout, visual | [x] | help-overlay.png (viewed, both themes): the close button has the focus ring; the 'focus ring' test asserts a solid outline of 2 px or more on the focused row, alert row and map frame; focused-fleet.png (viewed, both themes) shows the ring. The grid row ring was moved inside the row (src/ui/DataTable.module.css, src/ui/alerts/AlertRow.module.css) because the scroll frame clipped the outer ring
| UI-49.4 | Every icon-only control has an accessible name through an ARIA label | lint, axe | [x] | the close control is named "Close" (Dialog primitive); the header button is named "Keyboard shortcuts"; axe passes
| UI-49.5 | With `prefers-reduced-motion: reduce`, all non-essential animation and transitions are disabled | lint, manual | [x] | the Dialog primitive follows the global reduced-motion rule; every Playwright project runs with reducedMotion: reduce
| UI-49.6 | A new alert is announced through a live region whose politeness matches the Severity Level | manual | [x] | n/a: no alerts on this screen
| UI-49.7 | Zero serious or critical axe-core violations in every theme | axe | [x] | shortcuts.spec.ts 'axe finds no serious or critical violation in either theme...' passes in dash-dark, dash-light, dash-dark-compact and dash-light-compact (each project checks both themes, with a panel focused and with the help open)

> UI-49.1 manual screen-reader pass: the NVDA or VoiceOver pass over all Driver and Dashboard screens moved from checkpoint 19 to the final checkpoint (task 21). Until it is done, a [x] on UI-49.1 covers the automated subset only (axe-core and the layout, contrast, keyboard and motion checks). No manual screen-reader item is ticked.

## Screen-reader pre-pass fixes (task 21, UI-49.1, UI-49.2)

- UI-49.2, focus return: `Console.tsx` remembers the element that had focus when the help opened (the header `Keyboard shortcuts` button, or the control that had focus when `?` was pressed) and passes it to `ShortcutHelp` as `returnFocusTo`, which forwards it to the `Dialog`. Before, a modal Radix dialog with no trigger sent focus nowhere on close. Test 'B1' in `tests/e2e/dashboard/screen-reader.spec.ts`.
- UI-49.1, NVDA browse-mode keys: the single keys `1`-`4`, `N`, `A`, `D`, `/` and `?` clash with NVDA quick keys. Decision: keep the shortcuts, add no `role="application"`, and tell the user how to reach them. Reasons: `role="application"` turns NVDA browse mode off for the whole console, which removes heading, landmark and table navigation that the console relies on, and it is the heaviest of the standard options. The shortcuts already work in focus mode and on any focused control, NVDA does not pass them to the page in browse mode, so they cannot fire by accident there, and every shortcut has a button, field or skip link. The help dialog now has a visible paragraph (`shortcutHelpLabels.screenReaderNote`) that says to press `NVDA+Space` or to use Tab and the arrows in the grids. The paragraph is one added line in `help-overlay.png`, regenerated in the 4 dash projects (viewed in dash-dark). Test 'B6' checks the paragraph and that `main` has no `role="application"`.
- WCAG 2.1.4 (Character Key Shortcuts), resolved by decision of the user (task 21): an on/off switch for the single-character shortcuts.
  - What it does: the help dialog has a "Single-key shortcuts" switch (`Toggle` primitive, accent fill and check icon when ON, text ON or OFF). It is ON by default and saved per browser in localStorage key `ghostlink_dash_shortcuts` (`on` or `off`, `src/ui/alerts/shortcut-setting.ts`). When OFF, `resolveShortcut` in `src/dashboard/console/shortcuts.ts` ignores 1-4, N, A, D, / and ?. Esc and the grid keys (arrows, Enter, Home, End) are not character key shortcuts and still work. The header `Keyboard shortcuts` button always opens the dialog, so the switch is always reachable. When OFF, the table has a caption (`shortcutHelpLabels.offNotice`) and the console rows carry `data-inactive`. The list in `src/ui/alerts/shortcuts.ts` stays the one source. Copy is in `src/copy/terms.ts` (`shortcutHelpLabels`).
  - Evidence: `tests/dashboard/shortcuts.test.ts` ('single-key shortcuts switch': default on, saved and read back, character keys ignored when off, Esc and grid keys unaffected, off caption in the table). `tests/e2e/dashboard/shortcuts.spec.ts` 'the single-key shortcuts switch turns the character keys off, survives a reload and turns them on': turns it off, N and 1 do nothing, grid keys still work, still off after reload, turns it on and N opens NEW TICKET, axe with the dialog open in both states. `help-overlay.png` regenerated in the 4 dash projects (viewed in dash-dark: switch shows check icon and ON). `tests/e2e/dashboard` passes without update in dash-dark and dash-light-compact (175 passed, 7 skipped each); `npm test`, `npx tsc --noEmit` and `npm run lint` pass.
  - The NVDA rows SH-1a, SH-7, SH-8 and SH-9 in `docs/screen-reader-pass.md` passed in the automated NVDA run of 2026-11-26 (`tests/e2e-sr/shortcut-help.spec.ts`).
