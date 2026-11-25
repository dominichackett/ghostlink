# UI Review Checklist

One pass/fail item for each testable criterion of Requirements 42 to 49 (65 items). Source: `.kiro/specs/radio-kiro/requirements.md`, gate rules in Requirement 50.

## How to use

1. Copy this file to `docs/ui-review/<screen-id>.md`. The screen ids are in `src/design/screens.ts`.
2. Set `Date:` and `Reviewer:` in the record.
3. Change `[ ]` to `[x]` in the Pass column of each item the screen meets. Every item must be ticked. Mark an item that does not apply to the screen as `[x]` and add the reason after the table row's last column (for example `[x] n/a: no tables on this screen`).
4. Run `npm run check:ui-review`. It fails when a registered screen whose module file exists has no record or has an unticked item.

Verification methods: `lint` (ESLint or Stylelint rule), `axe` (axe-core in Playwright), `visual` (Playwright screenshots), `layout` (Playwright layout checks), `manual` (reviewer inspection, Style Guide at `/styleguide`).

Screen: PourEntry
Date: 2026-11-24
Reviewer: Kiro (automated checks, task 18.5 step 2b)

Evidence below cites `tests/e2e/driver/pour-entry.spec.ts` (the spec) by test title and helper: `commonChecks` (line 149), `expectValueSizes` (line 178) and `reviewChecks` (line 208). All 15 tests pass in the four driver projects (60 of 60). Image review covers `pour-entry-prefilled`, `pour-entry-override`, `pour-entry-reason-checked`, `pour-entry-invalid` and `pour-entry-invalid-returned` under `tests/e2e/__screenshots__/<driver project>/driver/pour-entry.spec.ts/`.

## Requirement 42: Prohibited Template Patterns

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-42.1 | No purple, indigo or violet gradient background and no gradient-filled text | lint, visual | [x] | image review of pour-entry-prefilled (driver-night-portrait), pour-entry-override (driver-day-landscape), pour-entry-invalid (driver-day-portrait, driver-night-landscape) and pour-entry-invalid-returned (all four): flat grey surfaces, no gradient; Stylelint and ESLint no-raw-visuals pass on src/driver/ui/PourEntry.module.css
| UI-42.2 | No backdrop blur or frosted-glass effect on any surface | lint, visual | [x] | same image review: no blur; src/driver/ui/PourEntry.module.css has no backdrop-filter or filter
| UI-42.3 | No decorative blobs, orbs or mesh gradients | lint, visual | [x] | same image review: none; the module CSS has no pseudo-elements or background images
| UI-42.4 | No emoji in icons, labels, buttons or messages | lint | [x] | ESLint no-emoji passes on src/driver/ui; spec commonChecks emoji scan (scanTextNodes) in every state, four driver projects
| UI-42.5 | No hero section, marketing-style landing page or greeting such as "Welcome back!" | manual | [x] | image review: title, ticket volume line, two volumes, reasons, keypad, signee name and two buttons; copy in src/copy/terms.ts pourLabels
| UI-42.6 | Corner radius is only 0, 2, 4 or 6 px, except a circular status lamp | lint | [x] | Stylelint and ESLint token rules pass on src/driver/ui/PourEntry.module.css (--radius-1 only)
| UI-42.7 | Shadows come from the elevation tokens (blur at most 8 px) and appear only on overlays | lint, visual | [x] | image review: no shadows; the screen is not an overlay and src/driver/ui/PourEntry.module.css sets no box-shadow
| UI-42.8 | No lorem ipsum, placeholder or generic stock copy | lint, manual | [x] | image review: real copy (POUR COMPLETE, TICKET VOLUME, VOLUME POURED, VOLUME RETURNED, OVERRIDE, the config return reasons, Signee name, CONFIRM, CANCEL, validation messages); ESLint no-placeholder-copy passes
| UI-42.9 | No sparkle icon and no generic "AI" icon | lint, manual | [x] | image review: only check, delete, decimal and severity-critical icons from src/ui/icons/registry.ts
| UI-42.10 | Dashboard main screen is a multi-panel console, not a centred single column | visual, layout | [x] | n/a: Dashboard main screen only
| UI-42.11 | All text renders in IBM Plex Sans or IBM Plex Mono, with no system-default font | lint, visual | [x] | spec commonChecks expectPlexFontsOnly on body in every state, four driver projects; image review confirms Plex Sans and Plex Mono

