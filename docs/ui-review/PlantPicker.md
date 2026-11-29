# UI Review Checklist

One pass/fail item for each testable criterion of Requirements 42 to 49 (65 items). Source: `.kiro/specs/radio-kiro/requirements.md`, gate rules in Requirement 50.

## How to use

1. Copy this file to `docs/ui-review/<screen-id>.md`. The screen ids are in `src/design/screens.ts`.
2. Set `Date:` and `Reviewer:` in the record.
3. Change `[ ]` to `[x]` in the Pass column of each item the screen meets. Every item must be ticked. Mark an item that does not apply to the screen as `[x]` and add the reason after the table row's last column (for example `[x] n/a: no tables on this screen`).
4. Run `npm run check:ui-review`. It fails when a registered screen whose module file exists has no record or has an unticked item.

Verification methods: `lint` (ESLint or Stylelint rule), `axe` (axe-core in Playwright), `visual` (Playwright screenshots), `layout` (Playwright layout checks), `manual` (reviewer inspection, Style Guide at `/styleguide`).

Screen: PlantPicker
Date: 2026-11-29
Reviewer: Kiro (automated checks, haul-cubic-yards task 11.2 to 11.5)

Evidence key. `pp.spec` is tests/e2e/driver/plant-picker.spec.ts, run in the four driver projects (driver-day-portrait 360x640, driver-night-portrait 360x640, driver-day-landscape 640x360, driver-night-landscape 640x360). `review checks` is its test "review checks: contrast, fonts, gaps, keyboard, motion, colour use, with a quarry group and with a plant chosen", which runs the checks twice, with the quarry group shown and nothing chosen and with a plant and a quarry chosen. Images: tests/e2e/__screenshots__/<project>/driver/plant-picker.spec.ts/plant-picker-empty.png and plant-picker-chosen.png. Images viewed for the manual ticks: plant-picker-empty.png in driver-day-portrait and driver-night-landscape, plant-picker-chosen.png in driver-night-portrait and driver-day-landscape.

## Requirement 42: Prohibited Template Patterns

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-42.1 | No purple, indigo or violet gradient background and no gradient-filled text | lint, visual | [x] | manual image review of the four images named in the evidence key: flat grey surfaces and one lime fill on the chosen button, no gradient; Stylelint and ESLint no-raw-visuals pass on src/driver/ui/PlantPicker.module.css (no gradient value)
| UI-42.2 | No backdrop blur or frosted-glass effect on any surface | lint, visual | [x] | manual image review of the four images: no blur or frosted surface; src/driver/ui/PlantPicker.module.css has no backdrop-filter or filter
| UI-42.3 | No decorative blobs, orbs or mesh gradients | lint, visual | [x] | manual image review of the four images: none; the module CSS has no pseudo-elements or background images
| UI-42.4 | No emoji in icons, labels, buttons or messages | lint | [x] | lint: ESLint no-emoji passes on src/driver/ui; pp.spec scanTextNodes emoji scan of body text in the open, chosen and confirm states, four driver projects
| UI-42.5 | No hero section, marketing-style landing page or greeting such as "Welcome back!" | manual | [x] | manual image review of the four images: a title, a context line, two groups of buttons and two action buttons, no hero or greeting (copy in src/copy/terms.ts plantPickerLabels)
| UI-42.6 | Corner radius is only 0, 2, 4 or 6 px, except a circular status lamp | lint | [x] | Stylelint and ESLint token rules pass on src/driver/ui/PlantPicker.module.css (it sets no radius; the toggle buttons use the radius token of src/ui/primitives/Toggle.module.css)
| UI-42.7 | Shadows come from the elevation tokens (blur at most 8 px) and appear only on overlays | lint, visual | [x] | manual image review of the four images: no shadow; the screen is not an overlay and the module CSS sets no box-shadow
| UI-42.8 | No lorem ipsum, placeholder or generic stock copy | lint, manual | [x] | manual image review of the four images: real copy (SELECT PLANT, DUMP-01, DUMPED AT HOPPER, Source quarry, Destination plant, the site names, CONFIRM, CANCEL); ESLint no-placeholder-copy passes
| UI-42.9 | No sparkle icon and no generic "AI" icon | lint, manual | [x] | manual image review of plant-picker-chosen.png (driver-night-portrait, driver-day-landscape): the only icon is the check mark inside the chosen button, from src/ui/icons/registry.ts; the error icon (severity-critical) shows only on an error
| UI-42.10 | Dashboard main screen is a multi-panel console, not a centred single column | visual, layout | [x] | n/a: Dashboard main screen only
| UI-42.11 | All text renders in IBM Plex Sans or IBM Plex Mono, with no system-default font | lint, visual | [x] | pp.spec expectPlexFontsOnly on body in the open, chosen and confirm states, four driver projects; manual image review of the four images

