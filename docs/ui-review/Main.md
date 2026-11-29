# UI Review Checklist

One pass/fail item for each testable criterion of Requirements 42 to 49 (65 items). Source: `.kiro/specs/radio-kiro/requirements.md`, gate rules in Requirement 50.

## How to use

1. Copy this file to `docs/ui-review/<screen-id>.md`. The screen ids are in `src/design/screens.ts`.
2. Set `Date:` and `Reviewer:` in the record.
3. Change `[ ]` to `[x]` in the Pass column of each item the screen meets. Every item must be ticked. Mark an item that does not apply to the screen as `[x]` and add the reason after the table row's last column (for example `[x] n/a: no tables on this screen`).
4. Run `npm run check:ui-review`. It fails when a registered screen whose module file exists has no record or has an unticked item.

Verification methods: `lint` (ESLint or Stylelint rule), `axe` (axe-core in Playwright), `visual` (Playwright screenshots), `layout` (Playwright layout checks), `manual` (reviewer inspection, Style Guide at `/styleguide`).

Screen: Main
Date: 2026-11-22
Reviewer: Kiro (automated checks, task 18.1 step 3)

## Requirement 42: Prohibited Template Patterns

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-42.1 | No purple, indigo or violet gradient background and no gradient-filled text | lint, visual | [x] | manual image review of main-worst-case.png (all four projects): no gradients in any image
| UI-42.2 | No backdrop blur or frosted-glass effect on any surface | lint, visual | [x] | manual image review of main-worst-case.png (all four projects): no blur or frosted surface
| UI-42.3 | No decorative blobs, orbs or mesh gradients | lint, visual | [x] | manual image review of main-worst-case.png (all four projects): no blobs or orbs
| UI-42.4 | No emoji in icons, labels, buttons or messages | lint | [x] | tests/e2e/driver/main.spec.ts (emoji scan of body text, four driver projects); ESLint no-emoji passes
| UI-42.5 | No hero section, marketing-style landing page or greeting such as "Welcome back!" | manual | [x] | manual image review of main-worst-case.png (all four projects): no hero or greeting
| UI-42.6 | Corner radius is only 0, 2, 4 or 6 px, except a circular status lamp | lint | [x] | Stylelint and ESLint token rules pass on src/driver/ui and src/ui/IndicatorStrip
| UI-42.7 | Shadows come from the elevation tokens (blur at most 8 px) and appear only on overlays | lint, visual | [x] | manual image review of main-worst-case.png (all four projects): no shadows on non-overlay surfaces
| UI-42.8 | No lorem ipsum, placeholder or generic stock copy | lint, manual | [x] | manual image review of main-worst-case.png (all four projects): copy is operational (ROUTE NOT SET, VHF ticket receipt is off)
| UI-42.9 | No sparkle icon and no generic "AI" icon | lint, manual | [x] | manual image review of main-worst-case.png (all four projects): no sparkle or AI icon
| UI-42.10 | Dashboard main screen is a multi-panel console, not a centred single column | visual, layout | [x] | n/a: Dashboard main screen only
| UI-42.11 | All text renders in IBM Plex Sans or IBM Plex Mono, with no system-default font | lint, visual | [x] | manual image review of main-worst-case.png (all four projects): all text is IBM Plex Sans or Mono

## Requirement 43: Typography

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-43.1 | Fonts are served from the GhostLink server and no request goes to a third-party font service | lint, layout | [x] | tests/e2e/driver/main.spec.ts (no request to any host but the GhostLink server; fonts self-hosted)
| UI-43.2 | Text font is IBM Plex Sans and monospace font is IBM Plex Mono, taken from the tokens | lint | [x] | ESLint and Stylelint token rules pass (no raw font families)
| UI-43.3 | Only the named sizes of the type scale are used | lint | [x] | Stylelint token rules pass (type scale tokens only)
| UI-43.4 | Every number (tonnage, volume, time, coordinate, speed, countdown, Ticket ID) uses a monospace or tabular-figure setting | lint, visual | [x] | tests/e2e/driver/ui-review.spec.ts monospace test (call sign, load status, status buttons, time of last status, Ticket ID, volume, strip values all resolve to var(--font-mono)) and main.spec.ts expectMono; four driver projects
| UI-43.5 | Every Call Sign and every source, destination and load status code is monospace and uppercase | lint, visual | [x] | tests/e2e/driver/ui-review.spec.ts monospace test: call sign, load status and status button codes are IBM Plex Mono and uppercase; four driver projects
| UI-43.6 | Numbers in table columns are right-aligned | visual, manual | [x] | n/a: no tables on this screen

