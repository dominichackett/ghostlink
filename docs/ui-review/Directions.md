# UI Review Checklist

One pass/fail item for each testable criterion of Requirements 42 to 49 (65 items). Source: `.kiro/specs/radio-kiro/requirements.md`, gate rules in Requirement 50.

## How to use

1. Copy this file to `docs/ui-review/<screen-id>.md`. The screen ids are in `src/design/screens.ts`.
2. Set `Date:` and `Reviewer:` in the record.
3. Change `[ ]` to `[x]` in the Pass column of each item the screen meets. Every item must be ticked. Mark an item that does not apply to the screen as `[x]` and add the reason after the table row's last column (for example `[x] n/a: no tables on this screen`).
4. Run `npm run check:ui-review`. It fails when a registered screen whose module file exists has no record or has an unticked item.

Verification methods: `lint` (ESLint or Stylelint rule), `axe` (axe-core in Playwright), `visual` (Playwright screenshots), `layout` (Playwright layout checks), `manual` (reviewer inspection, Style Guide at `/styleguide`).

Screen: Directions
Date: 2026-11-24
Reviewer: Kiro (automated checks, task 18.3 step 2)

## Requirement 42: Prohibited Template Patterns

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-42.1 | No purple, indigo or violet gradient background and no gradient-filled text | lint, visual | [x] | manual image review of directions-online.png and directions-offline.png (driver-day-portrait, driver-night-portrait, driver-night-landscape): flat surfaces, no gradient; no gradient value in src/driver/ui/Directions.module.css
| UI-42.2 | No backdrop blur or frosted-glass effect on any surface | lint, visual | [x] | manual image review of directions-online.png and directions-offline.png (driver-day-portrait, driver-night-portrait, driver-night-landscape): no blur or frosted surface; no backdrop-filter or filter in src/driver/ui/Directions.module.css
| UI-42.3 | No decorative blobs, orbs or mesh gradients | lint, visual | [x] | manual image review of directions-online.png and directions-offline.png (driver-day-portrait, driver-night-portrait, driver-night-landscape): no blobs, orbs or mesh gradients; no decorative pseudo-elements in src/driver/ui/Directions.module.css
| UI-42.4 | No emoji in icons, labels, buttons or messages | lint | [x] | lint: ESLint no-emoji passes on src/driver/ui; tests/e2e/driver/ticket-directions.spec.ts emoji scan of body text in every state, four driver projects
| UI-42.5 | No hero section, marketing-style landing page or greeting such as "Welcome back!" | manual | [x] | manual image review of directions-online.png and directions-offline.png (driver-day-portrait, driver-night-portrait, driver-night-landscape): the screen is a title, a destination, either the three links or the arrow with distance, bearing and ETA, and the status dock; no hero or greeting
| UI-42.6 | Corner radius is only 0, 2, 4 or 6 px, except a circular status lamp | lint | [x] | Stylelint and ESLint token rules pass on src/driver/ui/Directions.module.css (radius tokens only)
| UI-42.7 | Shadows come from the elevation tokens (blur at most 8 px) and appear only on overlays | lint, visual | [x] | manual image review of directions-online.png and directions-offline.png (driver-day-portrait, driver-night-portrait, driver-night-landscape): no shadows on the screen; src/driver/ui/Directions.module.css sets no box-shadow (the ALL STATUSES sheet uses the shared Dialog elevation, an overlay)
| UI-42.8 | No lorem ipsum, placeholder or generic stock copy | lint, manual | [x] | manual image review of directions-online.png and directions-offline.png (driver-day-portrait, driver-night-portrait, driver-night-landscape): real copy (DIRECTIONS, DISMISS, Destination, DISTANCE, BEARING, ETA, Open in, GOOGLE, APPLE, WAZE (directionsLabels in src/copy/terms.ts) and the messages of noCoordinatesMessage and directionsNoPositionMessage); ESLint no-placeholder-copy passes
| UI-42.9 | No sparkle icon and no generic "AI" icon | lint, manual | [x] | manual image review of directions-online.png and directions-offline.png (driver-day-portrait, driver-night-portrait, driver-night-landscape): only map-pin, arrow-up, satellite and severity-info icons from src/ui/icons/registry.ts; no sparkle or AI icon
| UI-42.10 | Dashboard main screen is a multi-panel console, not a centred single column | visual, layout | [x] | n/a: Dashboard main screen only
| UI-42.11 | All text renders in IBM Plex Sans or IBM Plex Mono, with no system-default font | lint, visual | [x] | manual image review of directions-online.png and directions-offline.png (driver-day-portrait, driver-night-portrait, driver-night-landscape): all text is IBM Plex Sans or Mono; tests/e2e/driver/ticket-directions.spec.ts expectPlexFontsOnly on body, four driver projects