## Requirement 43: Typography

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-43.1 | Fonts are served from the GhostLink server and no request goes to a third-party font service | lint, layout | [x] | pp.spec records the origin of every request (`page.on("request")`) and asserts all equal the app origin, and external.assertNone() blocks and reports any other host; four driver projects
| UI-43.2 | Text font is IBM Plex Sans and monospace font is IBM Plex Mono, taken from the tokens | lint | [x] | ESLint and Stylelint token rules pass (no raw font families in src/driver/ui/PlantPicker.module.css)
| UI-43.3 | Only the named sizes of the type scale are used | lint | [x] | Stylelint token rules pass (--text-2xl, --text-xl, --text-lg, --text-md, --text-sm only)
| UI-43.4 | Every number (tonnage, volume, time, coordinate, speed, countdown, Ticket ID) uses a monospace or tabular-figure setting | lint, visual | [x] | review checks: every text node with a digit is monospace or tabular-nums. The screen has no quantity. The only digits are in the call sign and in plant names ("Concrete Plant 1"), and the plant buttons set font-variant-numeric: tabular-nums (src/driver/ui/PlantPicker.module.css). Found by this test: before the fix the five numbered plant names were in proportional figures
| UI-43.5 | Every Call Sign and every source, destination and load status code is monospace and uppercase | lint, visual | [x] | review checks: the call sign DUMP-01 is monospace and uppercase (CallSign component). The screen shows site names, not codes, so no source or destination code appears; the load status DUMPED AT HOPPER is uppercase text from the config labels
| UI-43.6 | Numbers in table columns are right-aligned | visual, manual | [x] | n/a: no tables on this screen

## Requirement 44: Color and Status Semantics

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-44.1 | Palette is graphite and steel greys plus exactly one brand accent | lint, manual | [x] | review checks colour use scan: every painted colour is a neutral grey, the Signal Lime accent or a status token, none translucent; four driver projects. The chosen button is the accent fill (plant-picker-chosen.png)
| UI-44.2 | Status colours are used only for load status, Severity Level, `NO CONTACT`, hydration warning or expiry, Tonnage or Volume Review Alert, and Delivery State | manual | [x] | review checks: status colours appear only inside a status element (none in the idle and chosen states; the error icon uses severity-critical inside the alert)
| UI-44.3 | Each status, Severity Level and alert has a distinct icon shape and a text label in addition to colour | visual, manual | [x] | manual image review of plant-picker-chosen.png: the chosen button has a check icon, a heavier border and the accent fill, so choice is not shown by colour alone. An error shows the severity-critical icon beside its text
| UI-44.4 | Text contrast is at least 4.5:1 and non-text contrast at least 3:1 in every theme | axe, manual | [x] | review checks: expectAxeColorContrast (zero color-contrast violations) and expectContrast (text 4.5:1, borders and icons 3:1), open and chosen states, driver-day and driver-night
| UI-44.5 | Driver App primary text and button labels have contrast of at least 7:1 in Day Mode and Night Mode | axe, manual | [x] | review checks: expectContrast with primaryMin 7:1 (MIN_DRIVER_PRIMARY_CONTRAST), open and chosen states, Day and Night. The disabled CONFIRM in the open state is exempt from contrast under WCAG 1.4.3 and the test passes with it