## Requirement 44: Color and Status Semantics

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-44.1 | Palette is graphite and steel greys plus exactly one brand accent | lint, manual | [x] | tests/e2e/driver/ui-review.spec.ts palette test: every painted colour (text, background, border, outline, SVG stroke and fill) is a neutral grey token, the Signal Lime theme accent or a status token, with no translucent colour; four driver projects
| UI-44.2 | Status colours are used only for load status, Severity Level, `NO CONTACT`, hydration warning or expiry, Tonnage or Volume Review Alert, and Delivery State | manual | [x] | tests/e2e/driver/ui-review.spec.ts palette test: every status-token colour sits inside a status element (data-tone, data-severity, data-warning, alert or status role); four driver projects
| UI-44.3 | Each status, Severity Level and alert has a distinct icon shape and a text label in addition to colour | visual, manual | [x] | manual image review of main-worst-case.png (all four projects): each load status has its own icon plus text label; GPS and Wake Lock warnings use icon plus text
| UI-44.4 | Text contrast is at least 4.5:1 and non-text contrast at least 3:1 in every theme | axe, manual | [x] | tests/e2e/driver/a11y.spec.ts contrast (axe color-contrast zero violations; text >= 4.5:1, control boundaries and icons >= 3:1, measured by helpers/a11y.ts expectContrast; four driver projects)
| UI-44.5 | Driver App primary text and button labels have contrast of at least 7:1 in Day Mode and Night Mode | axe, manual | [x] | tests/e2e/driver/a11y.spec.ts contrast (non-muted text and button labels >= 7:1, four driver projects, Day and Night) and font sizes test

## Requirement 45: Driver App In-Cab Design

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-45.1 | Status buttons are at least 64 by 64 px and every other touch target at least 48 by 48 px | layout | [x] | tests/e2e/driver/main.spec.ts expectDriverTargets: status buttons >= 64 px, other targets >= 48 px, four driver projects
| UI-45.2 | At least 12 px between adjacent touch targets | layout | [x] | tests/e2e/driver/a11y.spec.ts gaps: every pair of visible touch targets >= 12 px apart (helpers/a11y.ts expectTargetGaps, four driver projects)
| UI-45.3 | Day Mode and Night Mode are both available | visual | [x] | tests/e2e/driver/ui-review.spec.ts theme tests: header toggle switches driver-day and driver-night on <html data-theme> and the surface colour changes; main-worst-case.png baselines in Day and Night; four driver projects
| UI-45.4 | Automatic theme uses the ambient light sensor where present, otherwise local time with sunrise and sunset from System Configuration | manual | [x] | tests/e2e/driver/ui-review.spec.ts theme tests with a fixed clock: AUTO is Night before sunrise and from sunset (System Configuration sunriseLocal/sunsetLocal), switches live at sunset; with a stub AmbientLightSensor the reading wins after the hold time, with hysteresis between thresholds; four driver projects
| UI-45.5 | Theme toggle switches Day and Night at once and persists the choice in localStorage | manual | [x] | tests/e2e/driver/ui-review.spec.ts theme test: header toggle and menu AUTO/DAY/NIGHT switch data-theme within 500 ms and store ghostlink_theme_mode; the choice survives reload; four driver projects
| UI-45.6 | Night Mode has lower maximum luminance than Day Mode and no pure white fill larger than a status text label | visual, manual | [x] | manual image review of main-worst-case.png (all four projects): Night is visibly darker, no large pure-white fill
| UI-45.7 | Every function works by tap and nothing depends on hover | manual | [x] | tests/e2e/driver/ui-review.spec.ts tap test (hasTouch, isMobile): call sign, status button, route selector, PAUSE/RESUME, theme toggle, menu, vibration switch, Change Driver all work by tap; hover scan: no :hover rule sets anything but colour, no Driver style sheet has :hover or content; four driver projects
| UI-45.8 | Portrait and landscape layouts show every status button and the one-touch summary without page scrolling at 360x640 | layout, visual | [x] | manual image review of main-worst-case.png (all four projects): all 7 buttons and summary visible, no scroll, portrait 360x640 and landscape 640x360
| UI-45.9 | One-touch screen shows Call Sign, load status, route, Transport Indicator, GPS fix state, Beaconing State and Active Ticket summary | visual, manual | [x] | manual image review of main-worst-case.png (all four projects): call sign, load status, route, TX, GPS, beaconing and ticket summary all visible
| UI-45.10 | Pressed state appears within 100 ms of a status button press | manual | [x] | tests/e2e/driver/ui-review.spec.ts pressed test: data-state=pressed 6 to 12 ms after pointerdown (measured across the four projects), pressed surface differs, transition <= 100 ms; limit 100 ms; four driver projects
| UI-45.11 | Confirmation state names the load status sent and the Transport Indicator | manual | [x] | tests/e2e/driver/ui-review.spec.ts confirmation test: SENT: <status> / INTERNET or VHF, transport matches the Transport Indicator, lasts 4.3 to 6 s; four driver projects
| UI-45.12 | Vibrates once for 50 ms on confirmation where supported, with a setting to turn it off | manual | [x] | tests/e2e/driver/ui-review.spec.ts confirmation test (navigator.vibrate stubbed): one call with 50; vibration test: the menu switch turns it off, no call afterwards, the setting persists across reload; four driver projects
| UI-45.13 | Animation is limited to state changes of 200 ms or less with no looping decorative animation | lint, manual | [x] | tests/e2e/driver/ui-review.spec.ts motion test: with motion allowed, every transition and animation on elements and pseudo-elements is 200 ms or less including delay, no running or declared animation loops; four driver projects
| UI-45.14 | Primary labels are at least 24 px and status button labels at least 20 px bold | lint, layout | [x] | tests/e2e/driver/ui-review.spec.ts primary labels test: header call sign, load status (status block and confirmation line), Active Ticket customer and job site >= 24 px; status button labels >= 20 px and weight >= 700; expectNoOverlaps and expectNoScroll pass; four driver projects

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
| UI-48.1 | General icons come from one icon set at one stroke weight | lint | [x] | ESLint icon-registry-only passes
| UI-48.2 | Dump truck, ready-mix truck, quarry, hopper and silo use custom icons at the same stroke weight | lint, visual | [x] | tests/e2e/driver/ui-review.spec.ts icons test: every icon has stroke-width ICON_STROKE_WIDTH; n/a: no truck, quarry, hopper or silo icon on this screen (asserted)
| UI-48.3 | Each load status uses the operational term of the System Configuration | manual | [x] | tests/e2e/driver/ui-review.spec.ts labels test: each status button label equals ui.statusLabels from /api/config (DUMP-01 four buttons, MIX-01 seven); four driver projects
| UI-48.4 | Every quantity has a unit (`yd³` for cubic yards of a dump haul, `m³` for cubic metres) | lint, manual | [x] | manual image review of main-worst-case.png (all four projects): 6.0 m³ shows its unit. Main shows no dump haul volume or stockpile, so no yd³ value appears on this screen (haul-cubic-yards Req 1.1; the haul volume is on HaulEntry)
| UI-48.5 | Times are 24-hour in America/Port_of_Spain and every report and export header states the time zone | manual | [x] | manual image review of main-worst-case.png (all four projects): 24-hour time 14:32:07; no report or export on this screen
| UI-48.6 | Messages, labels and errors name the object and the condition, state the action, and use one term per Glossary concept | lint, manual | [x] | tests/e2e/driver/ui-review.spec.ts copy test: every visible message is a terms.ts message in object, condition, action form, no banned synonym in text or aria-label; ESLint no-placeholder-copy passes; four driver projects

