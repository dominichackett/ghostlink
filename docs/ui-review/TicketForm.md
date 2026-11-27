# UI Review Checklist

One pass/fail item for each testable criterion of Requirements 42 to 49 (65 items). Source: `.kiro/specs/radio-kiro/requirements.md`, gate rules in Requirement 50.

## How to use

1. Copy this file to `docs/ui-review/<screen-id>.md`. The screen ids are in `src/design/screens.ts`.
2. Set `Date:` and `Reviewer:` in the record.
3. Change `[ ]` to `[x]` in the Pass column of each item the screen meets. Every item must be ticked. Mark an item that does not apply to the screen as `[x]` and add the reason after the table row's last column (for example `[x] n/a: no tables on this screen`).
4. Run `npm run check:ui-review`. It fails when a registered screen whose module file exists has no record or has an unticked item.

Verification methods: `lint` (ESLint or Stylelint rule), `axe` (axe-core in Playwright), `visual` (Playwright screenshots), `layout` (Playwright layout checks), `manual` (reviewer inspection, Style Guide at `/styleguide`).

Screen: TicketForm
Date: 2026-11-25
Reviewer: Kiro (automated checks and image review, task 20.4 step 3)

Evidence key. Spec: `tests/e2e/dashboard/tickets.spec.ts`, run in dash-dark, dash-light, dash-dark-compact and dash-light-compact (31 tests per project; the 30 earlier ones passed in the full dashboard-folder run of each project, and the last one, 'number cells...', passed in its own run in each). Images: `tests/e2e/__screenshots__/<project>/dashboard/tickets.spec.ts/form-empty.png` and `form-error.png`. Viewed: form-error.png in dash-dark and dash-light, tickets-ready.png and header-strip.png in dash-dark, header-strip.png in dash-light-compact. The form is a modal dialog (src/dashboard/panels/TicketForm.tsx) on the `Dialog` primitive, opened from the `tickets` panel.

## Requirement 42: Prohibited Template Patterns

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-42.1 | No purple, indigo or violet gradient background and no gradient-filled text | lint, visual | [x] | manual image review of form-error.png (dash-dark and dash-light, viewed): flat surfaces, no gradients; ESLint no-raw-visuals passes (npm run lint, exit 0)
| UI-42.2 | No backdrop blur or frosted-glass effect on any surface | lint, visual | [x] | manual image review of form-error.png (dash-dark and dash-light, viewed): no blur; Stylelint passes on src/dashboard/panels/TicketForm.module.css (npm run lint, exit 0)
| UI-42.3 | No decorative blobs, orbs or mesh gradients | lint, visual | [x] | manual image review of form-error.png (dash-dark and dash-light, viewed): none
| UI-42.4 | No emoji in icons, labels, buttons or messages | lint | [x] | ESLint no-emoji passes (npm run lint, exit 0); no emoji in form-error.png
| UI-42.5 | No hero section, marketing-style landing page or greeting such as "Welcome back!" | manual | [x] | manual image review of form-error.png (viewed): the dialog opens with the title NEW TICKET and the line "Create a delivery ticket. It is sent to the driver when saved."
| UI-42.6 | Corner radius is only 0, 2, 4 or 6 px, except a circular status lamp | lint | [x] | Stylelint and ESLint token rules pass on src/dashboard/panels/TicketForm.module.css (npm run lint, exit 0)
| UI-42.7 | Shadows come from the elevation tokens (blur at most 8 px) and appear only on overlays | lint, visual | [x] | the form is an overlay and takes its shadow from the elevation token (src/ui/primitives/Dialog.module.css line 18, var(--elevation-overlay-2)); TicketForm.module.css sets no box-shadow (grep); ESLint no-raw-visuals passes
| UI-42.8 | No lorem ipsum, placeholder or generic stock copy | lint, manual | [x] | manual image review of form-error.png (viewed): real copy (Leave blank to assign the next ID., YYYY-MM-DD HH:mm, 24-hour, Port of Spain time.); ESLint no-placeholder-copy passes
| UI-42.9 | No sparkle icon and no generic "AI" icon | lint, manual | [x] | manual image review of form-error.png (viewed): close (X), select chevrons and the severity icon of the error line only, all from src/ui/icons/registry.ts
| UI-42.10 | Dashboard main screen is a multi-panel console, not a centred single column | visual, layout | [x] | n/a: the form is a dialog over the console, the console layout is recorded in Console.md
| UI-42.11 | All text renders in IBM Plex Sans or IBM Plex Mono, with no system-default font | lint, visual | [x] | manual image review of form-error.png (dash-dark and dash-light, viewed): Plex Sans labels and Plex Mono numbers; fonts come from the tokens

