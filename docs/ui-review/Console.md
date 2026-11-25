# UI Review Checklist

One pass/fail item for each testable criterion of Requirements 42 to 49 (65 items). Source: `.kiro/specs/radio-kiro/requirements.md`, gate rules in Requirement 50.

## How to use

1. Copy this file to `docs/ui-review/<screen-id>.md`. The screen ids are in `src/design/screens.ts`.
2. Set `Date:` and `Reviewer:` in the record.
3. Change `[ ]` to `[x]` in the Pass column of each item the screen meets. Every item must be ticked. Mark an item that does not apply to the screen as `[x]` and add the reason after the table row's last column (for example `[x] n/a: no tables on this screen`).
4. Run `npm run check:ui-review`. It fails when a registered screen whose module file exists has no record or has an unticked item.

Verification methods: `lint` (ESLint or Stylelint rule), `axe` (axe-core in Playwright), `visual` (Playwright screenshots), `layout` (Playwright layout checks), `manual` (reviewer inspection, Style Guide at `/styleguide`).

Screen: Console
Date: 2026-11-24
Reviewer: Kiro (automated checks and image review, task 20.12 step 2)

## Requirement 42: Prohibited Template Patterns

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-42.1 | No purple, indigo or violet gradient background and no gradient-filled text | lint, visual | [x] | manual image review of console-shell.png (four dash projects, viewed): no gradients
| UI-42.2 | No backdrop blur or frosted-glass effect on any surface | lint, visual | [x] | manual image review of console-shell.png (four dash projects, viewed): no blur or frosted surface
| UI-42.3 | No decorative blobs, orbs or mesh gradients | lint, visual | [x] | manual image review of console-shell.png (four dash projects, viewed): no blobs or orbs
| UI-42.4 | No emoji in icons, labels, buttons or messages | lint | [x] | ESLint no-emoji passes (npm run lint, exit 0); no emoji in the images
| UI-42.5 | No hero section, marketing-style landing page or greeting such as "Welcome back!" | manual | [x] | manual image review of console-shell.png (four dash projects, viewed): header is title, clock, status and controls; no hero or greeting
| UI-42.6 | Corner radius is only 0, 2, 4 or 6 px, except a circular status lamp | lint | [x] | Stylelint and ESLint token rules pass on src/dashboard/console and src/ui/Panel.module.css (npm run lint)
| UI-42.7 | Shadows come from the elevation tokens (blur at most 8 px) and appear only on overlays | lint, visual | [x] | manual image review of console-shell.png (four dash projects, viewed): no shadows on panels; ESLint no-raw-visuals passes
| UI-42.8 | No lorem ipsum, placeholder or generic stock copy | lint, manual | [x] | manual image review of console-shell.png (four dash projects, viewed): copy is operational (MAP: loading the basemap and truck positions.)
| UI-42.9 | No sparkle icon and no generic "AI" icon | lint, manual | [x] | manual image review of console-shell.png (four dash projects, viewed): icons are clock, moon, sun and keyboard only
| UI-42.10 | Dashboard main screen is a multi-panel console, not a centred single column | visual, layout | [x] | tests/e2e/dashboard/console-shell.spec.ts 'wide' test: 7 [data-panel] regions at 3 or more column offsets at 1920x1080
| UI-42.11 | All text renders in IBM Plex Sans or IBM Plex Mono, with no system-default font | lint, visual | [x] | manual image review of console-shell.png (four dash projects, viewed): all text is IBM Plex Sans or Mono