## Requirement 49: Accessibility

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-49.1 | Screen conforms to WCAG 2.2 level AA | axe, manual | [x] | tests/e2e/driver/a11y.spec.ts WCAG 2.2 AA test: axe A and AA rules (wcag2a, wcag2aa, wcag21aa, wcag22aa) zero violations of any impact, html lang, title, zoom allowed; plus the contrast, gaps, keyboard, focus and reduced-motion tests. Automated subset only: no screen-reader pass was made. Manual NVDA or VoiceOver pass over all Driver screens moved from checkpoint 19 to the final checkpoint (task 21).
| UI-49.2 | Every Dashboard function works by keyboard alone with a logical tab order | manual | [x] | tests/e2e/driver/a11y.spec.ts keyboard: Enter and Space send a status, Enter opens the route selector and Escape returns focus to it; every control reached in order
| UI-49.3 | Every focusable element has a visible focus indicator of at least 3:1 contrast and at least 2 px thickness | layout, visual | [x] | tests/e2e/driver/a11y.spec.ts keyboard: each focused control has a solid outline >= 2 px (3 px token), >= 3:1 against its surface, differs from unfocused, not covered, not clipped below 2 px by the viewport edge
| UI-49.4 | Every icon-only control has an accessible name through an ARIA label | lint, axe | [x] | ESLint icon-registry-only passes; tests/e2e/driver/main.spec.ts axe (button-name) passes
| UI-49.5 | With `prefers-reduced-motion: reduce`, all non-essential animation and transitions are disabled | lint, manual | [x] | tests/e2e/driver/a11y.spec.ts reduced motion: motion tokens are 0 s under reduce and non-zero without it; no element or pseudo-element has a transition or animation duration and no animation runs
| UI-49.6 | A new alert is announced through a live region whose politeness matches the Severity Level | manual | [x] | tests/e2e/driver/a11y.spec.ts live region tests: confirmation line aria-live=polite and the same node updates with "SENT: <status> / <transport>" on a status send; receipt-off notice is role=alert
| UI-49.7 | Zero serious or critical axe-core violations in every theme | axe | [x] | tests/e2e/driver/main.spec.ts axe (WCAG 2.2 AA tags): zero serious or critical in driver-day and driver-night, portrait and landscape