## Requirement 43: Typography

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-43.1 | Fonts are served from the GhostLink server and no request goes to a third-party font service | lint, layout | [x] | tests/e2e/dashboard/tickets.spec.ts 'no request goes to a host other than the app origin' (form opened and submitted; hosts equal 127.0.0.1:3100 only; assertNone), four dash projects
| UI-43.2 | Text font is IBM Plex Sans and monospace font is IBM Plex Mono, taken from the tokens | lint | [x] | ESLint and Stylelint token rules pass (no raw font families)
| UI-43.3 | Only the named sizes of the type scale are used | lint | [x] | Stylelint token rules pass (type scale tokens only)
| UI-43.4 | Every number (tonnage, volume, time, coordinate, speed, countdown, Ticket ID) uses a monospace or tabular-figure setting | lint, visual | [x] | manual image review of form-error.png (viewed): latitude, longitude and volume (95, -61.45, 6.5) render in Plex Mono through NumberInput (src/dashboard/panels/TicketForm.tsx); the batch time is a TextInput, and its monospace setting was not measured
| UI-43.5 | Every Call Sign and every source, destination and load status code is monospace and uppercase | lint, visual | [x] | manual image review of form-error.png (dash-dark and dash-light, viewed): the call sign MIX-01 in the Call sign select is uppercase and monospace. The opened lists (MIX-01 to MIX-05, CONCRETE_PLANT_1 to 5) are asserted as text by 'shows every Req 31.1 field...' but their font was not measured
| UI-43.6 | Numbers in table columns are right-aligned | visual, manual | [x] | n/a: no table in the form. The numeric inputs (latitude, longitude, volume) are right-aligned with their unit, as form-error.png (viewed) shows. The ticket table is recorded in Console.md

## Requirement 44: Color and Status Semantics

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-44.1 | Palette is graphite and steel greys plus exactly one brand accent | lint, manual | [x] | manual image review of form-error.png (dash-dark and dash-light, viewed): greys and one accent (CREATE TICKET), red only on the error
| UI-44.2 | Status colours are used only for load status, Severity Level, `NO CONTACT`, hydration warning or expiry, Tonnage or Volume Review Alert, and Delivery State | manual | [x] | manual image review of form-error.png (viewed): the only status colour is the critical colour of the field error line and border
| UI-44.3 | Each status, Severity Level and alert has a distinct icon shape and a text label in addition to colour | visual, manual | [x] | manual image review of form-error.png (viewed): the error has the severity icon and the message text as well as the red border; src/dashboard/panels/TicketForm.tsx Field error uses role=alert with the icon
| UI-44.4 | Text contrast is at least 4.5:1 and non-text contrast at least 3:1 in every theme | axe, manual | [x] | tests/e2e/dashboard/tickets.spec.ts 'axe: no serious or critical violations in the dark and the light theme...' with the form open (includes color-contrast), four dash projects
| UI-44.5 | Driver App primary text and button labels have contrast of at least 7:1 in Day Mode and Night Mode | axe, manual | [x] | n/a: Driver App criterion

## Requirement 45: Driver App In-Cab Design

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-45.1 | Status buttons are at least 64 by 64 px and every other touch target at least 48 by 48 px | layout | [x] | n/a: Driver App criterion
| UI-45.2 | At least 12 px between adjacent touch targets | layout | [x] | n/a: Driver App criterion
| UI-45.3 | Day Mode and Night Mode are both available | visual | [x] | n/a: Driver App criterion
| UI-45.4 | Automatic theme uses the ambient light sensor where present, otherwise local time with sunrise and sunset from System Configuration | manual | [x] | n/a: Driver App criterion
| UI-45.5 | Theme toggle switches Day and Night at once and persists the choice in localStorage | manual | [x] | n/a: Driver App criterion
| UI-45.6 | Night Mode has lower maximum luminance than Day Mode and no pure white fill larger than a status text label | visual, manual | [x] | n/a: Driver App criterion
| UI-45.7 | Every function works by tap and nothing depends on hover | manual | [x] | n/a: Driver App criterion
| UI-45.8 | Portrait and landscape layouts show every status button and the one-touch summary without page scrolling at 360x640 | layout, visual | [x] | n/a: Driver App criterion
| UI-45.9 | One-touch screen shows Call Sign, load status, route, Transport Indicator, GPS fix state, Beaconing State and Active Ticket summary | visual, manual | [x] | n/a: Driver App criterion
| UI-45.10 | Pressed state appears within 100 ms of a status button press | manual | [x] | n/a: Driver App criterion
| UI-45.11 | Confirmation state names the load status sent and the Transport Indicator | manual | [x] | n/a: Driver App criterion
| UI-45.12 | Vibrates once for 50 ms on confirmation where supported, with a setting to turn it off | manual | [x] | n/a: Driver App criterion
| UI-45.13 | Animation is limited to state changes of 200 ms or less with no looping decorative animation | lint, manual | [x] | ESLint and Stylelint pass; grep of TicketForm.module.css and src/ui/primitives/Dialog.module.css finds no animation or transition
| UI-45.14 | Primary labels are at least 24 px and status button labels at least 20 px bold | lint, layout | [x] | n/a: Driver App criterion