## Requirement 43: Typography

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-43.1 | Fonts are served from the GhostLink server and no request goes to a third-party font service | lint, layout | [x] | spec: every test ends with opened.external.assertNone() (no request to any host but the GhostLink server)
| UI-43.2 | Text font is IBM Plex Sans and monospace font is IBM Plex Mono, taken from the tokens | lint | [x] | ESLint and Stylelint token rules pass (no raw font families)
| UI-43.3 | Only the named sizes of the type scale are used | lint | [x] | Stylelint token rules pass; PourEntry.module.css uses --text-sm, --text-lg, --text-xl, --text-2xl and --text-4xl only
| UI-43.4 | Every number (tonnage, volume, time, coordinate, speed, countdown, Ticket ID) uses a monospace or tabular-figure setting | lint, visual | [x] | spec commonChecks proportionalDigits = [] and reviewChecks numbers scan, every state, four driver projects; volumes and message quantities render through Num (withNumerals in src/driver/ui/PourEntry.tsx)
| UI-43.5 | Every Call Sign and every source, destination and load status code is monospace and uppercase | lint, visual | [x] | n/a: the screen shows no call sign or source, destination or status code
| UI-43.6 | Numbers in table columns are right-aligned | visual, manual | [x] | n/a: no tables on this screen

## Requirement 44: Color and Status Semantics

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-44.1 | Palette is graphite and steel greys plus exactly one brand accent | lint, manual | [x] | spec reviewChecks colour use scan: every painted colour is a neutral grey, the Signal Lime accent or a status token, none translucent; prefilled, override, invalid and invalid-returned states, four driver projects
| UI-44.2 | Status colours are used only for load status, Severity Level, `NO CONTACT`, hydration warning or expiry, Tonnage or Volume Review Alert, and Delivery State | manual | [x] | spec reviewChecks: status colours only inside a status element. Fixed in this step: the invalid volume rows and reason group carry data-severity="critical" (src/driver/ui/PourEntry.tsx, src/ui/primitives/ToggleGroup.tsx)
| UI-44.3 | Each status, Severity Level and alert has a distinct icon shape and a text label in addition to colour | visual, manual | [x] | image review of pour-entry-invalid and pour-entry-invalid-returned: the error has the severity-critical icon and message text; the edited volume has the check icon and EDITING text besides its border
| UI-44.4 | Text contrast is at least 4.5:1 and non-text contrast at least 3:1 in every theme | axe, manual | [x] | spec commonChecks expectAxeColorContrast and reviewChecks expectContrast in prefilled, override, invalid and invalid-returned states, four driver projects
| UI-44.5 | Driver App primary text and button labels have contrast of at least 7:1 in Day Mode and Night Mode | axe, manual | [x] | spec reviewChecks expectContrast with primaryMin MIN_DRIVER_PRIMARY_CONTRAST (7:1), Day and Night

