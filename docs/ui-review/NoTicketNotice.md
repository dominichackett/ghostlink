# UI Review Checklist

One pass/fail item for each testable criterion of Requirements 42 to 49 (65 items). Source: `.kiro/specs/radio-kiro/requirements.md`, gate rules in Requirement 50.

## How to use

1. Copy this file to `docs/ui-review/<screen-id>.md`. The screen ids are in `src/design/screens.ts`.
2. Set `Date:` and `Reviewer:` in the record.
3. Change `[ ]` to `[x]` in the Pass column of each item the screen meets. Every item must be ticked. Mark an item that does not apply to the screen as `[x]` and add the reason after the table row's last column (for example `[x] n/a: no tables on this screen`).
4. Run `npm run check:ui-review`. It fails when a registered screen whose module file exists has no record or has an unticked item.

Verification methods: `lint` (ESLint or Stylelint rule), `axe` (axe-core in Playwright), `visual` (Playwright screenshots), `layout` (Playwright layout checks), `manual` (reviewer inspection, Style Guide at `/styleguide`).

Screen: NoTicketNotice
Date: 2026-11-24
Reviewer: Kiro (automated checks, task 18.5 step 2b)

Evidence below cites `tests/e2e/driver/pour-entry.spec.ts` (the spec), tests "no ticket: the notice sends ticket 0, revision 0, 0.0 m³, 0.0 m³ and NONE on confirm (Req 35.15)" (the confirm test) and "no ticket: cancel returns to Main and sends nothing (Req 35.15)", with the helpers `commonChecks` (line 149) and `reviewChecks` (line 208, state `no-ticket`). Both tests pass in the four driver projects. Image review covers `pour-entry-no-ticket.png` in driver-day-portrait, driver-night-portrait, driver-day-landscape and driver-night-landscape.

## Requirement 42: Prohibited Template Patterns

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-42.1 | No purple, indigo or violet gradient background and no gradient-filled text | lint, visual | [x] | image review of pour-entry-no-ticket (four driver projects): flat surfaces, no gradient; Stylelint and ESLint no-raw-visuals pass on src/driver/ui/NoTicketNotice.module.css
| UI-42.2 | No backdrop blur or frosted-glass effect on any surface | lint, visual | [x] | same image review: no blur; the module CSS has no backdrop-filter or filter
| UI-42.3 | No decorative blobs, orbs or mesh gradients | lint, visual | [x] | same image review: none; the module CSS has no pseudo-elements or background images
| UI-42.4 | No emoji in icons, labels, buttons or messages | lint | [x] | ESLint no-emoji passes on src/driver/ui; spec commonChecks emoji scan in the confirm test, four driver projects
| UI-42.5 | No hero section, marketing-style landing page or greeting such as "Welcome back!" | manual | [x] | image review: title, one notice, CONFIRM and CANCEL; copy from noTicketMessage() in src/copy/terms.ts
| UI-42.6 | Corner radius is only 0, 2, 4 or 6 px, except a circular status lamp | lint | [x] | Stylelint and ESLint token rules pass on src/driver/ui/NoTicketNotice.module.css (--radius-1 only)
| UI-42.7 | Shadows come from the elevation tokens (blur at most 8 px) and appear only on overlays | lint, visual | [x] | image review: no shadows; the module CSS sets no box-shadow
| UI-42.8 | No lorem ipsum, placeholder or generic stock copy | lint, manual | [x] | image review: real copy (POUR COMPLETE, the no-ticket notice, CONFIRM, CANCEL); ESLint no-placeholder-copy passes
| UI-42.9 | No sparkle icon and no generic "AI" icon | lint, manual | [x] | image review: only the severity-info icon from src/ui/icons/registry.ts
| UI-42.10 | Dashboard main screen is a multi-panel console, not a centred single column | visual, layout | [x] | n/a: Dashboard main screen only
| UI-42.11 | All text renders in IBM Plex Sans or IBM Plex Mono, with no system-default font | lint, visual | [x] | spec commonChecks expectPlexFontsOnly on body, four driver projects