## Requirement 43: Typography

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-43.1 | Fonts are served from the GhostLink server and no request goes to a third-party font service | lint, layout | [x] | tests/e2e/driver/ticket-directions.spec.ts asserts no request to any host but the GhostLink server (assertNone); fonts self-hosted
| UI-43.2 | Text font is IBM Plex Sans and monospace font is IBM Plex Mono, taken from the tokens | lint | [x] | ESLint and Stylelint token rules pass (no raw font families)
| UI-43.3 | Only the named sizes of the type scale are used | lint | [x] | Stylelint token rules pass (type scale tokens only)
| UI-43.4 | Every number (tonnage, volume, time, coordinate, speed, countdown, Ticket ID) uses a monospace or tabular-figure setting | lint, visual | [x] | tests/e2e/driver/ticket-directions.spec.ts numbers check (reviewChecks): every text node with a digit is monospace or tabular-nums, four driver projects. Fixed in 18.3 step 2: the revision r2 and the notes text (src/driver/ui/TicketView.module.css) and the message (src/driver/ui/CancelNotice.module.css) now set font-variant-numeric: tabular-nums
| UI-43.5 | Every Call Sign and every source, destination and load status code is monospace and uppercase | lint, visual | [x] | No call sign or load status code is shown outside the status buttons of the dock; ticket number, mix design and figures render through Num and Code (src/ui/Num.tsx, src/ui/Code.tsx, monospace); manual image review of directions-online.png and directions-offline.png (driver-day-portrait, driver-night-portrait, driver-night-landscape)
| UI-43.6 | Numbers in table columns are right-aligned | visual, manual | [x] | n/a: no tables on this screen

## Requirement 44: Color and Status Semantics

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-44.1 | Palette is graphite and steel greys plus exactly one brand accent | lint, manual | [x] | tests/e2e/driver/ticket-directions.spec.ts colour use scan (reviewChecks): every painted colour is a neutral grey, the Signal Lime accent or a status token, none translucent; four driver projects
| UI-44.2 | Status colours are used only for load status, Severity Level, `NO CONTACT`, hydration warning or expiry, Tonnage or Volume Review Alert, and Delivery State | manual | [x] | tests/e2e/driver/ticket-directions.spec.ts colour use scan: status colours only inside a status element; no status colour is used on this screen
| UI-44.3 | Each status, Severity Level and alert has a distinct icon shape and a text label in addition to colour | visual, manual | [x] | manual image review of directions-online.png and directions-offline.png (driver-day-portrait, driver-night-portrait, driver-night-landscape): no status is shown by colour alone; each status or warning has an icon shape and text
| UI-44.4 | Text contrast is at least 4.5:1 and non-text contrast at least 3:1 in every theme | axe, manual | [x] | tests/e2e/driver/ticket-directions.spec.ts contrast (expectAxeColorContrast, expectContrast): axe color-contrast zero violations, text >= 4.5:1, controls and icons >= 3:1; four driver projects
| UI-44.5 | Driver App primary text and button labels have contrast of at least 7:1 in Day Mode and Night Mode | axe, manual | [x] | tests/e2e/driver/ticket-directions.spec.ts contrast with primaryMin 7:1 in the online and offline state(s), Day and Night