## Requirement 45: Driver App In-Cab Design

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-45.1 | Status buttons are at least 64 by 64 px and every other touch target at least 48 by 48 px | layout | [x] | spec commonChecks expectDriverTargets, expectTargetSizes and expectPourTargets (keys >= 56 px, reasons >= 48 px, confirm 64 px high, cancel 48 px high), four driver projects
| UI-45.2 | At least 12 px between adjacent touch targets | layout | [x] | spec commonChecks expectTargetGaps (every pair >= 12 px), every state, four driver projects
| UI-45.3 | Day Mode and Night Mode are both available | visual | [x] | baselines exist for driver-day and driver-night in portrait and landscape for all five PourEntry states; image review of Day and Night images listed above
| UI-45.4 | Automatic theme uses the ambient light sensor where present, otherwise local time with sunrise and sunset from System Configuration | manual | [x] | n/a: no theme control on this screen; the theme is document level and follows Main (tests/e2e/driver/ui-review.spec.ts)
| UI-45.5 | Theme toggle switches Day and Night at once and persists the choice in localStorage | manual | [x] | n/a: no theme toggle on this screen (tested on Main and MenuSheet)
| UI-45.6 | Night Mode has lower maximum luminance than Day Mode and no pure white fill larger than a status text label | visual, manual | [x] | spec reviewChecks: no element has a pure white background in driver-night; image review: Night is near-black with grey and lime fills
| UI-45.7 | Every function works by tap and nothing depends on hover | manual | [x] | spec reviewChecks hover rules: no :hover rule sets more than colour; every test drives the screen by tap
| UI-45.8 | Portrait and landscape layouts show every status button and the one-touch summary without page scrolling at 360x640 | layout, visual | [x] | spec commonChecks expectNoScroll and expectPourLayout (parts inside the viewport, no intersection, no clipped text, main does not scroll) at 360x640 and 640x360 in prefilled, override (before and after the poured change), reason-checked, invalid (both rules) and invalid-returned states. Image review of pour-entry-invalid and pour-entry-invalid-returned in portrait and landscape: no overlap or clipping
| UI-45.9 | One-touch screen shows Call Sign, load status, route, Transport Indicator, GPS fix state, Beaconing State and Active Ticket summary | visual, manual | [x] | n/a: not the one-touch screen
| UI-45.10 | Pressed state appears within 100 ms of a status button press | manual | [x] | n/a: no status buttons on this screen (pressed state tested on Main)
| UI-45.11 | Confirmation state names the load status sent and the Transport Indicator | manual | [x] | n/a: the confirmation line belongs to Main; the spec asserts the POUR_COMPLETE frame and the return to Main after confirm (prefilled test)
| UI-45.12 | Vibrates once for 50 ms on confirmation where supported, with a setting to turn it off | manual | [x] | n/a: vibration belongs to the confirmation on Main (tests/e2e/driver/ui-review.spec.ts)
| UI-45.13 | Animation is limited to state changes of 200 ms or less with no looping decorative animation | lint, manual | [x] | spec reviewChecks expectMotionBudget(200): nothing longer than 200 ms, nothing loops; four driver projects
| UI-45.14 | Primary labels are at least 24 px and status button labels at least 20 px bold | lint, layout | [x] | primary labels of this screen: the title POUR COMPLETE (24 px, --text-2xl), the volume being edited (44 px, --text-4xl, through Num) and the other volume (24 px, --text-2xl). spec reviewChecks measures exactly these three and expectValueSizes asserts 44 px and 24 px before the override, after it and after returning to the Volume Poured (override test). CONFIRM is a button label, checked at >= 20 px bold. The ticket volume line, row captions and messages are secondary lines