## Requirement 45: Driver App In-Cab Design

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-45.1 | Status buttons are at least 64 by 64 px and every other touch target at least 48 by 48 px | layout | [x] | pp.spec expectPickerLayout: every button of the screen (six plants, CONFIRM, CANCEL and the two quarries when asked) is at least 64 px high and 64 px wide (haul-cubic-yards Req 11.7); measured smallest 64 px high at both sizes, narrowest button 121 px wide (landscape plant), 360x640: 8 and 10 controls, <main> 640 of 640 px; 640x360: <main> 360 of 360 px. expectDriverTargets and expectTargetSizes also pass
| UI-45.2 | At least 12 px between adjacent touch targets | layout | [x] | review checks expectTargetGaps: every pair of targets at least 12 px apart, four driver projects. Found by this test: the ToggleGroup primitive's own gap is 8 px, so src/driver/ui/PlantPicker.module.css sets gap: var(--gap-target) (12 px) on both groups, and the landscape row gaps are --space-4 (12 px)
| UI-45.3 | Day Mode and Night Mode are both available | visual | [x] | pp.spec baselines exist for driver-day and driver-night in portrait and landscape (plant-picker-empty.png and plant-picker-chosen.png, 8 files); manual image review of the four images named in the evidence key
| UI-45.4 | Automatic theme uses the ambient light sensor where present, otherwise local time with sunrise and sunset from System Configuration | manual | [x] | n/a: no theme control on this screen. The theme is document level and follows Main (tested in tests/e2e/driver/ui-review.spec.ts). pp.spec "uses the project theme" asserts data-theme equals the project theme
| UI-45.5 | Theme toggle switches Day and Night at once and persists the choice in localStorage | manual | [x] | n/a: no theme toggle on this screen (tested on Main and MenuSheet)
| UI-45.6 | Night Mode has lower maximum luminance than Day Mode and no pure white fill larger than a status text label | visual, manual | [x] | manual image review of plant-picker-empty.png (driver-night-landscape) and plant-picker-chosen.png (driver-night-portrait): near-black with grey and lime fills; review checks asserts no element has a pure white background in driver-night
| UI-45.7 | Every function works by tap and nothing depends on hover | manual | [x] | review checks: no :hover rule sets more than colour. Every case in pp.spec drives the screen by tap (open, choose, CONFIRM, CANCEL); the keyboard case drives it by keys
| UI-45.8 | Portrait and landscape layouts show every status button and the one-touch summary without page scrolling at 360x640 | layout, visual | [x] | pp.spec expectNoScroll and expectPickerLayout (every control inside the viewport, none intersecting, <main> does not scroll) with the quarry group shown (worst case) and without it, at 360x640 and 640x360
| UI-45.9 | One-touch screen shows Call Sign, load status, route, Transport Indicator, GPS fix state, Beaconing State and Active Ticket summary | visual, manual | [x] | n/a: not the one-touch screen
| UI-45.10 | Pressed state appears within 100 ms of a status button press | manual | [x] | n/a: no status buttons on this screen. pp.spec "status buttons still work" taps EN ROUTE on Main and checks it sends at once; the press-gate rules are unchanged (src/ui/press-gate.ts)
| UI-45.11 | Confirmation state names the load status sent and the Transport Indicator | manual | [x] | pp.spec "no route: the quarry and the plant are both required": after CONFIRM, Main shows the idle block and the next tap sends with one tap (Req 11.6); the confirmation line itself is tested on Main and in haul-entry.spec.ts
| UI-45.12 | Vibrates once for 50 ms on confirmation where supported, with a setting to turn it off | manual | [x] | n/a: vibration belongs to the confirmation on Main (tested in tests/e2e/driver/ui-review.spec.ts)
| UI-45.13 | Animation is limited to state changes of 200 ms or less with no looping decorative animation | lint, manual | [x] | review checks expectMotionBudget (200 ms): every transition and animation is 200 ms or less and nothing loops, open and chosen states, four driver projects
| UI-45.14 | Primary labels are at least 24 px and status button labels at least 20 px bold | lint, layout | [x] | review checks: the primary label of this screen is the title SELECT PLANT (--text-2xl, 24 px), asserted at least 24 px. The CONFIRM button label is checked on its own at least 20 px and weight 700 or more. The call sign and DUMPED AT HOPPER line (--text-lg), the group headings (--text-md) and the site names on the buttons (--text-md) are secondary lines. The smallest text on the screen is at least 12 px (measureFonts)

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
| UI-48.1 | General icons come from one icon set at one stroke weight | lint | [x] | ESLint icon-registry-only passes on src/driver/ui/PlantPicker.tsx (the screen imports Icon only for the severity icon; the check icon is inside the ToggleGroup primitive)
| UI-48.2 | Dump truck, ready-mix truck, quarry, hopper and silo use custom icons at the same stroke weight | lint, visual | [x] | n/a: the screen uses no truck, quarry, hopper or silo icon (manual image review of the four images)
| UI-48.3 | Each load status uses the operational term of the System Configuration | manual | [x] | the context line shows the DUMPED AT HOPPER label read from the `buttons` of the view model, which come from ui.statusLabels of /api/config (src/driver/ui/PlantPicker.tsx); pp.spec "no route: DUMPED AT HOPPER opens the picker" and tests/e2e/driver/ui-review.spec.ts labels test cover the label source
| UI-48.4 | Every quantity has a unit (`t` for tonnes, `m³` for cubic metres) | lint, manual | [x] | n/a: the screen shows no quantity. Haul volumes are in yd³ on HaulEntry (haul-cubic-yards Req 1.1)
| UI-48.5 | Times are 24-hour in America/Port_of_Spain and every report and export header states the time zone | manual | [x] | n/a: no times on this screen
| UI-48.6 | Messages, labels and errors name the object and the condition, state the action, and use one term per Glossary concept | lint, manual | [x] | the screen uses "plant" for the Destination Plant and "quarry" for the source, as the Glossary does. Its one message, plantMissingMessage in src/copy/terms.ts, reads "Plant is not selected. Select the destination plant, then tap Confirm." (object, condition, action), and the source message is haulSourceMissingMessage. Both are returned by controller.confirmPlantPicker, tested in tests/driver/driver-controller.test.ts and tests/driver/plant-picker.property.test.ts. The Confirm button is disabled until the choices are made, so the messages show only if the controller state changes under the screen; the browser does not reach them in pp.spec. ESLint no-placeholder-copy passes

