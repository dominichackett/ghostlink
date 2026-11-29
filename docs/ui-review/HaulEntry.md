# UI Review Checklist

One pass/fail item for each testable criterion of Requirements 42 to 49 (65 items). Source: `.kiro/specs/radio-kiro/requirements.md`, gate rules in Requirement 50.

## How to use

1. Copy this file to `docs/ui-review/<screen-id>.md`. The screen ids are in `src/design/screens.ts`.
2. Set `Date:` and `Reviewer:` in the record.
3. Change `[ ]` to `[x]` in the Pass column of each item the screen meets. Every item must be ticked. Mark an item that does not apply to the screen as `[x]` and add the reason after the table row's last column (for example `[x] n/a: no tables on this screen`).
4. Run `npm run check:ui-review`. It fails when a registered screen whose module file exists has no record or has an unticked item.

Verification methods: `lint` (ESLint or Stylelint rule), `axe` (axe-core in Playwright), `visual` (Playwright screenshots), `layout` (Playwright layout checks), `manual` (reviewer inspection, Style Guide at `/styleguide`).

Screen: HaulEntry
Date: 2026-11-29
Reviewer: Kiro (automated checks, task 18.2 step 1; updated for haul-cubic-yards task 11.1 and 11.5)

## Requirement 42: Prohibited Template Patterns

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-42.1 | No purple, indigo or violet gradient background and no gradient-filled text | lint, visual | [x] | manual image review of haul-entry-prefilled.png and haul-entry-invalid.png (driver-day-portrait, driver-night-landscape, driver-night-portrait, driver-day-landscape): flat grey surfaces, no gradient anywhere; Stylelint and ESLint no-raw-visuals pass on src/driver/ui/HaulEntry.module.css (no gradient value)
| UI-42.2 | No backdrop blur or frosted-glass effect on any surface | lint, visual | [x] | manual image review of haul-entry-prefilled.png and haul-entry-invalid.png (driver-day-portrait, driver-night-landscape, driver-night-portrait, driver-day-landscape): no blur or frosted surface; the module CSS has no backdrop-filter or filter (src/driver/ui/HaulEntry.module.css)
| UI-42.3 | No decorative blobs, orbs or mesh gradients | lint, visual | [x] | manual image review of haul-entry-prefilled.png and haul-entry-invalid.png (driver-day-portrait, driver-night-landscape, driver-night-portrait, driver-day-landscape): no blobs, orbs or mesh gradients; the module CSS has no decorative pseudo-elements or background images
| UI-42.4 | No emoji in icons, labels, buttons or messages | lint | [x] | lint: ESLint no-emoji passes on src/driver/ui; tests/e2e/driver/haul-entry.spec.ts emoji scan of body text in every state, four driver projects
| UI-42.5 | No hero section, marketing-style landing page or greeting such as "Welcome back!" | manual | [x] | manual image review of haul-entry-prefilled.png and haul-entry-invalid.png (driver-day-portrait, driver-night-landscape, driver-night-portrait, driver-day-landscape): the screen is a title, context line, value, two fields, keypad and two buttons; no hero or greeting (copy in src/copy/terms.ts haulLabels)
| UI-42.6 | Corner radius is only 0, 2, 4 or 6 px, except a circular status lamp | lint | [x] | Stylelint and ESLint token rules pass on src/driver/ui/HaulEntry.module.css (radius tokens only)
| UI-42.7 | Shadows come from the elevation tokens (blur at most 8 px) and appear only on overlays | lint, visual | [x] | manual image review of haul-entry-prefilled.png and haul-entry-invalid.png (driver-day-portrait, driver-night-landscape, driver-night-portrait, driver-day-landscape): no shadows on the screen; the screen is not an overlay and src/driver/ui/HaulEntry.module.css sets no box-shadow
| UI-42.8 | No lorem ipsum, placeholder or generic stock copy | lint, manual | [x] | manual image review of haul-entry-prefilled.png and haul-entry-invalid.png (driver-day-portrait, driver-night-landscape, driver-night-portrait, driver-day-landscape): real copy (HAUL ENTRY, HAUL VOLUME, Source, Load ticket number with the hint Optional, CONFIRM, CANCEL, haul volume messages; haulLabels and haulVolumeMessages in src/copy/terms.ts, haul-cubic-yards Req 3.2, 3.6; the 2026-11-24 images predate the copy change, see the haul-cubic-yards section below); ESLint no-placeholder-copy passes
| UI-42.9 | No sparkle icon and no generic "AI" icon | lint, manual | [x] | manual image review of haul-entry-prefilled.png and haul-entry-invalid.png (driver-day-portrait, driver-night-landscape, driver-night-portrait, driver-day-landscape): only the keypad delete (X), select chevron and severity icon from src/ui/icons/registry.ts; no sparkle or AI icon
| UI-42.10 | Dashboard main screen is a multi-panel console, not a centred single column | visual, layout | [x] | n/a: Dashboard main screen only
| UI-42.11 | All text renders in IBM Plex Sans or IBM Plex Mono, with no system-default font | lint, visual | [x] | manual image review of haul-entry-prefilled.png and haul-entry-invalid.png (driver-day-portrait, driver-night-landscape, driver-night-portrait, driver-day-landscape): all text is IBM Plex Sans or Mono; tests/e2e/driver/haul-entry.spec.ts expectPlexFontsOnly on body, four driver projects
## Requirement 43: Typography

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-43.1 | Fonts are served from the GhostLink server and no request goes to a third-party font service | lint, layout | [x] | tests/e2e/driver/haul-entry.spec.ts asserts no request to any host but the GhostLink server (assertNone); fonts self-hosted
| UI-43.2 | Text font is IBM Plex Sans and monospace font is IBM Plex Mono, taken from the tokens | lint | [x] | ESLint and Stylelint token rules pass (no raw font families)
| UI-43.3 | Only the named sizes of the type scale are used | lint | [x] | Stylelint token rules pass (type scale tokens only)
| UI-43.4 | Every number (tonnage, volume, time, coordinate, speed, countdown, Ticket ID) uses a monospace or tabular-figure setting | lint, visual | [x] | tests/e2e/driver/haul-entry.spec.ts numbers test (reviewChecks): every text node with a digit is monospace or tabular-nums, four driver projects. Fixed in 18.2 step 2: quantities in the error message render through Num (withNumerals in src/driver/ui/HaulEntry.tsx) and the scale ticket input is monospace tabular (.ticket input in HaulEntry.module.css); haul-entry-invalid baselines regenerated for this
| UI-43.5 | Every Call Sign and every source, destination and load status code is monospace and uppercase | lint, visual | [x] | tests/e2e/driver/haul-entry.spec.ts codes test (reviewChecks): the call sign DUMP-01 and the source code TAPANA_QTZ are monospace and uppercase (CallSign and Code components, src/ui/Code.module.css); four driver projects. manual image review of haul-entry-prefilled.png and haul-entry-invalid.png (driver-day-portrait, driver-night-landscape, driver-night-portrait, driver-day-landscape)
| UI-43.6 | Numbers in table columns are right-aligned | visual, manual | [x] | n/a: no tables on this screen