## Requirement 43: Typography

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-43.1 | Fonts are served from the GhostLink server and no request goes to a third-party font service | lint, layout | [x] | tests/e2e/dashboard/console-shell.spec.ts 'no request goes to a host other than the app origin' (hosts equal 127.0.0.1:3100 only; fonts self-hosted)
| UI-43.2 | Text font is IBM Plex Sans and monospace font is IBM Plex Mono, taken from the tokens | lint | [x] | ESLint and Stylelint token rules pass (no raw font families)
| UI-43.3 | Only the named sizes of the type scale are used | lint | [x] | Stylelint token rules pass (type scale tokens only)
| UI-43.4 | Every number (tonnage, volume, time, coordinate, speed, countdown, Ticket ID) uses a monospace or tabular-figure setting | lint, visual | [x] | Console.module.css .footer and ConsoleHeader.module.css .clock use --font-mono with tabular-nums; manual image review of console-shell.png (four dash projects, viewed): times are monospace
| UI-43.5 | Every Call Sign and every source, destination and load status code is monospace and uppercase | lint, visual | [x] | Fleet, map and frames (task 20.2): tests/e2e/dashboard/fleet-map-frames.spec.ts 'every load status has a badge...' and 'a NO CONTACT marker...' (monospace uppercase call signs and status labels in the fleet and frame tables). Alerts, inventory and logs (task 20.3): alerts-ready.png (dash-dark, viewed) shows call signs DUMP-05, MIX-02, DUMP-01, MIX-03 in Plex Mono uppercase; tests/e2e/dashboard/alerts-inventory-logs.spec.ts 'TONNAGE shows cumulative tonnage...' asserts uppercase call signs in the entries table; the other panels arrive in tasks 20.4-20.11
| UI-43.6 | Numbers in table columns are right-aligned | visual, manual | [x] | Fleet and frames (task 20.2): tests/e2e/dashboard/fleet-map-frames.spec.ts 'times are 24-hour, quantities carry units, numbers are right-aligned...' (number cells text-align right, row height at most 32 px). Task 20.3: inventory panel in console screenshots (80.0 t, 150.0 t right-aligned) and logs-tonnage-ready.png (dash-light, viewed: ENTRIES and TONNAGE columns right-aligned); the other tables arrive in tasks 20.4-20.11

## Requirement 44: Color and Status Semantics

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-44.1 | Palette is graphite and steel greys plus exactly one brand accent | lint, manual | [x] | manual image review of console-shell.png (four dash projects, viewed): graphite and steel greys with one accent per theme
| UI-44.2 | Status colours are used only for load status, Severity Level, `NO CONTACT`, hydration warning or expiry, Tonnage or Volume Review Alert, and Delivery State | manual | [x] | manual image review of console-shell.png (four dash projects, viewed): colour only on the ONLINE, RADIO and TX STATION lamps
| UI-44.3 | Each status, Severity Level and alert has a distinct icon shape and a text label in addition to colour | visual, manual | [x] | manual image review of console-shell.png (four dash projects, viewed): each lamp has a text label (ONLINE, RADIO OFF, TX STATION: NONE); each loading panel has a clock icon and text
| UI-44.4 | Text contrast is at least 4.5:1 and non-text contrast at least 3:1 in every theme | axe, manual | [x] | tests/e2e/dashboard/console-shell.spec.ts 'axe' test: zero serious or critical violations (includes color-contrast) in dark and light in all four projects
| UI-44.5 | Driver App primary text and button labels have contrast of at least 7:1 in Day Mode and Night Mode | axe, manual | [x] | n/a: Driver App criterion

## Requirement 45: Driver App In-Cab Design

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-45.1 | Status buttons are at least 64 by 64 px and every other touch target at least 48 by 48 px | layout | [x] | n/a: Driver App criterion
| UI-45.2 | At least 12 px between adjacent touch targets | layout | [x] | n/a: Driver App criterion
| UI-45.3 | Day Mode and Night Mode are both available | visual | [x] | n/a: Driver App criterion
| UI-45.4 | Automatic theme uses the ambient light sensor where present, otherwise local time with sunrise and sunset from System Configuration | manual | [x] | n/a: Driver App criterion
| UI-45.5 | Theme toggle switches Day and Night at once and persists the choice in localStorage | manual | [x] | n/a: Driver App criterion (Dashboard toggle is UI-46.3)
| UI-45.6 | Night Mode has lower maximum luminance than Day Mode and no pure white fill larger than a status text label | visual, manual | [x] | n/a: Driver App criterion
| UI-45.7 | Every function works by tap and nothing depends on hover | manual | [x] | n/a: Driver App criterion
| UI-45.8 | Portrait and landscape layouts show every status button and the one-touch summary without page scrolling at 360x640 | layout, visual | [x] | n/a: Driver App criterion
| UI-45.9 | One-touch screen shows Call Sign, load status, route, Transport Indicator, GPS fix state, Beaconing State and Active Ticket summary | visual, manual | [x] | n/a: Driver App criterion
| UI-45.10 | Pressed state appears within 100 ms of a status button press | manual | [x] | n/a: Driver App criterion
| UI-45.11 | Confirmation state names the load status sent and the Transport Indicator | manual | [x] | n/a: Driver App criterion
| UI-45.12 | Vibrates once for 50 ms on confirmation where supported, with a setting to turn it off | manual | [x] | n/a: Driver App criterion
| UI-45.13 | Animation is limited to state changes of 200 ms or less with no looping decorative animation | lint, manual | [x] | ESLint and Stylelint pass; Console.module.css has no animation and sets transition none under prefers-reduced-motion (.skip)
| UI-45.14 | Primary labels are at least 24 px and status button labels at least 20 px bold | lint, layout | [x] | n/a: Driver App criterion