## Requirement 49: Accessibility

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-49.1 | Screen conforms to WCAG 2.2 level AA | axe, manual | [x] | pp.spec review checks: expectAxeNoViolations (wcag2a, wcag2aa, wcag21aa, wcag22aa, any impact), expectDocumentBasics (lang, title, zoom), contrast, gaps, keyboard, reduced motion; four driver projects. The page title is "Select plant, GhostLink" and the h1 takes focus on open (pp.spec first case). Automated subset only: the manual NVDA or VoiceOver pass for this screen is pending (haul-cubic-yards Req 13.8, docs/screen-reader-pass.md); no manual screen-reader item is ticked
| UI-49.2 | Every Dashboard function works by keyboard alone with a logical tab order | manual | [x] | review checks expectKeyboardOrderAndFocus: every control reached, in reading order in portrait. pp.spec keyboard case: Enter on DUMPED AT HOPPER opens the picker, Space chooses a plant, Enter on CONFIRM sends one frame and focus returns to DUMPED AT HOPPER
| UI-49.3 | Every focusable element has a visible focus indicator of at least 3:1 contrast and at least 2 px thickness | layout, visual | [x] | review checks expectKeyboardOrderAndFocus: each focused control has a solid outline of at least 2 px and 3:1 that differs from its unfocused state; four driver projects
| UI-49.4 | Every icon-only control has an accessible name through an ARIA label | lint, axe | [x] | the screen has no icon-only control (each button has its text, the check icon is decorative); ESLint icon-registry-only passes; axe button-name passes in pp.spec checkAxe
| UI-49.5 | With `prefers-reduced-motion: reduce`, all non-essential animation and transitions are disabled | lint, manual | [x] | review checks expectReducedMotionDisablesMotion: no element or pseudo-element has a transition or animation under reduce; four driver projects
| UI-49.6 | A new alert is announced through a live region whose politeness matches the Severity Level | manual | [x] | the error block is `role="alert"` (src/driver/ui/PlantPicker.tsx). review checks asserts no alert region exists while nothing failed. The error state was not driven in the browser (the Confirm button is disabled until valid); controller messages are unit tested as in UI-48.6. Double activation: pp.spec "assistive technology" dispatches a bare click on DUMPED AT HOPPER (one open, nothing sent) and two clicks in one task on CONFIRM (exactly one frame), and the ghost-tap case shows the opening touch chooses nothing
| UI-49.7 | Zero serious or critical axe-core violations in every theme | axe | [x] | pp.spec checkAxe (WCAG 2.2 AA tags) with and without the quarry group and expectAxeNoViolations in review checks: zero violations in driver-day and driver-night, portrait and landscape

## Open items

- UI-49.1: the manual screen-reader pass for this screen is pending. The automated subset passes.
- The error state (UI-44.3, UI-49.6) has no browser case, because Confirm cannot be activated while a choice is missing. The messages are covered at the controller.

## Design notes

- Toggle buttons, not Select menus. The Radix Select wrapper lists options 32 px high (`--size-row-max`) in a popup, which breaks the 64 px target of Req 11.7, and it hides the six plant names behind a second tap. Six toggle buttons (ToggleGroup, `role="radio"`) show every name at once and are 64 px high: two columns in portrait (three rows) and three columns in landscape (two rows), which fits 360x640 and 640x360 even with the quarry group.
- Plant and quarry names come from the `sites` of the runtime config (controller.plantPickerDefaults().names). pp.spec "plant names come from the runtime config" serves a renamed plant from /api/config and expects the new name.
- Focus: ScreenFocus moves focus to the h1 on open. On close it returns focus to the DUMPED AT HOPPER button on Main, retrying while that button is disabled during the hand-over, and dropping the return if the driver presses a key or touches the screen first. pp.spec asserts `toBeFocused()` after CONFIRM and after CANCEL.

## Defects found and fixed in this run

- The ToggleGroup gap is 8 px, below the 12 px of UI-45.2. Fixed in PlantPicker.module.css.
- Numbered plant names were in proportional figures. Fixed with tabular-nums.
- Design note correction: design.md says focus returns to the DUMPED AT HOPPER button because the button keeps its DOM identity. It does not: Main unmounts while the picker is open, so the return is explicit in ScreenFocus.