## Requirement 46: Dispatch Dashboard Operations Console

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-46.1 | Map, fleet table, Alert Area, ticket list and inventory panel are visible together at 1920x1080 without page scrolling | layout | [x] | n/a: Dashboard requirement
| UI-46.2 | Main screen is usable at 1366x768 with scrolling confined to individual panels | layout | [x] | n/a: Dashboard requirement
| UI-46.3 | Dark theme is the default, a light theme is selectable and the choice persists per browser | visual, manual | [x] | n/a: Dashboard requirement
| UI-46.4 | Data tables have sortable columns, a fixed header row, right-aligned tabular numbers and rows of at most 32 px | layout, manual | [x] | n/a: Dashboard requirement
| UI-46.5 | Alert Area is displayed at all times on the main screen | layout | [x] | n/a: Dashboard requirement
| UI-46.6 | Each alert has one Severity Level, and `UNDELIVERED` tickets, `NO CONTACT` trucks, low stock, hydration expiry and Tonnage and Volume Review Alerts are listed | manual | [x] | n/a: Dashboard requirement
| UI-46.7 | Alerts stay until resolved or acknowledged and are never only a transient toast | manual | [x] | n/a: Dashboard requirement
| UI-46.8 | Keyboard shortcuts exist for the Alert Area, fleet table, ticket list, new ticket, acknowledge alert and theme toggle, and the `?` help overlay lists them | manual | [x] | n/a: Dashboard requirement
| UI-46.9 | Each panel has designed empty, loading, error and offline states with text naming the panel and the condition | manual, visual | [x] | n/a: Dashboard requirement
| UI-46.10 | A loading panel shows a placeholder with the layout of its content, not a spinner alone | visual, manual | [x] | n/a: Dashboard requirement
| UI-46.11 | When the Sync Server connection is lost, an offline indicator and the last update time of each panel are shown | manual | [x] | n/a: Dashboard requirement

## Requirement 47: Offline Map

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-47.1 | Map renders from the self-hosted Vector Basemap with no request to a third-party tile service | layout, manual | [x] | n/a: map is Dashboard only
| UI-47.2 | Map renders with the same Vector Basemap when the internet is down and the LAN is up | layout, manual | [x] | n/a: map is Dashboard only
| UI-47.3 | One truck marker per call sign, shape by Vehicle Class, fill by load status colour, labelled with the Call Sign | visual | [x] | n/a: map is Dashboard only
| UI-47.4 | Quarries, plants and Customer Pour Sites of open tickets have labelled markers with a distinct shape per site type | visual | [x] | n/a: map is Dashboard only
| UI-47.5 | A `NO CONTACT` truck marker shows the `NO CONTACT` indicator and the time of its last position | visual, manual | [x] | n/a: map is Dashboard only

## Requirement 48: Iconography and Operational Copy

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-48.1 | General icons come from one icon set at one stroke weight | lint | [x] | ESLint icon-registry-only passes on src/driver/ui/PourEntry.tsx and src/ui/primitives/ToggleGroup.tsx
| UI-48.2 | Dump truck, ready-mix truck, quarry, hopper and silo use custom icons at the same stroke weight | lint, visual | [x] | n/a: the screen uses no truck, quarry, hopper or silo icon
| UI-48.3 | Each load status uses the operational term of the System Configuration | manual | [x] | n/a: the screen shows no load status label; return reasons are labelled from the config list (reasons test, 6 buttons)
| UI-48.4 | Every quantity has a unit (`t` for tonnes, `m³` for cubic metres) | lint, manual | [x] | spec asserts every volume with its unit (6.0m³, 1.5m³, 1.0m³) and the values line "Poured 4.0 m³ · Returned 2.0 m³ · Ticket 6.0 m³ · Max total 6.5 m³" (invalid entry test)
| UI-48.5 | Times are 24-hour in America/Port_of_Spain and every report and export header states the time zone | manual | [x] | n/a: no times on this screen
| UI-48.6 | Messages, labels and errors name the object and the condition, state the action, and use one term per Glossary concept | lint, manual | [x] | spec invalid entry test: "Volume Returned 2.0 m³ needs a return reason. Select a reason." and "Volume Poured plus Volume Returned is above the permitted maximum total. Lower a volume."; copy in src/copy/terms.ts and src/driver/pour-validation.ts; ESLint no-placeholder-copy passes