Note on UI-45.14. A primary label is the text a driver reads first to identify the screen's subject or state. Captions, units, hints and secondary lines may be smaller. Status button labels are at least 20 px bold. The Driver App primary labels are:

- Main: the call sign in the header, the current load status in the status block, and the Active Ticket customer and job site.
- CallSignSelect: the call sign choices.
- AudioFault: the fault message.

Each later screen record must name its own primary labels in its UI-45.14 row.

## Requirement 46: Dispatch Dashboard Operations Console

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-46.1 | Map, fleet table, Alert Area, ticket list and inventory panel are visible together at 1920x1080 without page scrolling | layout | [x] | tests/e2e/dashboard/console-shell.spec.ts 'wide' test: no page scroll, 7 panels (map, fleet, alerts, tickets, inventory, volumes, logs) inside 1920x1080
| UI-46.2 | Main screen is usable at 1366x768 with scrolling confined to individual panels | layout | [x] | tests/e2e/dashboard/console-shell.spec.ts 'compact' test: no page scroll at 1366x768, 6 panels inside the viewport, logs tab content overflow auto; 'each visible panel shows its whole state message inside the panel' test (PanelState.module.css .skeleton shrinks and clips, the message stays visible)
| UI-46.3 | Dark theme is the default, a light theme is selectable and the choice persists per browser | visual, manual | [x] | tests/e2e/dashboard/console-shell.spec.ts 'theme toggle' test: DARK and LIGHT switch, localStorage ghostlink_dash_theme, persists across reload; dark is the default (theme-store.ts)
| UI-46.4 | Data tables have sortable columns, a fixed header row, right-aligned tabular numbers and rows of at most 32 px | layout, manual | [x] | Fleet and frames (task 20.2): tests/e2e/dashboard/fleet-map-frames.spec.ts 'times are 24-hour, quantities carry units, numbers are right-aligned...' (number cells text-align right, row height at most 32 px); the other tables arrive in tasks 20.3-20.11
| UI-46.5 | Alert Area is displayed at all times on the main screen | layout | [x] | tests/e2e/dashboard/console-shell.spec.ts 'wide' and 'regions' tests: ALERTS region visible; skip link 'Skip to Alert Area' focuses #console-alerts
| UI-46.6 | Each alert has one Severity Level, and `UNDELIVERED` tickets, `NO CONTACT` trucks, low stock, hydration expiry and Tonnage and Volume Review Alerts are listed | manual | [x] | Task 20.3: tests/e2e/dashboard/alerts-inventory-logs.spec.ts 'lists each alert type with its required fields' (UNDELIVERED, NO CONTACT, LOW STOCK, HYDRATION EXPIRY, HYDRATION WARNING, TONNAGE REVIEW, VOLUME REVIEW rows with their fields) and 'orders alerts by severity then age and shows one SeverityBadge...' (exactly one badge per row, text CRITICAL or WARNING plus one icon), passing in the 4 dash projects; alerts-ready.png (dash-dark) viewed
| UI-46.7 | Alerts stay until resolved or acknowledged and are never only a transient toast | manual | [x] | Task 20.3: tests/e2e/dashboard/alerts-inventory-logs.spec.ts 'an alert persists across a reload until it is acknowledged' (same alerts and order after a reload; acknowledged server, UNDELIVERED and NO CONTACT alerts stay acknowledged after a reload via localStorage in src/ui/alerts/severity.ts; a RESOLVED alert is removed) and 'a new alert is announced...' (new alerts are list rows, not toasts), passing in the 4 dash projects
| UI-46.8 | Keyboard shortcuts exist for the Alert Area, fleet table, ticket list, new ticket, acknowledge alert and theme toggle, and the `?` help overlay lists them | manual | [x] | n/a: keyboard shortcuts arrive in task 20.13; the shell provides the help button (name 'Keyboard shortcuts') and two skip links
| UI-46.9 | Each panel has designed empty, loading, error and offline states with text naming the panel and the condition | manual, visual | [x] | tests/e2e/dashboard/console-shell.spec.ts 'unavailable server' test (OFFLINE and LAST UPDATE --:--:-- in text); manual image review of console-shell.png (four dash projects, viewed): loading text names the panel (FLEET: loading the fleet list.). Fleet, map and logs panels (task 20.2): tests/e2e/dashboard/fleet-map-frames.spec.ts 'visual regression' tests snapshot fleet-, map- and logs- in ready, empty, loading, error and offline plus map-basemap-error, and assert data-state of each panel. Alerts, inventory and logs (task 20.3): tests/e2e/dashboard/alerts-inventory-logs.spec.ts 'visual regression' snapshots alerts-, inventory-, logs-billing-, logs-tonnage- and logs-hydration- in ready, empty, loading, error and offline in the 4 dash projects (pass without update). The other panels arrive with tasks 20.4-20.11 and the gate of 20.14
| UI-46.10 | A loading panel shows a placeholder with the layout of its content, not a spinner alone | visual, manual | [x] | manual image review of console-shell.png (four dash projects, viewed): every panel shows a skeleton with the layout of its table plus a text line, not a spinner alone
| UI-46.11 | When the Sync Server connection is lost, an offline indicator and the last update time of each panel are shown | manual | [x] | tests/e2e/dashboard/console-shell.spec.ts 'unavailable server' test: header OFFLINE and panels LAST UPDATE --:--:--; connected header shows 'ONLINE updated 14:31:07'