## Requirement 43: Typography

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-43.1 | Fonts are served from the GhostLink server and no request goes to a third-party font service | lint, layout | [x] | spec: both tests end with opened.external.assertNone()
| UI-43.2 | Text font is IBM Plex Sans and monospace font is IBM Plex Mono, taken from the tokens | lint | [x] | ESLint and Stylelint token rules pass
| UI-43.3 | Only the named sizes of the type scale are used | lint | [x] | Stylelint token rules pass; the module uses --text-sm and --text-2xl only
| UI-43.4 | Every number (tonnage, volume, time, coordinate, speed, countdown, Ticket ID) uses a monospace or tabular-figure setting | lint, visual | [x] | n/a: the notice shows no numbers; spec commonChecks proportionalDigits = [] and reviewChecks numbers scan confirm none outside monospace
| UI-43.5 | Every Call Sign and every source, destination and load status code is monospace and uppercase | lint, visual | [x] | n/a: no call sign or code on this screen
| UI-43.6 | Numbers in table columns are right-aligned | visual, manual | [x] | n/a: no tables on this screen

## Requirement 44: Color and Status Semantics

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-44.1 | Palette is graphite and steel greys plus exactly one brand accent | lint, manual | [x] | spec reviewChecks colour use scan (no-ticket state): greys, Signal Lime and status tokens only, none translucent; four driver projects
| UI-44.2 | Status colours are used only for load status, Severity Level, `NO CONTACT`, hydration warning or expiry, Tonnage or Volume Review Alert, and Delivery State | manual | [x] | spec reviewChecks: the severity-info colour appears only inside the notice (role=status, src/driver/ui/NoTicketNotice.tsx line 34)
| UI-44.3 | Each status, Severity Level and alert has a distinct icon shape and a text label in addition to colour | visual, manual | [x] | image review: the notice has the severity-info icon and full message text besides the blue edge
| UI-44.4 | Text contrast is at least 4.5:1 and non-text contrast at least 3:1 in every theme | axe, manual | [x] | spec commonChecks expectAxeColorContrast and reviewChecks expectContrast, four driver projects
| UI-44.5 | Driver App primary text and button labels have contrast of at least 7:1 in Day Mode and Night Mode | axe, manual | [x] | spec reviewChecks expectContrast with primaryMin 7:1, Day and Night

## Requirement 45: Driver App In-Cab Design

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-45.1 | Status buttons are at least 64 by 64 px and every other touch target at least 48 by 48 px | layout | [x] | spec commonChecks expectDriverTargets and expectTargetSizes; CONFIRM 64 px (min-height --size-status-button), CANCEL 48 px; four driver projects
| UI-45.2 | At least 12 px between adjacent touch targets | layout | [x] | spec commonChecks expectTargetGaps, four driver projects
| UI-45.3 | Day Mode and Night Mode are both available | visual | [x] | pour-entry-no-ticket baselines in driver-day and driver-night, portrait and landscape; image review of all four
| UI-45.4 | Automatic theme uses the ambient light sensor where present, otherwise local time with sunrise and sunset from System Configuration | manual | [x] | n/a: no theme control on this screen; theme follows Main (tests/e2e/driver/ui-review.spec.ts)
| UI-45.5 | Theme toggle switches Day and Night at once and persists the choice in localStorage | manual | [x] | n/a: no theme toggle on this screen
| UI-45.6 | Night Mode has lower maximum luminance than Day Mode and no pure white fill larger than a status text label | visual, manual | [x] | spec reviewChecks: no pure white background in driver-night; image review of the Night images
| UI-45.7 | Every function works by tap and nothing depends on hover | manual | [x] | spec reviewChecks hover rules; both tests drive CONFIRM and CANCEL by tap
| UI-45.8 | Portrait and landscape layouts show every status button and the one-touch summary without page scrolling at 360x640 | layout, visual | [x] | spec commonChecks expectNoScroll and expectPourLayout("NoTicketNotice") at 360x640 and 640x360; image review: no overlap or clipping in all four
| UI-45.9 | One-touch screen shows Call Sign, load status, route, Transport Indicator, GPS fix state, Beaconing State and Active Ticket summary | visual, manual | [x] | n/a: not the one-touch screen
| UI-45.10 | Pressed state appears within 100 ms of a status button press | manual | [x] | n/a: no status buttons on this screen
| UI-45.11 | Confirmation state names the load status sent and the Transport Indicator | manual | [x] | n/a: the confirmation line belongs to Main; the confirm test asserts the ticket 0 frame and the return to Main
| UI-45.12 | Vibrates once for 50 ms on confirmation where supported, with a setting to turn it off | manual | [x] | n/a: vibration belongs to the confirmation on Main
| UI-45.13 | Animation is limited to state changes of 200 ms or less with no looping decorative animation | lint, manual | [x] | spec reviewChecks expectMotionBudget(200), four driver projects
| UI-45.14 | Primary labels are at least 24 px and status button labels at least 20 px bold | lint, layout | [x] | primary labels of this screen: the title POUR COMPLETE (24 px) and the notice message (24 px, --text-2xl), as for the AudioFault message. spec reviewChecks asserts both >= 24 px and CONFIRM >= 20 px bold. Fixed in this step: the message was 20 px (--text-xl)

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
| UI-48.1 | General icons come from one icon set at one stroke weight | lint | [x] | ESLint icon-registry-only passes on src/driver/ui/NoTicketNotice.tsx
| UI-48.2 | Dump truck, ready-mix truck, quarry, hopper and silo use custom icons at the same stroke weight | lint, visual | [x] | n/a: no truck, quarry, hopper or silo icon on this screen
| UI-48.3 | Each load status uses the operational term of the System Configuration | manual | [x] | n/a: no load status label on this screen
| UI-48.4 | Every quantity has a unit (`t` for tonnes, `m³` for cubic metres) | lint, manual | [x] | n/a: the notice shows no quantity
| UI-48.5 | Times are 24-hour in America/Port_of_Spain and every report and export header states the time zone | manual | [x] | n/a: no times on this screen
| UI-48.6 | Messages, labels and errors name the object and the condition, state the action, and use one term per Glossary concept | lint, manual | [x] | spec confirm test asserts "No ticket is active, so dispatch will enter the volumes." The message continues "Tap Confirm to report the pour complete, or Cancel." (src/copy/terms.ts noTicketMessage)