## Requirement 45: Driver App In-Cab Design

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-45.1 | Status buttons are at least 64 by 64 px and every other touch target at least 48 by 48 px | layout | [x] | tests/e2e/driver/ticket-directions.spec.ts expectDriverTargets (every target >= 48 px) and expectDock (dock status buttons >= 64 px, ALL STATUSES 64 px high), four driver projects
| UI-45.2 | At least 12 px between adjacent touch targets | layout | [x] | tests/e2e/driver/ticket-directions.spec.ts expectTargetGaps and expectDock: dock targets >= 12 px apart; ALL STATUSES sheet buttons >= 12 px apart (fixed in 18.3 step 2: the sheet gap in src/driver/ui/AllStatusesSheet.module.css was 8 px)
| UI-45.3 | Day Mode and Night Mode are both available | visual | [x] | Both themes render: baselines exist for driver-day and driver-night in portrait and landscape (tests/e2e/__screenshots__/<project>/driver/ticket-directions.spec.ts/); manual image review of directions-online.png and directions-offline.png (driver-day-portrait, driver-night-portrait, driver-night-landscape)
| UI-45.4 | Automatic theme uses the ambient light sensor where present, otherwise local time with sunrise and sunset from System Configuration | manual | [x] | n/a: no theme control on this screen; the theme is document level and follows Main (tested in tests/e2e/driver/ui-review.spec.ts)
| UI-45.5 | Theme toggle switches Day and Night at once and persists the choice in localStorage | manual | [x] | n/a: no theme toggle on this screen (tested on Main and MenuSheet)
| UI-45.6 | Night Mode has lower maximum luminance than Day Mode and no pure white fill larger than a status text label | visual, manual | [x] | manual image review of directions-online.png and directions-offline.png (driver-day-portrait, driver-night-portrait, driver-night-landscape): Night is near-black with grey and lime fills, Day is light grey. tests/e2e/driver/ticket-directions.spec.ts asserts no element has a pure white background in driver-night
| UI-45.7 | Every function works by tap and nothing depends on hover | manual | [x] | tests/e2e/driver/ticket-directions.spec.ts hover rules: no :hover rule sets more than colour; every case is driven by tap
| UI-45.8 | Portrait and landscape layouts show every status button and the one-touch summary without page scrolling at 360x640 | layout, visual | [x] | tests/e2e/driver/ticket-directions.spec.ts expectNoScroll and expectLayout (parts inside the viewport, no overlap, <main> does not scroll) at 360x640 and 640x360, four driver projects. The page never scrolls; on TicketView at 640x360 the details region scrolls inside itself when the notes do not fit (open item below)
| UI-45.9 | One-touch screen shows Call Sign, load status, route, Transport Indicator, GPS fix state, Beaconing State and Active Ticket summary | visual, manual | [x] | n/a: not the one-touch screen
| UI-45.10 | Pressed state appears within 100 ms of a status button press | manual | [x] | n/a: the pressed state of a status button is tested on Main (tests/e2e/driver/ui-review.spec.ts pressed)
| UI-45.11 | Confirmation state names the load status sent and the Transport Indicator | manual | [x] | tests/e2e/driver/ticket-directions.spec.ts ALL STATUSES case: after a status is sent from the dock the line reads SENT: <status> / <transport>
| UI-45.12 | Vibrates once for 50 ms on confirmation where supported, with a setting to turn it off | manual | [x] | n/a: vibration belongs to the confirmation on Main (tested in tests/e2e/driver/ui-review.spec.ts)
| UI-45.13 | Animation is limited to state changes of 200 ms or less with no looping decorative animation | lint, manual | [x] | tests/e2e/driver/ticket-directions.spec.ts motion budget: every transition and animation is 200 ms or less, nothing loops; four driver projects
| UI-45.14 | Primary labels are at least 24 px and status button labels at least 20 px bold | lint, layout | [x] | tests/e2e/driver/ticket-directions.spec.ts primary labels (reviewChecks): the title DIRECTIONS, the destination name and, offline, the distance, bearing and ETA figures, all 24 px or more. Status button labels in the dock are 20 px bold. Four driver projects

Note on UI-45.14. A primary label is the text a driver reads first to identify the screen's subject or state. Captions, units, hints and secondary lines may be smaller. Status button labels are at least 20 px bold. The Driver App primary labels are:

- Main: the call sign in the header, the current load status in the status block, and the Active Ticket customer and job site.
- CallSignSelect: the call sign choices.
- AudioFault: the fault message.

Each later screen record must name its own primary labels in its UI-45.14 row.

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
| UI-48.1 | General icons come from one icon set at one stroke weight | lint | [x] | ESLint icon-registry-only passes on src/driver/ui/Directions.tsx
| UI-48.2 | Dump truck, ready-mix truck, quarry, hopper and silo use custom icons at the same stroke weight | lint, visual | [x] | n/a: the screen uses no truck, quarry, hopper or silo icon (the dock shows the status icons of Main)
| UI-48.3 | Each load status uses the operational term of the System Configuration | manual | [x] | The dock uses the status labels of the System Configuration (cfg.ui.statusLabels; tests/e2e/driver/ticket-directions.spec.ts asserts SENT: EN ROUTE); the screen has no other status label
| UI-48.4 | Every quantity has a unit (`t` for tonnes, `mÂ³` for cubic metres) | lint, manual | [x] | distance reads 29.4 km, bearing 26 deg and ETA UNAVAILABLE or N min (tests: Directions offline)
| UI-48.5 | Times are 24-hour in America/Port_of_Spain and every report and export header states the time zone | manual | [x] | the ETA is a duration in minutes; no clock time is shown
| UI-48.6 | Messages, labels and errors name the object and the condition, state the action, and use one term per Glossary concept | lint, manual | [x] | no coordinates: The selected destination has no coordinates. Directions are unavailable. Ask dispatch for the site location.; no fix: GPS has no fix, so directions cannot start. Wait for a GPS fix. Status buttons still work. (object, condition, action); copy in src/copy/terms.ts; ESLint no-placeholder-copy passes