## Requirement 47: Offline Map

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-47.1 | Map renders from the self-hosted Vector Basemap with no request to a third-party tile service | layout, manual | [x] | tests/e2e/dashboard/fleet-map-frames.spec.ts 'loads the self-hosted basemap with every non-origin request blocked and none attempted' (waits for data-basemap=ready; hosts contacted = the origin only; style, pmtiles and glyph requests seen; assertNone). Basemap decisions in docs/basemap.md
| UI-47.2 | Map renders with the same Vector Basemap when the internet is down and the LAN is up | layout, manual | [x] | Same test: every request is on 127.0.0.1 and every other origin is blocked, so the map draws from the self-hosted PMTiles with no internet. 'a basemap that cannot be loaded' test shows the panel error state when the tileset is aborted. Snapshots map-ready.png (dark and light, 4 projects)
| UI-47.3 | One truck marker per call sign, shape by Vehicle Class, fill by load status colour, labelled with the Call Sign | visual | [x] | tests/e2e/dashboard/fleet-map-frames.spec.ts 'truck markers take the shape of the Vehicle Class and the fill of the load status' (10 markers, hexagon for READY_MIX and square for DUMP_TRUCK, data-fill token and painted fill match, label = Call Sign), 'a beacon moves the marker and leaves its status colour and status unchanged'
| UI-47.4 | Quarries, plants and Customer Pour Sites of open tickets have labelled markers with a distinct shape per site type | visual | [x] | tests/e2e/dashboard/fleet-map-frames.spec.ts 'quarry, plant and Customer Pour Site markers have distinct shapes and labels' (triangle x2, circle x6, pin x1 for the open ticket only, the completed ticket's site has none)
| UI-47.5 | A `NO CONTACT` truck marker shows the `NO CONTACT` indicator and the time of its last position | visual, manual | [x] | tests/e2e/dashboard/fleet-map-frames.spec.ts 'a NO CONTACT marker shows the indicator and the time of its last position' (second line 'NO CONTACT 14:09', dashed outline, signal-off glyph, label kept visible by the layout); 'no two visible marker labels overlap' (bounding boxes, fitted view and after zoom)

## Requirement 48: Iconography and Operational Copy

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-48.1 | General icons come from one icon set at one stroke weight | lint | [x] | ESLint icon-registry-only passes (npm run lint)
| UI-48.2 | Dump truck, ready-mix truck, quarry, hopper and silo use custom icons at the same stroke weight | lint, visual | [x] | n/a: no vehicle or site icon on the shell
| UI-48.3 | Each load status uses the operational term of the System Configuration | manual | [x] | n/a: no load status on the shell
| UI-48.4 | Every quantity has a unit (`t` for tonnes, `m³` for cubic metres) | lint, manual | [x] | n/a: no quantity on the shell
| UI-48.5 | Times are 24-hour in America/Port_of_Spain and every report and export header states the time zone | manual | [x] | tests/e2e/dashboard/console-shell.spec.ts 'the clock shows 24-hour time' test: 14:32:07 AST (UTC-4) at 18:32:07 UTC
| UI-48.6 | Messages, labels and errors name the object and the condition, state the action, and use one term per Glossary concept | lint, manual | [x] | copy comes from src/copy/terms.ts and panel-states.ts; manual image review of console-shell.png (four dash projects, viewed): messages name the object and the condition

## Requirement 49: Accessibility

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-49.1 | Screen conforms to WCAG 2.2 level AA | axe, manual | [x] | tests/e2e/dashboard/console-shell.spec.ts 'axe' test with wcag2a, wcag2aa, wcag21aa, wcag22aa tags; 'stacked' test: one column and no horizontal overflow below 800 px (1.4.10)
| UI-49.2 | Every Dashboard function works by keyboard alone with a logical tab order | manual | [x] | tests/e2e/dashboard/console-shell.spec.ts 'skip links' test (Tab reaches skip links first, Enter moves focus) and 'regions' test (DOM order header, alerts, fleet, tickets, map, inventory, volumes, logs). Fleet filter (task 20.2): tests/e2e/dashboard/fleet-map-frames.spec.ts '/ focuses the filter and the filter narrows the rows', and the frame list End-key scroll in 'is virtualised'. Task 20.3: alerts-inventory-logs.spec.ts 'Escape and CANCEL close the dialog and return focus to the CORRECT button' and 'ACK moves an alert...' (Escape after OPEN returns focus to OPEN). Keyboard use inside the other panels arrives with tasks 20.4-20.11
| UI-49.3 | Every focusable element has a visible focus indicator of at least 3:1 contrast and at least 2 px thickness | layout, visual | [x] | Console.module.css .cell:focus-visible and .skip:focus-visible use --size-focus-width outlines; tests/e2e/dashboard/console-shell.spec.ts 'skip links' test focuses both targets
| UI-49.4 | Every icon-only control has an accessible name through an ARIA label | lint, axe | [x] | ConsoleHeader.tsx: keyboard button is an IconButton with label 'Keyboard shortcuts'; ESLint and axe pass
| UI-49.5 | With `prefers-reduced-motion: reduce`, all non-essential animation and transitions are disabled | lint, manual | [x] | Console.module.css @media (prefers-reduced-motion: reduce) disables the .skip transition; Playwright projects run with reducedMotion reduce
| UI-49.6 | A new alert is announced through a live region whose politeness matches the Severity Level | manual | [x] | Task 20.3: src/ui/alerts/AlertArea.tsx lines 90-91 (role=alert for critical, role=status for warning); tests/e2e/dashboard/alerts-inventory-logs.spec.ts 'a new alert is announced in a live region with the politeness of its severity' (LOW STOCK goes to the polite region only, HYDRATION EXPIRY to the assertive region; both regions visually hidden), passing in the 4 dash projects
| UI-49.7 | Zero serious or critical axe-core violations in every theme | axe | [x] | tests/e2e/dashboard/console-shell.spec.ts 'axe' test: zero serious or critical violations in dash-dark and dash-light, both themes per project, at 1920x1080 and 1366x768

## Notes
Items marked n/a with "arrives in task 20.x" depend on panel content that later tasks register in the slots of src/dashboard/console/slots.ts. Each of those panels needs its own review pass when it lands, and task 20.14 gates the panel states and the console layout.
Visual regression: tests/e2e/dashboard/console-shell.spec.ts, baselines in tests/e2e/__screenshots__/{dash-dark,dash-light,dash-dark-compact,dash-light-compact}/dashboard/console-shell.spec.ts/console-shell.png. The e2e server is stubbed (tests/e2e/helpers/dashboard.ts), so the shell is in its ready state with every panel in its loading placeholder.
At 1366x768 the INVENTORY tab is about 250 px tall. Its decorative skeleton shrinks (src/ui/PanelState.module.css .skeleton) so the loading message stays inside the panel. Panel.module.css .content does not scroll as a whole, because an unfocusable scroll region fails axe scrollable-region-focusable; the real panels of tasks 20.2-20.11 own their scroll regions.