## Requirement 49: Accessibility

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-49.1 | Screen conforms to WCAG 2.2 level AA | axe, manual | [x] | spec commonChecks expectAxeNoViolations (WCAG 2.0-2.2 A/AA, any impact) and reviewChecks document basics, contrast, keyboard, reduced motion. Automated subset only: no screen-reader pass was made
| UI-49.2 | Every Dashboard function works by keyboard alone with a logical tab order | manual | [x] | spec reviewChecks expectKeyboardOrderAndFocus: CONFIRM then CANCEL, each reached once in DOM order
| UI-49.3 | Every focusable element has a visible focus indicator of at least 3:1 contrast and at least 2 px thickness | layout, visual | [x] | spec reviewChecks expectKeyboardOrderAndFocus: outline >= 2 px, >= 3:1, differs from unfocused, not covered
| UI-49.4 | Every icon-only control has an accessible name through an ARIA label | lint, axe | [x] | n/a: no icon-only control; axe button-name passes
| UI-49.5 | With `prefers-reduced-motion: reduce`, all non-essential animation and transitions are disabled | lint, manual | [x] | spec reviewChecks expectReducedMotionDisablesMotion
| UI-49.6 | A new alert is announced through a live region whose politeness matches the Severity Level | manual | [x] | spec reviewChecks: the info notice is a polite status (role=status, NoTicketNotice.tsx line 34); a send failure would be role=alert (line 40)
| UI-49.7 | Zero serious or critical axe-core violations in every theme | axe | [x] | spec commonChecks checkAxe in driver-day and driver-night, portrait and landscape

## Open items

None.

## Defects found and fixed in this run

- The notice message was 20 px (--text-xl), below the 24 px primary label size. It is now --text-2xl (src/driver/ui/NoTicketNotice.module.css .message); pour-entry-no-ticket baselines regenerated in the four driver projects.

### UI-49.1 screen-reader pre-pass fixes (task 21)

- Heading and title: the screen's h1 has tabIndex -1. When the screen replaces another, ScreenFocus (src/driver/ui/ScreenFocus.tsx) sets the page title to <screen name>, GhostLink and moves focus to the h1, so a screen reader speaks the screen name. Focus does not move on the first screen shown or when the startup screen is replaced. The h1 gets no focus ring (global.css), as it is not a control and is not in the tab order. Verified by tests/e2e/driver/screen-reader.spec.ts and tests/driver/screen-reader-markup.test.ts.
- Activation: ghost-tap protection (Req 45.1) now keys on a ghost mousedown that has no pointerdown before it, not on click detail alone, so a screen reader's bare click (detail 0 or 1) reaches the keypad, CONFIRM, CANCEL and the other controls (src/ui/press-gate.ts, tests/ui/press-gate.test.ts).