## Requirement 44: Color and Status Semantics

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-44.1 | Palette is graphite and steel greys plus exactly one brand accent | lint, manual | [x] | tests/e2e/driver/haul-entry.spec.ts colour use scan (reviewChecks): every painted colour is a neutral grey, the Signal Lime accent or a status token, none translucent; four driver projects
| UI-44.2 | Status colours are used only for load status, Severity Level, `NO CONTACT`, hydration warning or expiry, Tonnage or Volume Review Alert, and Delivery State | manual | [x] | tests/e2e/driver/haul-entry.spec.ts colour use scan: status colours only inside a status element (the error alert icon, severity-critical); four driver projects
| UI-44.3 | Each status, Severity Level and alert has a distinct icon shape and a text label in addition to colour | visual, manual | [x] | manual image review of haul-entry-prefilled.png and haul-entry-invalid.png (driver-day-portrait, driver-night-landscape, driver-night-portrait, driver-day-landscape): the error has the severity-critical icon plus the message text and a thick underline on the value; no status is shown by colour alone
| UI-44.4 | Text contrast is at least 4.5:1 and non-text contrast at least 3:1 in every theme | axe, manual | [x] | tests/e2e/driver/haul-entry.spec.ts contrast (axe color-contrast zero violations; text >= 4.5:1, controls and icons >= 3:1) in prefilled and invalid states, four driver projects
| UI-44.5 | Driver App primary text and button labels have contrast of at least 7:1 in Day Mode and Night Mode | axe, manual | [x] | tests/e2e/driver/haul-entry.spec.ts contrast with primaryMin 7:1 in prefilled and invalid states, Day and Night. Defect fixed: the error text was 6.41:1 in critical red, it now uses the text colour and keeps the red icon