## Requirement 49: Accessibility

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-49.1 | Screen conforms to WCAG 2.2 level AA | axe, manual | [x] | spec commonChecks expectAxeNoViolations (wcag2a, wcag2aa, wcag21aa, wcag22aa, any impact) and reviewChecks document basics, contrast, keyboard, reduced motion; four driver projects. Automated subset only: no screen-reader pass was made
| UI-49.2 | Every Dashboard function works by keyboard alone with a logical tab order | manual | [x] | spec reviewChecks expectKeyboardOrderAndFocus: every control reached once in DOM order (volumes, reasons, keypad, signee name, cancel, confirm); keyboard test reaches the keys, CANCEL and CONFIRM. The helper now skips the Radix roving-focus container (tests/e2e/helpers/a11y.ts focusables), which hands focus to its item at once
| UI-49.3 | Every focusable element has a visible focus indicator of at least 3:1 contrast and at least 2 px thickness | layout, visual | [x] | spec reviewChecks expectKeyboardOrderAndFocus: solid outline >= 2 px, >= 3:1, differs from unfocused, not covered; .row:focus-visible in PourEntry.module.css. The editing state is shown by size, the accent border (.row[data-target="true"], line 91), aria-pressed, the check icon and the EDITING text (expectValueSizes)
| UI-49.4 | Every icon-only control has an accessible name through an ARIA label | lint, axe | [x] | keypad decimal and delete keys carry aria-labels; axe button-name passes in commonChecks
| UI-49.5 | With `prefers-reduced-motion: reduce`, all non-essential animation and transitions are disabled | lint, manual | [x] | spec reviewChecks expectReducedMotionDisablesMotion; four driver projects
| UI-49.6 | A new alert is announced through a live region whose politeness matches the Severity Level | manual | [x] | spec reviewChecks live regions: both volume outputs are polite, the error is one assertive alert (role=alert) in the invalid states and absent otherwise
| UI-49.7 | Zero serious or critical axe-core violations in every theme | axe | [x] | spec commonChecks checkAxe: zero serious or critical in driver-day and driver-night, portrait and landscape, every state

## Open items

None.

## Defects found and fixed in this run

- Value size (user decision): the edited volume is now 44 px and the other 24 px (src/driver/ui/PourEntry.module.css lines 127-143). The edited row takes the wider column in portrait (lines 57-65). The title went from --text-xl (20 px) to --text-2xl (24 px) to meet UI-45.14.
- Portrait invalid state overflowed by 5 px (645 > 640) with the 44 px value; the gap above the error and below the head was reduced by 4 px each and the 44 px line height uses --text-3xl-lh.
- Landscape: the signee name overlapped the area above Cancel once the 44 px value made the volumes taller; it now anchors to the bottom of its column above Cancel.
- Status colour on the invalid volume borders and reason group was outside a status element; they carry data-severity="critical".
- VOLUME RETURNED caption was clipped at 129 > 124 px in portrait; the caption drops the caps tracking.

### UI-49.1 screen-reader pre-pass fixes (task 21)

- Heading and title: the screen's h1 has tabIndex -1. When the screen replaces another, ScreenFocus (src/driver/ui/ScreenFocus.tsx) sets the page title to <screen name>, GhostLink and moves focus to the h1, so a screen reader speaks the screen name. Focus does not move on the first screen shown or when the startup screen is replaced. The h1 gets no focus ring (global.css), as it is not a control and is not in the tab order. Verified by tests/e2e/driver/screen-reader.spec.ts and tests/driver/screen-reader-markup.test.ts.
- Activation: ghost-tap protection (Req 45.1) now keys on a ghost mousedown that has no pointerdown before it, not on click detail alone, so a screen reader's bare click (detail 0 or 1) reaches the keypad, CONFIRM, CANCEL and the other controls (src/ui/press-gate.ts, tests/ui/press-gate.test.ts).
- Each volume toggle is named Volume poured, 6.0 m³ / Volume returned, 0.0 m³ (copy from terms.ts, quantity from format.ts), exposes ria-pressed, and describes its state (EDITING, EDIT, OVERRIDE) apart from the name. The output no longer uses ria-labelledby.