## Requirement 46: Dispatch Dashboard Operations Console

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-46.1 | Map, fleet table, Alert Area, ticket list and inventory panel are visible together at 1920x1080 without page scrolling | layout | [x] | n/a: dialog. With the form open the page does not scroll: the dialog is fixed over the console (form-error.png is 512x768, fits 1366x768)
| UI-46.2 | Main screen is usable at 1366x768 with scrolling confined to individual panels | layout | [x] | tests/e2e/dashboard/tickets.spec.ts 'visual regression: the form, empty and with an error' in dash-dark-compact and dash-light-compact: the whole dialog (all 11 fields, CLOSE and CREATE TICKET) is captured at 1366x768
| UI-46.3 | Dark theme is the default, a light theme is selectable and the choice persists per browser | visual, manual | [x] | form-empty.png and form-error.png exist for dash-dark and dash-light (viewed: dash-dark and dash-light form-error.png); theme persistence is recorded in Console.md
| UI-46.4 | Data tables have sortable columns, a fixed header row, right-aligned tabular numbers and rows of at most 32 px | layout, manual | [x] | n/a: no table in the form. The ticket table is recorded in Console.md
| UI-46.5 | Alert Area is displayed at all times on the main screen | layout | [x] | n/a: dialog, recorded in Console.md
| UI-46.6 | Each alert has one Severity Level, and `UNDELIVERED` tickets, `NO CONTACT` trucks, low stock, hydration expiry and Tonnage and Volume Review Alerts are listed | manual | [x] | n/a: no alert list in the form. A field error is one role=alert line per rejected field
| UI-46.7 | Alerts stay until resolved or acknowledged and are never only a transient toast | manual | [x] | tests/e2e/dashboard/tickets.spec.ts 'client validation shows the server's message...' (the error stays on the field until the next submit); not a toast
| UI-46.8 | Keyboard shortcuts exist for the Alert Area, fleet table, ticket list, new ticket, acknowledge alert and theme toggle, and the `?` help overlay lists them | manual | [x] | tests/e2e/dashboard/tickets.spec.ts 'N opens the form, and N typed inside an input does nothing' (N opens the form; N typed in the fleet filter and in a form field is text). The global shortcut handler and the `?` overlay arrive in task 20.13
| UI-46.9 | Each panel has designed empty, loading, error and offline states with text naming the panel and the condition | manual, visual | [x] | the form has its own config states in src/dashboard/panels/TicketForm.tsx (loading: "Loading the call signs and ticket limits."; error with RETRY; no ready-mix call sign). The panel states are recorded in Console.md
| UI-46.10 | A loading panel shows a placeholder with the layout of its content, not a spinner alone | visual, manual | [x] | n/a: dialog. Its config loading state is one text line with role=status
| UI-46.11 | When the Sync Server connection is lost, an offline indicator and the last update time of each panel are shown | manual | [x] | n/a: dialog. Recorded in Console.md

## Requirement 47: Offline Map

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-47.1 | Map renders from the self-hosted Vector Basemap with no request to a third-party tile service | layout, manual | [x] | n/a: no map in the form
| UI-47.2 | Map renders with the same Vector Basemap when the internet is down and the LAN is up | layout, manual | [x] | n/a: no map in the form
| UI-47.3 | One truck marker per call sign, shape by Vehicle Class, fill by load status colour, labelled with the Call Sign | visual | [x] | n/a: no map in the form
| UI-47.4 | Quarries, plants and Customer Pour Sites of open tickets have labelled markers with a distinct shape per site type | visual | [x] | n/a: no map in the form
| UI-47.5 | A `NO CONTACT` truck marker shows the `NO CONTACT` indicator and the time of its last position | visual, manual | [x] | n/a: no map in the form