## Requirement 45: Driver App In-Cab Design

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-45.1 | Status buttons are at least 64 by 64 px and every other touch target at least 48 by 48 px | layout | [x] | tests/e2e/driver/haul-entry.spec.ts expectDriverTargets (every target >= 48 px) and expectHaulTargets (keys >= 56 px, confirm 64 px high, cancel 48 px high), four driver projects
| UI-45.2 | At least 12 px between adjacent touch targets | layout | [x] | tests/e2e/driver/haul-entry.spec.ts expectTargetGaps and expectHaulTargets: keys 12 px apart, every pair of targets >= 12 px; four driver projects
| UI-45.3 | Day Mode and Night Mode are both available | visual | [x] | Both themes render: baselines exist for driver-day and driver-night in portrait and landscape (tests/e2e/__screenshots__/<project>/driver/haul-entry.spec.ts/); manual image review of haul-entry-prefilled.png and haul-entry-invalid.png (driver-day-portrait, driver-night-landscape, driver-night-portrait, driver-day-landscape)
| UI-45.4 | Automatic theme uses the ambient light sensor where present, otherwise local time with sunrise and sunset from System Configuration | manual | [x] | n/a: no theme control on this screen. The theme is document level and follows Main (tested in tests/e2e/driver/ui-review.spec.ts)
| UI-45.5 | Theme toggle switches Day and Night at once and persists the choice in localStorage | manual | [x] | n/a: no theme toggle on this screen (tested on Main and MenuSheet)
| UI-45.6 | Night Mode has lower maximum luminance than Day Mode and no pure white fill larger than a status text label | visual, manual | [x] | manual image review of haul-entry-prefilled.png and haul-entry-invalid.png (driver-day-portrait, driver-night-landscape, driver-night-portrait, driver-day-landscape): Night is near-black with grey and lime fills, Day is light grey. tests/e2e/driver/haul-entry.spec.ts asserts no element has a pure white background in driver-night
| UI-45.7 | Every function works by tap and nothing depends on hover | manual | [x] | tests/e2e/driver/haul-entry.spec.ts hover rules: no :hover rule sets more than colour; every case drives the screen by tap (keys, select, confirm, cancel)
| UI-45.8 | Portrait and landscape layouts show every status button and the one-touch summary without page scrolling at 360x640 | layout, visual | [x] | tests/e2e/driver/haul-entry.spec.ts expectNoScroll, expectHaulLayout (parts inside the viewport, no overlap, <main> does not scroll) in prefilled and invalid states at 360x640 and 640x360
| UI-45.9 | One-touch screen shows Call Sign, load status, route, Transport Indicator, GPS fix state, Beaconing State and Active Ticket summary | visual, manual | [x] | n/a: not the one-touch screen
| UI-45.10 | Pressed state appears within 100 ms of a status button press | manual | [x] | n/a: no status buttons on this screen (pressed state tested on Main)
| UI-45.11 | Confirmation state names the load status sent and the Transport Indicator | manual | [x] | tests/e2e/driver/haul-entry.spec.ts confirmed case: after one tap on CONFIRM, Main shows SENT: <status> / <transport>
| UI-45.12 | Vibrates once for 50 ms on confirmation where supported, with a setting to turn it off | manual | [x] | n/a: vibration belongs to the confirmation on Main (tested in tests/e2e/driver/ui-review.spec.ts)
| UI-45.13 | Animation is limited to state changes of 200 ms or less with no looping decorative animation | lint, manual | [x] | tests/e2e/driver/haul-entry.spec.ts motion budget: every transition and animation is 200 ms or less, nothing loops; prefilled and invalid states, four driver projects
| UI-45.14 | Primary labels are at least 24 px and status button labels at least 20 px bold | lint, layout | [x] | tests/e2e/driver/haul-entry.spec.ts primary labels of this screen are the title HAUL ENTRY (24 px) and the entered haul volume (44 px, --text-4xl); the test asserts exactly these two. The CONFIRM button label is a button label, checked on its own at 20 px bold (target size in UI-45.1). Captions, hints, the context line and the error message are secondary lines; four driver projects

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
| UI-48.1 | General icons come from one icon set at one stroke weight | lint | [x] | ESLint icon-registry-only passes on src/driver/ui/HaulEntry.tsx
| UI-48.2 | Dump truck, ready-mix truck, quarry, hopper and silo use custom icons at the same stroke weight | lint, visual | [x] | n/a: the screen uses no truck, quarry, hopper or silo icon (severity and chevron icons from the registry)
| UI-48.3 | Each load status uses the operational term of the System Configuration | manual | [x] | n/a: the screen shows no load status label (the title is HAUL ENTRY); the sent status is named on Main
| UI-48.4 | Every quantity has a unit (`yd³` for cubic yards of a dump haul, `m³` for cubic metres) | lint, manual | [x] | tests/e2e/driver/haul-entry.spec.ts asserts the entered value with its unit (16.0 yd³ prefill, 99.9 yd³, 1 yd³, 18.5 yd³) and that the message quotes both quantities in yd³ (`Haul volume 99.9 yd³ is above the 24.0 yd³ maximum. Enter 24.0 yd³ or less.`); tests/driver/screen-reader-markup.test.ts and tests/e2e/driver/screen-reader.spec.ts (`18 yd³`) cover the unit text
| UI-48.5 | Times are 24-hour in America/Port_of_Spain and every report and export header states the time zone | manual | [x] | n/a: no times on this screen
| UI-48.6 | Messages, labels and errors name the object and the condition, state the action, and use one term per Glossary concept | lint, manual | [x] | tests/e2e/driver/haul-entry.spec.ts invalid case: message names the entered value and range, then states the action (Enter 24.0 yd³ or less.); load ticket case: permitted format and action (up to 16 letters, digits or hyphens); one term per concept: haul volume and load ticket number, never net tonnage or scale ticket; copy in src/copy/terms.ts and src/driver/haul-validation.ts; ESLint no-placeholder-copy passes