## Requirement 49: Accessibility

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-49.1 | Screen conforms to WCAG 2.2 level AA | axe, manual | [x] | tests/e2e/driver/ticket-directions.spec.ts WCAG 2.2 AA: expectAxeNoViolations (wcag2a, wcag2aa, wcag21aa, wcag22aa, any impact), document basics, contrast, gaps, keyboard, reduced motion; four driver projects. Automated subset only: no screen-reader pass was made
| UI-49.2 | Every Dashboard function works by keyboard alone with a logical tab order | manual | [x] | tests/e2e/driver/ticket-directions.spec.ts keyboard: every control is reached once in DOM order (reading order in portrait) with a visible focus indicator
| UI-49.3 | Every focusable element has a visible focus indicator of at least 3:1 contrast and at least 2 px thickness | layout, visual | [x] | tests/e2e/driver/ticket-directions.spec.ts keyboard (expectKeyboardOrderAndFocus): each focused control has a solid outline >= 2 px and >= 3:1 contrast
| UI-49.4 | Every icon-only control has an accessible name through an ARIA label | lint, axe | [x] | ESLint icon-registry-only passes; icon-only controls carry aria-labels (the sheet close button, the bearing arrow role=img); axe button-name and role-img-alt pass in tests/e2e/driver/ticket-directions.spec.ts
| UI-49.5 | With `prefers-reduced-motion: reduce`, all non-essential animation and transitions are disabled | lint, manual | [x] | tests/e2e/driver/ticket-directions.spec.ts reduced motion: no element or pseudo-element has a transition or animation under reduce; four driver projects
| UI-49.6 | A new alert is announced through a live region whose politeness matches the Severity Level | manual | [x] | The dock line is a polite status and a failed send is an alert (src/driver/ui/StatusDock.tsx); the cancellation message is role=alert and the no-coordinates and no-fix messages are role=status (asserted in tests/e2e/driver/ticket-directions.spec.ts)
| UI-49.7 | Zero serious or critical axe-core violations in every theme | axe | [x] | tests/e2e/driver/ticket-directions.spec.ts checkAxe (WCAG 2.2 AA tags): zero serious or critical in driver-day and driver-night, portrait and landscape

## Open items

None that block a tick. Items marked n/a name the reason in their row. UI-49.1 covers the automated subset only (axe-core and the layout, contrast, keyboard and motion checks); no screen-reader pass was made.

## Defects found and fixed in this run

- Numbers in proportional figures (UI-43.4): the revision r2 and the notes text on TicketView and the message on CancelNotice. They now set font-variant-numeric: tabular-nums.
- ALL STATUSES sheet (shared by the dock on all three screens): the grid gap was 8 px (UI-45.2) and RETURNING broke mid-word (RETURNIN / G) in 146 px columns. The gap is 12 px and the grid reaches 12 px into the dialog padding, so a column is 158 px (portrait) or 160 px (landscape). expectNoMidWordBreaks in tests/e2e/driver/ticket-directions.spec.ts now fails on any word wider than its label.
- Dock in landscape: DUMPED AT HOPPER wrapped to three lines and overflowed its 64 px button in a 300 px dock column. The dock column of TicketView, Directions and CancelNotice is 340 px at 640x360.
- Main ticket card: the Directions button is now an icon button (src/ui/TicketCard.tsx, IconButton, aria-label DIRECTIONS) so the ticket text keeps its width. With the text button the card showed TICKET 1048... and ARI....

### UI-49.1 screen-reader pre-pass fixes (task 21)

- Heading and title: the screen's h1 has tabIndex -1. When the screen replaces another, ScreenFocus (src/driver/ui/ScreenFocus.tsx) sets the page title to <screen name>, GhostLink and moves focus to the h1, so a screen reader speaks the screen name. Focus does not move on the first screen shown or when the startup screen is replaced. The h1 gets no focus ring (global.css), as it is not a control and is not in the tab order. Verified by tests/e2e/driver/screen-reader.spec.ts and tests/driver/screen-reader-markup.test.ts.
- Activation: ghost-tap protection (Req 45.1) now keys on a ghost mousedown that has no pointerdown before it, not on click detail alone, so a screen reader's bare click (detail 0 or 1) reaches the keypad, CONFIRM, CANCEL and the other controls (src/ui/press-gate.ts, tests/ui/press-gate.test.ts).
- Status dock feedback: one polite ole=status region and one assertive ole=alert region, both always present, so a change of text is announced (StatusDock.tsx).