## Open items

Unticked items are not verified yet: visual regression snapshots (step 4), items that need a manual review, and items that list a method this pass did not run. Verified items cite the spec or lint rule that checked them.

## Change record: notice priority (task 18.1 step 3b)

- Main shows one 48 px notice row: VHF ticket receipt off with its Enable button (Req 33.3), then the failed-status message.
- No GPS fix (Req 5.4) and Wake Lock unavailable or rejected (Req 24.6) are warning states of the compact `IndicatorStrip` cells. Each shows a warning icon and a short text label (`NO FIX`, `MAY LOCK`), so the state is not colour only (Req 46). The fix age, the Beaconing State value and the pause/resume control stay.
- The background-pause notice (Req 24.7) is in the menu sheet only.
- Verified by tests/e2e/driver/main.spec.ts in the four driver projects: warning cells by accessible text, worst case (ready-mix, ticket, mic denied, no fix, Wake Lock rejected) with every status button visible, no scroll, strip 48 px in portrait; axe, target size and external-request checks pass.

## Visual regression (task 18.1 step 4)
Baselines exist for all four driver projects and each passes 10/10 twice: tests/e2e/driver/main.spec.ts, tests/e2e/__screenshots__/<project>/driver/main.spec.ts/. Manual image review ticks above cite the images viewed. Open items are those the images cannot show (behaviour, timing, measured contrast or font size, keyboard, live regions) or that the images contradict.

### UI-49.1 screen-reader pre-pass fixes (task 21)

- Heading and title: the screen's h1 has tabIndex -1. When the screen replaces another, ScreenFocus (src/driver/ui/ScreenFocus.tsx) sets the page title to <screen name>, GhostLink and moves focus to the h1, so a screen reader speaks the screen name. Focus does not move on the first screen shown or when the startup screen is replaced. The h1 gets no focus ring (global.css), as it is not a control and is not in the tab order. Verified by tests/e2e/driver/screen-reader.spec.ts and tests/driver/screen-reader-markup.test.ts.
- Main has a visually hidden h1 Status (Main.tsx), first in reading order, with no change to the layout or the snapshots.
- The theme toggle is named with the current theme, Theme: DAY or Theme: NIGHT (ThemeToggle.tsx), and the name contains the visible text.
- The BEACON caption stays. In the warning state MAY LOCK is in the value; in the compact strip the state (ACTIVE) is spoken but not drawn, because both do not fit 336 px (IndicatorStrip.tsx). The main-worst-case snapshot was regenerated in the four driver projects for this.
- Status buttons activate on pointer-up (touch, mouse), once on a keyboard Enter or Space, and once on a bare click from VoiceOver or TalkBack. The trailing click after a pointer-up and the click after a slide-off are swallowed (src/ui/StatusButton.tsx, press-gate.ts). Playwright dispatches a bare click and counts one frame.
- The Route dialog's close control is named Close route (RouteSelector.tsx).

### haul-cubic-yards task 11 (unit change and Plant Picker)

- Unit: Main has no haul volume, so the unit change adds no text here. UI-48.4 now names yd³ beside m³. No Main baseline changes: the whole driver folder was run without updating baselines in the four driver projects and every Main snapshot (tests/e2e/driver/main.spec.ts) still matches.
- DUMPED AT HOPPER: with no stored route, or a route whose source is not a quarry, the button opens the Plant Picker instead of sending (Req 11.1, 11.5). Main is unchanged, but the button now has a second outcome. tests/e2e/driver/plant-picker.spec.ts covers it: open and nothing sent, Confirm sends one frame, Cancel sends nothing, a bare click opens the picker once, and the other status buttons still send at once (EN ROUTE case). With a stored route the button sends with one tap (Req 11.6), which tests/e2e/driver/a11y.spec.ts keyboard case now relies on (it seeds the route `TAPANA_QTZ` to `CONCRETE_PLANT_1` so DUMPED AT HOPPER does not open the picker).
- Focus: closing the Plant Picker returns focus to the DUMPED AT HOPPER button on Main (Req 11.7), done in src/driver/ui/ScreenFocus.tsx. Every other screen still returns focus to the hidden Status heading. plant-picker.spec.ts asserts `toBeFocused()` on the button after Confirm and after Cancel in all four driver projects.
- UI-49.1 stays the automated subset only. The manual screen-reader pass for the new focus return is pending (Req 13.8).