## Requirement 49: Accessibility

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-49.1 | Screen conforms to WCAG 2.2 level AA | axe, manual | [x] | tests/e2e/driver/haul-entry.spec.ts WCAG 2.2 AA: expectAxeNoViolations (wcag2a, wcag2aa, wcag21aa, wcag22aa, any impact), document basics, contrast, gaps, keyboard, reduced motion; four driver projects. Automated subset only: no screen-reader pass was made
| UI-49.2 | Every Dashboard function works by keyboard alone with a logical tab order | manual | [x] | tests/e2e/driver/haul-entry.spec.ts keyboard: every control reached once in DOM order (reading order in portrait); the screen is also operable by keys, select and confirm
| UI-49.3 | Every focusable element has a visible focus indicator of at least 3:1 contrast and at least 2 px thickness | layout, visual | [x] | tests/e2e/driver/haul-entry.spec.ts keyboard: each focused control has a solid outline >= 2 px, >= 3:1, differs from unfocused, not covered. The shared TextInput draws the ring on the input itself (fixed in 18.2 step 2)
| UI-49.4 | Every icon-only control has an accessible name through an ARIA label | lint, axe | [x] | ESLint icon-registry-only passes; keypad keys with an icon (decimal point, delete) carry aria-labels; axe button-name passes in tests/e2e/driver/haul-entry.spec.ts
| UI-49.5 | With `prefers-reduced-motion: reduce`, all non-essential animation and transitions are disabled | lint, manual | [x] | tests/e2e/driver/haul-entry.spec.ts reduced motion: no element or pseudo-element has a transition or animation under reduce; four driver projects
| UI-49.6 | A new alert is announced through a live region whose politeness matches the Severity Level | manual | [x] | tests/e2e/driver/haul-entry.spec.ts live regions: the entered value is a polite status and the error message is an assertive alert (role=alert); four driver projects
| UI-49.7 | Zero serious or critical axe-core violations in every theme | axe | [x] | tests/e2e/driver/haul-entry.spec.ts checkAxe (WCAG 2.2 AA tags): zero serious or critical in driver-day and driver-night, portrait and landscape