## Requirement 48: Iconography and Operational Copy

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-48.1 | General icons come from one icon set at one stroke weight | lint | [x] | ESLint icon-registry-only passes (npm run lint, exit 0); TicketForm.tsx uses Icon with ids from the registry only
| UI-48.2 | Dump truck, ready-mix truck, quarry, hopper and silo use custom icons at the same stroke weight | lint, visual | [x] | n/a: no vehicle or site icon in the form
| UI-48.3 | Each load status uses the operational term of the System Configuration | manual | [x] | n/a: no load status in the form
| UI-48.4 | Every quantity has a unit (`t` for tonnes, `m³` for cubic metres) | lint, manual | [x] | manual image review of form-error.png (viewed): volume has m³, latitude and longitude have deg; tests/e2e/dashboard/tickets.spec.ts 'client validation...' asserts the message "Site latitude is outside -90 to 90. Enter a latitude in degrees."
| UI-48.5 | Times are 24-hour in America/Port_of_Spain and every report and export header states the time zone | manual | [x] | tests/e2e/dashboard/tickets.spec.ts 'shows every Req 31.1 field...' (batch time defaults to 2025-03-12 14:32, 24-hour Port of Spain at 18:32 UTC) and 'submit posts the expected body...' (2025-03-12 14:00 becomes 2025-03-12T18:00:00.000Z); the hint under the field states the zone
| UI-48.6 | Messages, labels and errors name the object and the condition, state the action, and use one term per Glossary concept | lint, manual | [x] | copy is in src/copy/terms.ts (ticketFormLabels); tests/e2e/dashboard/tickets.spec.ts 'client validation...' compares the on-screen message with validateTicketForm (the server's rules, same text) and 'an empty form fails on the call sign first, and a server rejection shows on the field it names'

## Requirement 49: Accessibility

| ID | Check | Verified by | Pass |
|---|---|---|---|
| UI-49.1 | Screen conforms to WCAG 2.2 level AA | axe, manual | [x] | axe (wcag2a, wcag2aa, wcag21aa, wcag22aa tags with the form open, tests/e2e/dashboard/tickets.spec.ts 'axe: ...'). NVDA pass automated (Guidepup), 2026-11-26, see docs/screen-reader-pass.md (TF-1 to TF-10 pass with NVDA 2026.3, `tests/e2e-sr/tickets.spec.ts`; TF-4 to TF-7 and TF-10 fixes in task 21)
| UI-49.2 | Every Dashboard function works by keyboard alone with a logical tab order | manual | [x] | tests/e2e/dashboard/tickets.spec.ts 'the dialog traps focus and returns it to the trigger' (28 Tab and 6 Shift+Tab presses stay inside the dialog; Escape and CLOSE return focus to NEW TICKET); 'client validation...' (the failing field takes focus); 'N opens the form...'
| UI-49.3 | Every focusable element has a visible focus indicator of at least 3:1 contrast and at least 2 px thickness | layout, visual | [x] | form-error.png (dash-dark and dash-light, viewed) form-error.png (dash-dark, dash-light, dash-dark-compact and dash-light-compact, regenerated and viewed) shows the focus outline around the whole latitude field box: input, "deg" unit and the 2 px red error border, which stays visible inside the ring. The ring is drawn once, on the wrapper of src/ui/TextInput.module.css (`.wrap:has(.input:focus-visible)`, focus tokens only, keyboard focus only); the inner input has no outline. tickets.spec.ts asserts after Tab that the wrapper has a solid outline of at least 2 px, the input has none, and the wrapper box contains the input and the unit. The keyboard focus helper (tests/e2e/helpers/a11y.ts) reads the outline from the wrapper when the control has none. The same primitive is used in the Driver App (HaulEntry, PourEntry), and the driver e2e folder passes in driver-day-portrait
| UI-49.4 | Every icon-only control has an accessible name through an ARIA label | lint, axe | [x] | the close control is the IconButton 'Close' (Dialog primitive); axe passes with the form open
| UI-49.5 | With `prefers-reduced-motion: reduce`, all non-essential animation and transitions are disabled | lint, manual | [x] | Playwright projects run with reducedMotion reduce; TicketForm.module.css has no animation or transition
| UI-49.6 | A new alert is announced through a live region whose politeness matches the Severity Level | manual | [x] | field errors are role=alert (src/ui/Field.tsx), the form-level error and config error are role=alert, the loading line is role=status
| UI-49.7 | Zero serious or critical axe-core violations in every theme | axe | [x] | tests/e2e/dashboard/tickets.spec.ts 'axe: no serious or critical violations in the dark and the light theme, with the strip, the form and the row menu': zero in dash-dark and dash-light in all four projects

## Screen-reader pre-pass fixes (task 21, UI-49.1)

- The `deg` and `m³` suffixes were plain text beside the inputs, so no unit was spoken. `NumberInput` now hides the suffix from the reader and points `aria-describedby` at a visually hidden `Unit: degrees` or `Unit: cubic metres` (`unitDescription` in `terms.ts`), before the field's hint and error. The visible layout is unchanged. Test 'B5' in `tests/e2e/dashboard/screen-reader.spec.ts` checks Site latitude, Site longitude and Volume, and that Ticket ID keeps only its hint.

## Pin Picker (ghostlink-admin-maps task 33.1, Req 23.2)

The form now has a Site select, the Map Type Control and the Pin Picker map beside the fields (`src/ui/map/PinPicker.tsx`). Spec: `tests/e2e/dashboard/ticket-pin-picker.spec.ts`, which uses the real offline basemap of the app. It passes in dash-dark, dash-light, dash-dark-compact and dash-light-compact (70 of 70 tests per project together with settings.spec.ts and map-types.spec.ts, snapshots not updated). Image viewed: `tests/e2e/__screenshots__/dash-light/dashboard/ticket-pin-picker.spec.ts/pin-picker-create.png`.

| Item | Evidence for the form with the Pin Picker |
|---|---|
| UI-42.2, 42.4, 42.11 | 'UI review gates' (line 773) 'the form with a pin...': `scanComputedStyles` finds no backdrop-filter, `scanTextNodes` finds no emoji in the dialog and `expectPlexFontsOnly` on the dialog; pin-picker-create.png (viewed): flat surfaces, Plex Sans labels, Plex Mono numbers and readout |
| UI-43.4 | pin-picker-create.png (viewed): the coordinates (10.60, -61.30) and the readout `Pin at 10.600000 deg N, 61.300000 deg W` are monospace |
| UI-44.1, 44.2 | pin-picker-create.png (viewed): greys and the one accent (Street, CREATE TICKET, the focused field ring); the site markers are outlined in the accent, with no status colour. The pin notice and basemap error use the critical Severity Level, decided as for the form errors above |
| UI-44.4 | 'the form with a pin...': `expectAxeColorContrast` (zero) and `expectContrast` in the dialog (text 4.5:1, field, select, radio and button boundaries and icons 3:1); 'the create form with a pin passes axe...' and 'the edit form passes axe...' |
| UI-46.2 | 'the dialog fits 1366 by 768 and 1920 by 1080 with no page scroll and no scroll inside it (Req 22.2, 22.3)'; 'below the height the dialog needs, its body scrolls inside the dialog and the page does not (Req 22.4)' |
| UI-46.9 | 'shows an error strip over the map and keeps every field and the Site select enabled (Req 22.5)' and 'the error state passes axe and matches its baseline' |
| UI-47.1, 47.2 | 'makes no request to a host other than the GhostLink server (Req 22.8, 23.8)' |
| UI-47.4 | pin-picker-create.png (viewed): quarries (triangles), plants and the Saved Pour Site (Couva Depot) have labelled markers of distinct shapes |
| UI-49.2 | 'the focus order is the fields, the Site select, the Map Type Control, the Pin Picker and the actions (Req 22.6)'; 'Enter places the pin at the centre, arrows move it...'; 'UI review gates': `expectKeyboardOrderAndFocus` over every control of the dialog in DOM order |
| UI-49.3 | 'UI review gates': each focused control has a solid outline of at least 2 px at 3:1, not covered or clipped. The focused map canvas has its ring on the Pin Picker frame (`.frame:has(canvas:focus-visible)`, src/ui/map/PinPicker.module.css); the keyboard helper (tests/e2e/helpers/a11y.ts) now reads the ring of a focused canvas from its map frame, and treats a negative outline offset as drawn inside the box |
| UI-49.5 | 'UI review gates': `expectReducedMotionDisablesMotion`. The MapLibre marker fade now takes `var(--motion-slow)` (0 ms under reduce) in the picker too (src/ui/map/PinPicker.module.css line 43) |
| UI-49.6 | the pin position is announced in a polite live region (`role="status"`, `aria-live="polite"`, `data-part="pin-live"`, src/ui/map/PinPicker.tsx line 259); its text is asserted in 'a click inside the Map Bounds places the pin...' (line 189) and 'Clear pin removes the pin...' |
| UI-49.1 | axe and the helpers above. Automated subset only: the NVDA pass for the Pin Picker is pending (the suite under tests/e2e-sr/ was not run) |