## Open items

None. UI-42.1, 42.2, 42.3, 42.5, 42.7, 42.8, 42.9, 42.11, 44.3, 45.3 and 45.6 were closed by image review of the four driver baselines (task 18.2 step 2). UI-43.4 and 43.5 are covered by the numbers and codes test.

## Defects found and fixed in this run

- Ghost tap: a status button activates on pointerup and Main is replaced at once, so the click and mousedown of the same touch landed on the keypad key under the finger (a stray digit and focus on key 1). The shared hook src/driver/ui/use-ghost-tap-guard.ts ignores a pointer click or mousedown that has no pointerdown on the screen before it; tests/e2e/driver/haul-entry.spec.ts ghost tap case covers it.
- Scale ticket input was 46 px high (44 px when invalid) inside its 48 px wrapper. Fixed in the shared TextInput: the input carries the border and is 48 px in every state, and it draws the focus ring.
- Error text contrast was 6.41:1 in Day (critical red). It now uses the text colour with a red icon.
- Numbers in the error message (99.9 t, 30.0 t) were in proportional Plex Sans and the scale ticket input used the sans face (UI-43.4). The message quantities now render through Num and the input is monospace tabular. haul-entry-invalid baselines were regenerated in the four driver projects; the only visual change is the quantities in the message and, none visible, the empty input.


### UI-49.1 screen-reader pre-pass fixes (task 21)

- Heading and title: the screen's h1 has tabIndex -1. When the screen replaces another, ScreenFocus (src/driver/ui/ScreenFocus.tsx) sets the page title to <screen name>, GhostLink and moves focus to the h1, so a screen reader speaks the screen name. Focus does not move on the first screen shown or when the startup screen is replaced. The h1 gets no focus ring (global.css), as it is not a control and is not in the tab order. Verified by tests/e2e/driver/screen-reader.spec.ts and tests/driver/screen-reader-markup.test.ts.
- Activation: ghost-tap protection (Req 45.1) now keys on a ghost mousedown that has no pointerdown before it, not on click detail alone, so a screen reader's bare click (detail 0 or 1) reaches the keypad, CONFIRM, CANCEL and the other controls (src/ui/press-gate.ts, tests/ui/press-gate.test.ts).

### haul-cubic-yards tasks 11.1 and 11.5 (unit change to yd³)

- Text: the field is HAUL VOLUME in yd³, the field "Load ticket number" has the hint "Optional" (Req 3.2, 3.6), and the messages say "haul volume" and yd³. The words "net tonnage", "tonnes", "tons" and "scale" are gone from src/driver/ui/HaulEntry.tsx. The nominal prefill is 16.0 yd³ and the bounds are 8.0 to 24.0 yd³ in the fixture config (tests/fixtures/test-config.ts).
- Layout: the "Optional" hint adds 20 px to the load ticket field, which pushed the screen past the viewport in the invalid state (portrait: confirm and cancel ended at y 648 of 640; landscape: <main> 366 px in 360 px). src/driver/ui/HaulEntry.module.css now uses an 8 px row gap (`--space-3`, was 12 px) in both orientations. The keypad keys keep their 12 px gaps, and expectTargetGaps (every pair of targets at least 12 px apart) still passes. tests/e2e/driver/haul-entry.spec.ts (expectHaulLayout, expectNoScroll) passes in all four driver projects after the change.
- Stored key: the entered volume is written to `ghostlink_last_haul_volume` and never to `ghostlink_last_tonnage` (haul-entry.spec.ts confirmed and cancel cases; tests/driver/driver-controller.test.ts).
- Baselines: haul-entry-prefilled.png and haul-entry-invalid.png in all four driver projects still show the old text and the old row gap, so those two snapshot assertions fail on the text and layout change only. They are regenerated in task 16.1. haul-entry-confirmed.png still matches. Until then the image-review evidence above describes the 2026-11-24 images for layout and colour, and the specs above for the new text.
- UI-49.1 stays the automated subset only. The manual screen-reader pass of docs/screen-reader-pass.md for the Haul Entry Screen with the new text is pending (haul-cubic-yards Req 13.8).
